// Several people using the real data layer against the in-memory server.
import assert from "node:assert/strict";
import test from "node:test";
import { Backend } from "../js/backend.js";
import * as c from "../js/crypto.js";
import { DemoServer, startDemo } from "../js/demo.js";
import * as f from "../js/format.js";
import { memoryKeystore } from "../js/keystore.js";

async function person(server, name, id = crypto.randomUUID()) {
  if (!server.table("profiles").some((p) => p.id === id)) server.write("profiles", { id, display_name: name, username: name }, id);
  const b = new Backend(server.client(id), memoryKeystore());
  await b.session();
  return b;
}
async function gangOf(...names) {
  const server = new DemoServer();
  const people = [];
  for (const n of names) { const p = await person(server, n); assert.equal(await p.unlock(), true); people.push(p); }
  const g = await people[0].createGang("Gang", "groups");
  for (const p of people.slice(1)) await p.joinGang(g.invite_code);
  return { server, people, g };
}
const text = (t) => ({ t: "text", text: t });
const texts = async (b, g) => (await b.messages(g.id)).filter((m) => m.kind === "text").map((m) => m.payload.text ?? m.payload.t);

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
  await a.send(a.draft(g.id, text("one")));
  await b.leave(g.id);
  a.sendKeys.clear();
  const m = await a.send(a.draft(g.id, text("two")));
  const row = server.table("messages").find((r) => r.id === m.id);
  assert.equal((await b.decrypt(row)).payload.t, "locked");
});

test("a new browser never replaces the phone's key, and works once linked", async () => {
  const { server, people: [phoneFriend], g } = await gangOf("friend");
  // The phone: a key we can also export, as the app does.
  const pair = await crypto.subtle.generateKey("X25519", true, ["deriveBits"]);
  const privateRaw = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).slice(-32);
  const publicRaw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const phone = await person(server, "me");
  const publicKey = c.buildPublicKeyset(publicRaw);
  await phone.keystore.set(phone.me, { privateKey: pair.privateKey, publicRaw, publicKey, keyId: await c.keyIdOf(publicKey) });
  assert.equal(await phone.unlock(), true);
  await phone.joinGang(g.invite_code);
  await phoneFriend.send(phoneFriend.draft(g.id, text("secret")));

  const browser = await person(server, "me", phone.me);
  const before = structuredClone(server.table("user_keys"));
  assert.equal(await browser.unlock(), false);
  assert.deepEqual(server.table("user_keys"), before);

  const link = await browser.startLink();
  assert.equal(await browser.finishLink(link), false);
  // What the phone does after scanning the code.
  const scanned = c.b64(Uint8Array.from(atob(link.code.replace("gng://link/", "").replaceAll("-", "+").replaceAll("_", "/")), (x) => x.charCodeAt(0)));
  const id = await c.keyIdOf(scanned);
  const body = c.utf8(JSON.stringify({ publicKey, privateKeyset: privateKeyset(privateRaw, publicRaw) }));
  server.write("web_links", { id, sealed: await c.wrap(scanned, body, `gng-link-v1|${phone.me}|${id}`) }, phone.me);
  assert.equal(await browser.finishLink(link), true);
  assert.equal(server.table("web_links").length, 0);
  assert.deepEqual(await texts(browser, g), ["secret"]);
  await browser.send(browser.draft(g.id, text("from the web")));
  assert.deepEqual(await texts(phoneFriend, g), ["secret", "from the web"]);
  assert.deepEqual(server.table("user_keys"), before, "still the phone's key");
});

/** A private Tink keyset, laid out the way the app serializes it. */
function privateKeyset(priv, pub) {
  const len = (n) => (n < 128 ? [n] : [128 | (n & 127), n >> 7]);
  const field = (n, b) => c.concat(new Uint8Array([(n << 3) | 2, ...len(b.length)]), b);
  const int = (n, v) => new Uint8Array([n << 3, v]);
  const pubMsg = c.concat(field(2, c.concat(int(1, 1), int(2, 1), int(3, 2))), field(3, pub));
  const data = c.concat(field(1, c.utf8("type.googleapis.com/google.crypto.tink.HpkePrivateKey")), field(2, c.concat(field(2, pubMsg), field(3, priv))), int(3, 2));
  const key = c.concat(field(1, data), int(2, 1), int(3, 9), int(4, 3));
  return c.b64(c.concat(int(1, 9), field(2, key)));
}

test("reactions, votes, edits, deletes and attachments", async () => {
  const { server, people: [a, b], g } = await gangOf("a", "b");
  const m = await a.send(a.draft(g.id, text("helo")));
  await b.react(g.id, m.id, "🔥");
  await b.vote(g.id, m.id, [0, 2]);
  assert.equal((await a.reactions(g.id, 0)).get(m.id).get(b.me), "🔥");
  assert.deepEqual((await a.votes(g.id, 0)).get(m.id).get(b.me), [0, 2]);
  await b.vote(g.id, m.id, []);
  assert.equal((await a.votes(g.id, 0)).size, 0);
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

test("helpers match the app", () => {
  assert.deepEqual(f.decodeVote(f.encodeVote([9, 0])), [0, 9]);
  assert.deepEqual(f.toggleVote([0], 2, false), [2]);
  assert.deepEqual(f.pollDraft(" Lunch? ", ["A", " ", "a", "B"]), { question: "Lunch?", options: ["A", "B"] });
  assert.equal(f.pollText({ question: "Lunch?", options: ["A", "B"] }), "📊 Lunch?\n• A\n• B");
  assert.equal(f.encodeWave([0.1, 0.9]).length, 40);
  assert.equal(f.clock(7900), "0:07");
  assert.ok(f.matches(f.searchWords("cafe"), "Nescafé"));
  assert.ok(!f.matches(f.searchWords("खाना"), "खुनी"));
  assert.equal(f.inviteCode("https://krishbnsl.github.io/gng/join/?c=k7p2qx"), "K7P2QX");
  assert.equal(f.inviteCode("https://example.com/abcdef"), null);
});

test("the demo starts and has chats to show", async () => {
  const me = await startDemo();
  const chats = await me.conversations();
  assert.equal(chats.length, 3);
  for (const chat of chats) assert.ok((await me.messages(chat.id)).every((m) => m.payload.t !== "locked"));
});
