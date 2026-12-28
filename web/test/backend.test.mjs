// Several people using the real data layer against the in-memory server.
import assert from "node:assert/strict";
import test from "node:test";
import { DemoServer, startDemo } from "../js/demo.js";
import * as c from "../js/crypto.js";
import { gangOf, person, phoneKey, phoneLinks, rejects, say, text, texts } from "./people.mjs";

test("everyone in the chat can read a message, and the server can't", async () => {
  const { server, people: [a, b], g } = await gangOf("a", "b");
  await a.send(a.draft(g.id, text("chai at 5?")));
  assert.deepEqual(await texts(b, g), ["chai at 5?"]);
  assert.ok(!JSON.stringify(server.tables).includes("chai at 5?"));
  await b.send(b.draft(g.id, text("yes")));
  assert.equal(new Set(server.table("messages").filter((m) => m.epoch).map((m) => m.epoch)).size, 1, "one key while nobody joins");
});

test("someone who joins gets a new key from then on, and old ones once shared", async () => {
  const { server, people: [a], g } = await gangOf("a");
  await a.send(a.draft(g.id, text("before")));
  const late = await person(server, "late");
  await late.unlock();
  await late.joinGang(g.invite_code);
  a.sendKeys.clear();
  await a.send(a.draft(g.id, text("after")));
  assert.deepEqual(await texts(late, g), ["locked", "after"]);
  await a.shareHistory();
  late.wraps.clear();
  assert.deepEqual(await texts(late, g), ["before", "after"]);
});

test("someone who left can't read what comes next", async () => {
  const { server, people: [a, b], g } = await gangOf("a", "b");
  const one = await say(a, g, "one");
  assert.deepEqual(await texts(b, g), ["one"], "so they do hold the key so far");
  await b.leave(g.id);
  a.sendKeys.clear();
  const m = await say(a, g, "two");
  const row = server.table("messages").find((r) => r.id === m.id);
  assert.notEqual(row.epoch, server.table("messages").find((r) => r.id === one.id).epoch, "a new key");
  assert.equal((await b.decrypt(row)).payload.t, "locked");
});

async function phoneAndBrowser() {
  const { server, people: [friend], g } = await gangOf("friend");
  const key = await phoneKey();
  const phone = await person(server, "me");
  await phone.keystore.set(phone.me, key);
  assert.equal(await phone.unlock(), true);
  await phone.joinGang(g.invite_code);
  await say(friend, g, "secret");
  return { server, friend, g, key, phone, browser: await person(server, "me", phone.me) };
}

test("a new browser never replaces the phone's key, and works once linked", async () => {
  const { server, friend, g, key, browser } = await phoneAndBrowser();
  const before = structuredClone(server.table("user_keys"));
  assert.equal(await browser.unlock(), false);
  assert.deepEqual(server.table("user_keys"), before);

  const link = await browser.startLink();
  assert.equal(await browser.finishLink(link), false, "nothing scanned yet");
  await phoneLinks(server, browser.me, key, link.code);
  assert.equal(await browser.finishLink(link), true);
  assert.equal(server.table("web_links").length, 0, "picked up and cleared");
  assert.deepEqual(await texts(browser, g), ["secret"]);
  await say(browser, g, "from the web");
  assert.deepEqual(await texts(friend, g), ["secret", "from the web"]);
  assert.deepEqual(server.table("user_keys"), before, "still the phone's key");
  assert.equal(browser.identity.privateKey.extractable, false);
});

test("linking refuses a key that isn't right", async (t) => {
  await t.test("sealed for something else", async () => {
    const { server, key, browser } = await phoneAndBrowser();
    const link = await browser.startLink();
    await phoneLinks(server, browser.me, key, link.code, "gng-other-v1");
    await assert.rejects(browser.finishLink(link));
    assert.equal(await browser.keystore.get(browser.me), undefined);
  });
  await t.test("public and private halves from different keys", async () => {
    const { server, key, browser } = await phoneAndBrowser();
    const link = await browser.startLink();
    await phoneLinks(server, browser.me, { ...key, privateKeyset: (await phoneKey()).privateKeyset }, link.code);
    assert.match(await rejects(browser.finishLink(link)), /doesn't match/);
  });
  await t.test("not the account's current key", async () => {
    const { server, browser } = await phoneAndBrowser();
    const link = await browser.startLink();
    await phoneLinks(server, browser.me, await phoneKey(), link.code);
    assert.match(await rejects(browser.finishLink(link)), /old key/);
  });
});

test("a phone taking over unlinks the browser, and linking again brings everything back", async () => {
  const { server, people: [me, friend], g } = await gangOf("me", "friend");
  await say(friend, g, "before");
  assert.deepEqual(await texts(me, g), ["before"]);
  assert.equal(await me.stillLinked(), true);

  const phone = await phoneKey();
  Object.assign(server.table("user_keys").find((k) => k.user_id === me.me), { public_key: phone.publicKey, key_id: phone.keyId });
  assert.equal(await me.stillLinked(), false);
  let told = 0;
  me.addEventListener("unlinked", () => told++);
  me.sendKeys.clear();
  assert.match(await rejects(say(me, g, "x")), /Link this browser again/);
  assert.equal(told, 1);

  friend.sendKeys.clear();
  await say(friend, g, "after");
  await friend.shareHistory();
  assert.deepEqual(await texts(me, g), ["before", "locked"]);
  const link = await me.startLink();
  await phoneLinks(server, me.me, phone, link.code);
  assert.equal(await me.finishLink(link), true);
  assert.deepEqual(await texts(me, g), ["before", "after"]);
  await say(me, g, "back");
  assert.deepEqual(await texts(friend, g), ["before", "after", "back"]);
});

test("a key is made once, and kept", async () => {
  const server = new DemoServer();
  const a = await person(server, "a");
  await a.unlock();
  const key = a.identity.keyId;
  assert.equal(await a.unlock(), true);
  assert.equal(a.identity.keyId, key);
  assert.equal(server.table("user_keys").length, 1);
});

test("if the phone publishes its key at the same moment, the phone wins", async () => {
  const server = new DemoServer();
  const a = await person(server, "a");
  const phone = await phoneKey();
  const from = a.db.from.bind(a.db);
  a.db.from = (table) => {
    const q = from(table);
    if (table === "user_keys") q.insert = (row) => { server.write("user_keys", { public_key: phone.publicKey, key_id: phone.keyId }, a.me); q.action = "insert"; q.row = row; return q; };
    return q;
  };
  assert.equal(await a.unlock(), false);
  assert.equal(server.table("user_keys")[0].key_id, phone.keyId);
});

test("a failed first key write reports the error and can be retried", async () => {
  const server = new DemoServer();
  const a = await person(server, "a");
  const write = server.write;
  server.write = function (table, ...args) {
    if (table !== "user_keys") return write.call(this, table, ...args);
    server.write = write;
    throw new Error("Failed to fetch");
  };
  await assert.rejects(a.unlock(), /Failed to fetch/);
  const generated = await a.keystore.get(a.me);
  assert.equal(server.table("user_keys").length, 0);
  assert.equal(await a.unlock(), true);
  assert.equal(a.identity.keyId, generated.keyId);
});

test("logging out forgets the key and stops listening", async () => {
  const { server, people: [a] } = await gangOf("a");
  const id = a.me;
  a.start();
  assert.equal(server.channels.size, 6);
  await a.signOut();
  assert.equal(await a.keystore.get(id), undefined);
  assert.equal(server.channels.size, 0);
  assert.equal(await a.session(), null);
});

test("profiles: saving, taken usernames, photos", async () => {
  const server = new DemoServer();
  const a = await person(server, "a");
  await a.saveProfile({ display_name: "Aman", username: "aman" });
  assert.equal((await a.myProfile()).display_name, "Aman");
  assert.match(await a.uploadAvatar(new Blob(["x"])), /^blob:/);
  assert.ok([...server.files.keys()][0].startsWith(a.me + "/"), "in my own folder");
  server.write = () => { throw new Error('duplicate key value violates unique constraint "profiles_username_key"'); };
  assert.equal(await rejects(a.saveProfile({ username: "riya" })), "That username is taken");
});

test("sending quickly, or together, still agrees on one key", async () => {
  const { server, people: [a, b], g } = await gangOf("a", "b");
  await Promise.all([say(a, g, "1"), say(a, g, "2"), say(b, g, "3"), say(b, g, "4")]);
  assert.equal(new Set(server.table("conversation_keys").map((k) => k.epoch)).size, 1);
  assert.deepEqual((await texts(a, g)).sort(), ["1", "2", "3", "4"]);
  assert.deepEqual((await texts(b, g)).sort(), ["1", "2", "3", "4"]);
});

test("the server can't pass off a message as someone else's, or move or change it", async () => {
  const { server, people: [a, b], g } = await gangOf("a", "b");
  const m = await say(a, g, "I'll pay");
  const row = server.table("messages").find((r) => r.id === m.id);
  const flipped = c.unb64(row.ciphertext); flipped[20] ^= 1;
  for (const change of [{ user_id: b.me }, { client_id: crypto.randomUUID() }, { ciphertext: c.b64(flipped) }, { ciphertext: "junk" }, { epoch: 9 }]) {
    assert.equal((await b.decrypt({ ...row, ...change })).payload.t, "locked", Object.keys(change)[0]);
  }
  const other = await b.createGang("Other", "groups");
  await a.joinGang(other.invite_code);
  await say(b, other, "hi");
  assert.equal((await b.decrypt({ ...row, group_id: other.id })).payload.t, "locked", "another chat");
});

test("messages that aren't encrypted text", async () => {
  const { people: [a], g } = await gangOf("a");
  const row = { id: 1, group_id: g.id, created_at: "2026-01-01T00:00:00Z" };
  assert.deepEqual((await a.decrypt({ ...row, kind: "system", body: "Riya joined" })).payload, { t: "event", text: "Riya joined" });
  assert.deepEqual((await a.decrypt({ ...row, kind: "text", body: "from 2025" })).payload, { t: "legacy", text: "from 2025" });
  assert.deepEqual((await a.decrypt({ ...row, kind: "text", deleted_at: "2026-01-02" })).payload, { t: "deleted" });
  assert.deepEqual(await a.messagesById([]), []);
});

test("history comes a page at a time, oldest first", async () => {
  const { people: [a], g } = await gangOf("a");
  for (let i = 1; i <= 7; i++) await say(a, g, String(i));
  const page = await a.messages(g.id, { limit: 3 });
  assert.deepEqual(page.map((m) => m.payload.text), ["5", "6", "7"]);
  assert.deepEqual((await a.messages(g.id, { limit: 3, before: page[0].id })).map((m) => m.payload.text), ["2", "3", "4"]);
});

test("too long a message is refused before it's sent", async () => {
  const { people: [a], g } = await gangOf("a");
  assert.match(await rejects(say(a, g, "x".repeat(20_000))), /too long/);
  assert.deepEqual(await texts(a, g), []);
});

test("mentions: visible to the server so it can notify, and changeable by editing", async () => {
  const { server, people: [a, b], g } = await gangOf("a", "b");
  const m = await say(a, g, { ...text("@b hi"), mentions: [b.me] });
  const row = () => server.table("messages").find((r) => r.id === m.id);
  assert.deepEqual(row().mentions, [b.me]);
  assert.equal((await b.conversations())[0].unread_mentions, 1);
  const edited = await a.edit(m, "hi", []);
  assert.deepEqual(edited.payload, { t: "text", text: "hi", edited: true });
  assert.equal(row().mentions, null);
});

test("reactions and votes can't be moved to another message or person", async () => {
  const { server, people: [a, b], g } = await gangOf("a", "b");
  const m = await say(a, g, "x");
  await a.react(g.id, m.id, "🔥");
  await a.vote(g.id, m.id, [1]);
  const [r] = server.table("reactions"), [v] = server.table("poll_votes");
  assert.equal(await b.openReaction(r), "🔥");
  assert.deepEqual(await b.openVote(v), [1]);
  for (const change of [{ message_id: m.id + 1 }, { user_id: b.me }]) {
    assert.equal(await b.openReaction({ ...r, ...change }), null);
    assert.deepEqual(await b.openVote({ ...v, ...change }), []);
  }
  await a.react(g.id, m.id, null);
  assert.equal((await b.reactions(g.id, 0)).get(m.id).size, 0);
  assert.equal(server.table("reactions").length, 1, "one row per person, cleared");
});

test("receipts and unread counts", async () => {
  const { people: [a, b], g } = await gangOf("a", "b");
  const m = await say(a, g, "hi");
  assert.ok((await b.conversations())[0].unread_count >= 1);
  await b.markSeen(g.id, m.id, null);
  let [r] = await a.receipts(g.id, m.id);
  assert.ok(r.delivered_at && !r.read_at);
  await b.markSeen(g.id, m.id, m.id);
  [r] = await a.receipts(g.id, m.id);
  assert.ok(r.read_at);
  assert.equal((await b.conversations())[0].unread_count, 0);
  assert.equal((await a.readStates(g.id)).find((x) => x.user_id === b.me).read_id, m.id);
});

test("pins: newest first, three at most, gone with the message", async () => {
  const { people: [a, b], g } = await gangOf("a", "b");
  const m = [];
  for (const t of ["1", "2", "3", "4"]) m.push(await say(a, g, t));
  for (const x of m.slice(0, 3)) { await a.setPinned(x.id, true); await new Promise((r) => setTimeout(r, 2)); }
  assert.deepEqual((await b.pins(g.id)).map((x) => x.payload.text), ["3", "2", "1"]);
  assert.match(await rejects(a.setPinned(m[3].id, true)), /up to 3/);
  await a.setPinned(m[0].id, false);
  await a.deleteForEveryone(m[1]);
  assert.deepEqual((await b.pins(g.id)).map((x) => x.payload.text), ["3"]);
});

test("attachments: encrypted, checked, limited, and removed with the message", async () => {
  const { server, people: [a, b], g } = await gangOf("a", "b");
  const ref = await a.upload(g.id, c.utf8("the notes"), "image/png", { w: 1 });
  assert.equal(ref.size, 9);
  assert.equal(ref.w, 1);
  assert.ok(!(await server.files.get(ref.path).text()).includes("the notes"));
  assert.equal(await b.mediaUrl(ref), await b.mediaUrl(ref), "decrypted once");
  assert.equal((await (await fetch(await b.mediaUrl(ref))).blob()).type, "image/png");
  for (const [mime, safe] of [["image/svg+xml", "application/octet-stream"], ["audio/mp4", "audio/mp4"], [undefined, "application/octet-stream"]]) {
    const r = await a.upload(g.id, c.utf8(String(mime)), "text/plain");
    assert.equal((await (await fetch(await b.mediaUrl({ ...r, mime }))).blob()).type, safe);
  }
  assert.match(await rejects(b.mediaUrl({ ...ref, sha256: "0".repeat(64) })), /tampered/);
  await assert.rejects(b.mediaUrl({ ...ref, path: "elsewhere", sha256: "1" }));
  assert.match(await rejects(a.upload(g.id, { length: 26 * 1024 * 1024 }, "x/y")), /25 MB/);
  const m = await say(a, g, { t: "file", media: ref });
  await a.deleteForEveryone(m);
  assert.ok(!server.files.has(ref.path));
});

test("a download that failed can be tried again", async () => {
  const { server, people: [a, b], g } = await gangOf("a", "b");
  const ref = await a.upload(g.id, c.utf8("x"), "image/png");
  const file = server.files.get(ref.path);
  server.files.delete(ref.path);
  await assert.rejects(b.mediaUrl(ref));
  server.files.set(ref.path, file);
  assert.match(await b.mediaUrl(ref), /^blob:/);
});

test("gangs, invites and direct messages", async () => {
  const { server, people: [a, b], g } = await gangOf("a", "b");
  const late = await person(server, "late");
  assert.equal(await late.gangPreview("NOPE00"), null);
  const seen = await late.gangPreview(g.invite_code);
  assert.deepEqual([seen.member_count, seen.already_member], [2, false]);
  await assert.rejects(late.joinGang("NOPE00"));
  assert.equal((await a.members(g.id)).find((m) => m.user_id === a.me).role, "admin");
  assert.deepEqual((await a.searchPeople("LAT")).map((p) => p.display_name), ["late"]);
  assert.ok(!(await a.people()).some((p) => p.id === a.me));

  const dm = await a.openDm(b.me);
  assert.equal((await b.openDm(a.me)).id, dm.id, "the same chat from both sides");
  await a.mute(g.id, "2099-01-01T00:00:00Z");
  assert.ok((await a.conversations()).find((v) => v.id === g.id).muted_until);
  server.table("groups").find((x) => x.id === dm.id).dm_status = "pending";
  await b.respond(dm.id, true);
  assert.equal((await b.group(dm.id)).dm_status, "accepted");
  await b.respond(dm.id, false);
  assert.ok(!(await b.conversations()).some((v) => v.id === dm.id));
  await b.leave(g.id);
  assert.equal((await a.members(g.id)).length, 1);
});

test("plans and exams", async () => {
  const { people: [a, b], g } = await gangOf("a", "b");
  const at = (h) => new Date(Date.now() + h * 3600_000).toISOString();
  const plan = (title, h) => a.addPlan({ group_id: g.id, kind: "lunch", title, starts_at: at(h) });
  await plan("later", 5); await plan("sooner", 1); await plan("just started", -1); await plan("long gone", -4);
  assert.deepEqual((await b.plans(g.id)).map((p) => p.title), ["just started", "sooner", "later"]);
  const [p] = await b.plans(g.id);
  await b.rsvp(p, "in");
  await b.rsvp(p, "out");
  assert.deepEqual((await a.plans(g.id))[0].rsvps.map((r) => r.answer), ["out"], "one answer each");
  await a.deletePlan(p.id);
  assert.equal((await a.plans(g.id)).length, 2);
  const date = (d) => new Date(Date.now() + d * 86400_000).toISOString().slice(0, 10);
  for (const d of [9, 3, -5]) await a.addExam({ group_id: g.id, subject: "in " + d, kind: "quiz", exam_date: date(d) });
  assert.deepEqual((await b.exams(g.id)).map((x) => x.subject), ["in 3", "in 9"]);
});

test("everything new arrives live, only for members, until stopped", async () => {
  const { server, people: [a, b], g } = await gangOf("a", "b");
  const outsider = await person(server, "outsider");
  await outsider.unlock();
  const got = [], leaked = [];
  for (const type of ["message", "changed", "reaction", "receipt", "keys", "pin", "vote", "plan", "status"]) {
    b.addEventListener(type, () => got.push(type));
    if (type !== "status") outsider.addEventListener(type, () => leaked.push(type));
  }
  b.start(); outsider.start();
  const m = await say(a, g, "hi");
  await a.edit(m, "hey", []);
  await a.react(g.id, m.id, "🔥"); await a.vote(g.id, m.id, [0]); await a.setPinned(m.id, true); await a.markSeen(g.id, m.id, m.id);
  await a.addPlan({ group_id: g.id, title: "x", starts_at: new Date().toISOString() });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([...new Set(got)].sort(), ["changed", "keys", "message", "pin", "plan", "reaction", "receipt", "status", "vote"]);
  assert.deepEqual(leaked, []);
  await b.stop();
  got.length = 0;
  await say(a, g, "gone");
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(got, []);
});

test("typing reaches others, not too often", async () => {
  const { people: [a, b], g } = await gangOf("a", "b");
  const seen = [], own = [];
  const mine = a.typing(g.id, (id) => own.push(id)), theirs = b.typing(g.id, (id) => seen.push(id));
  mine.ping(); mine.ping(); mine.ping();
  assert.deepEqual([seen, own], [[a.me], []]);
  theirs.close();
});

test("safety codes match on both phones; none without a key", async () => {
  const { server, people: [a, b] } = await gangOf("a", "b");
  assert.equal(await a.safetyCode(b.me), await b.safetyCode(a.me));
  assert.equal(await a.safetyCode((await person(server, "new")).me), null);
});

test("reactions, votes, edits, deletes and attachments", async () => {
  const { server, people: [a, b], g } = await gangOf("a", "b");
  const m = await a.send(a.draft(g.id, text("helo")));
  await b.react(g.id, m.id, "🔥");
  await b.vote(g.id, m.id, [0, 2]);
  assert.equal((await a.reactions(g.id, 0)).get(m.id).get(b.me), "🔥");
  assert.deepEqual((await a.votes(g.id, 0)).get(m.id).get(b.me), [0, 2]);
  await b.vote(g.id, m.id, []);
  assert.equal((await a.votes(g.id, 0)).get(m.id).size, 0);
  await a.edit(m, "hello", []);
  assert.deepEqual((await b.messagesById([m.id]))[0].payload, { t: "text", text: "hello", edited: true });
  const ref = await a.upload(g.id, c.utf8("file body"), "text/html", { name: "x.html" });
  const blob = await (await fetch(await b.mediaUrl(ref))).blob();
  assert.equal(await blob.text(), "file body");
  assert.equal(blob.type, "application/octet-stream", "pages from others never open as pages");
  await a.deleteForEveryone(m);
  assert.deepEqual(await texts(b, g), ["deleted"]);
  assert.ok(server);
});

test("retrying a message that did arrive doesn't send it twice", async () => {
  const { people: [a], g } = await gangOf("a");
  const d = a.draft(g.id, text("once"));
  const first = await a.send(d);
  assert.equal((await a.send(d)).id, first.id);
  assert.deepEqual(await texts(a, g), ["once"]);
});

test("the demo starts and has chats to show", async () => {
  const me = await startDemo();
  const chats = await me.conversations();
  assert.equal(chats.filter((c) => !c.parent_id).length, 3);
  assert.deepEqual(chats.filter((c) => c.parent_id).map((c) => c.name).sort(), ["Announcements", "Announcements", "lunch", "trips"]);
  for (const chat of chats) assert.ok((await me.messages(chat.id)).every((m) => m.payload.t !== "locked"));
});

test("a chat hidden on your phone isn't on the website at all, and nobody else can tell", async () => {
  const { server, people: [a, b], g } = await gangOf("a", "b");
  const lunch = await a.createChannel(g.id, "lunch", false);
  const other = await a.createGang("Other", "groups");
  server.write("hidden_chats", { group_id: g.id }, a.me);
  assert.deepEqual((await a.conversations()).filter((c) => !c.parent_id).map((c) => c.id), [other.id]);
  assert.ok(!(await a.conversations()).some((c) => c.parent_id === g.id), "nor its channels");
  assert.ok((await b.conversations()).some((c) => c.id === lunch.id), "b still has it");
});

test("a server without hidden chats just has none", async () => {
  const { people: [a], g } = await gangOf("a");
  const from = a.db.from.bind(a.db);
  const answer = (message) => { a.db.from = (t) => (t === "hidden_chats" ? { select: async () => ({ data: null, error: { message } }) } : from(t)); };
  answer("Could not find the table 'public.hidden_chats' in the schema cache");
  assert.ok((await a.conversations()).some((c) => c.id === g.id));
  // Not reached: better no list than one that shows what should be hidden.
  answer("Failed to fetch");
  assert.match(await rejects(a.conversations()), /Failed to fetch/);
});
