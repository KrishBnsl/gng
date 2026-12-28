import assert from "node:assert/strict";
import { inBrowser, sleep } from "./driver.mjs";

const C = "Chai Club";
const more = async (p, bubble, item) => { // the menu on a message
  await p.click(".bubble", bubble, { button: "right" });
  if (item) await p.click(".menu [role=menuitem]", item);
};
const fromBottom = (p) => p.run(() => { const s = document.querySelector(".scroller"); return Math.round(s.scrollHeight - s.scrollTop - s.clientHeight); });

inBrowser("writing: Enter sends, Shift+Enter doesn't, links work and HTML is just text", async (p) => {
  await p.start(C);
  await p.write("<img src=x onerror=alert(1)> see https://example.com/a, ok");
  await p.see(".bubble.mine", "<img src=x");
  assert.deepEqual(await p.run(() => { const a = document.querySelector(".bubble.mine a"); return [a.href, a.target, a.rel]; }), ["https://example.com/a", "_blank", "noopener noreferrer"]);
  await p.type("one", ".composer textarea"); await p.key("Enter", { shift: true }); await p.type("two");
  assert.equal(await p.run(() => document.querySelector("textarea").value), "one\ntwo");
  await p.click(".composer .send");
  await p.see(".bubble.mine", "one\ntwo");
  await p.see(".when", "Sent");
  await p.key("Enter"); // nothing written: nothing sent
  assert.deepEqual((await p.run((c) => T.seenBy("Asha", c), C)).slice(-2), ["<img src=x onerror=alert(1)> see https://example.com/a, ok", "one\ntwo"]);
});

inBrowser("messages written quickly arrive in order, once each", async (p) => {
  await p.start(C);
  for (const t of ["1", "2", "3", "4", "5"]) await p.write(t);
  await p.until(() => /Sent/.test($t(".when", "Sent")?.textContent) && !$t(".when", "Sending"));
  assert.deepEqual((await p.texts(".bubble.mine")), ["1", "2", "3", "4", "5"]);
  assert.deepEqual((await p.run((c) => T.seenBy("Bilal", c), C)).slice(-5), ["1", "2", "3", "4", "5"]);
});

inBrowser("a message that couldn't be sent can be tried again or deleted", async (p) => {
  p.expect(/Failed to fetch/);
  await p.start(C);
  await p.run(() => T.failOnce("messages"));
  await p.write("first try");
  await p.see(".when", "Not sent");
  await p.see("#toast", "offline");
  await p.open("Bilal Khan");
  await p.open(C);
  await p.see(".bubble.mine", "first try");
  await p.click(".failed button", "Try again");
  await p.see(".when", "Sent");
  assert.equal((await p.texts(".bubble.mine")).length, 1);
  await p.run(() => T.failOnce("messages"));
  await p.write("never mind");
  await p.click(".failed button", "Delete");
  await p.open("Bilal Khan");
  await p.open(C);
  await p.gone(".bubble", "never mind");
});

inBrowser("others' messages and typing arrive live, and don't pull you down while you read", async (p) => {
  await p.start(C, { messages: 40 });
  assert.equal(await fromBottom(p), 0, "opens at the newest message");
  await p.run(async (c) => { const a = await T.friend("Asha Rao"); globalThis.typing = a.typing(T.chat(c).id, () => {}); typing.ping(); }, C);
  await p.see(".typing", "Asha is typing…");
  await p.says("Asha", "new one");
  await p.see(".bubble", "new one");
  assert.equal(await p.text(".typing"), "", "typing ends with the message");
  assert.equal(await fromBottom(p), 0);
  await p.run(() => { document.querySelector(".scroller").scrollTop = 400; });
  await p.see(".to-bottom");
  await p.says("Bilal", "while you were up there");
  await p.until(() => [...document.querySelectorAll(".bubble")].some((b) => b.textContent === "while you were up there"));
  assert.ok(await fromBottom(p) > 500);
  await p.click(".to-bottom");
  await p.until(() => { const s = document.querySelector(".scroller"); return s.scrollHeight - s.scrollTop - s.clientHeight < 2; });
});

inBrowser("typing tells the others", async (p) => {
  await p.start(C);
  await p.run(async (c) => { globalThis.heard = []; (await T.friend("Asha Rao")).typing(T.chat(c).id, (id) => heard.push(id)); }, C);
  await p.type("h", ".composer textarea"); await p.type("i");
  assert.deepEqual(await p.run(() => heard), ["me-id"]);
});

inBrowser("older messages load as you scroll up, without jumping", async (p) => {
  await p.start(C, { messages: 130 });
  assert.equal(await p.run(() => document.querySelectorAll(".bubble").length), 60);
  const top = () => p.run(() => { const s = document.querySelector(".scroller").getBoundingClientRect(), b = [...document.querySelectorAll(".bubble")].find((x) => x.getBoundingClientRect().top >= s.top); return [b.textContent, Math.round(b.getBoundingClientRect().top)]; });
  const before = await p.run(() => { document.querySelector(".scroller").scrollTop = 250; const s = document.querySelector(".scroller").getBoundingClientRect(), b = [...document.querySelectorAll(".bubble")].find((x) => x.getBoundingClientRect().top >= s.top); return [b.textContent, Math.round(b.getBoundingClientRect().top)]; });
  await p.until(() => document.querySelectorAll(".bubble").length === 120);
  const now = await top();
  assert.equal(now[0], before[0]);
  assert.ok(Math.abs(now[1] - before[1]) <= 2, `${before} → ${now}`);
  await p.run(() => { document.querySelector(".scroller").scrollTop = 0; });
  await p.see(".note.lock", "end-to-end encrypted");
  assert.equal(await p.run(() => document.querySelectorAll(".bubble").length), 131);
});

inBrowser("history skips full pages of locally hidden messages", async (p) => {
  await p.start(C, { messages: 123 });
  await p.run((c) => {
    const id = T.chat(c).id;
    const hidden = T.server.table("messages").filter((m) => m.group_id === id).slice(-120).map((m) => m.id);
    localStorage.setItem("gng:hidden:me-id:" + id, JSON.stringify(hidden));
  }, C);
  await p.reload();
  await p.see(".bubble", "note 4");
  await p.gone(".bubble", "welcome everyone");
  await p.gone(".note", "Loading older messages");
});

inBrowser("replying, and jumping to what was replied to", async (p) => {
  await p.start(C, { messages: 40 });
  await p.click(".row .tools [aria-label=Reply]");
  await p.see(".context", "Replying to Asha Rao");
  await p.write("thanks!");
  await p.see(".bubble.mine .quote", "welcome everyone");
  await p.gone(".context", "Replying");
  await p.click(".bubble.mine .quote");
  await p.see(".flash", "welcome everyone");
  await p.click(".row .tools [aria-label=Reply]");
  await p.key("Escape");
  await p.gone(".context", "Replying");
});

inBrowser("reactions: add, change, take back, and see others'", async (p) => {
  await p.start(C);
  await p.click(".row .tools [aria-label=React]");
  await p.click(".menu .emoji-row button", "🔥");
  await p.see(".reactions .own", "🔥");
  await p.run(async (c) => { const a = await T.friend("Asha Rao"), g = T.chat(c); const m = (await a.messages(g.id)).at(-1); await a.react(g.id, m.id, "🔥"); }, C);
  await p.see(".reactions .own", "🔥 2");
  assert.match(await p.run(() => $t(".reactions button").title), /Asha Rao/);
  await p.click(".row .tools [aria-label=React]");
  await p.click(".menu .emoji-row button", "👍");
  await p.see(".reactions .own", "👍");
  await p.click(".reactions .own", "👍");
  await p.gone(".reactions .own");
  await p.see(".reactions button", "🔥");
});

inBrowser("a reaction that fails is taken back", async (p) => {
  await p.start(C);
  await p.run(() => T.failOnce("reactions"));
  await p.click(".row .tools [aria-label=React]");
  await p.click(".menu .emoji-row button", "🔥");
  await p.see("#toast", "offline");
  await p.gone(".reactions button");
});

inBrowser("tagging people", async (p) => {
  await p.start(C);
  await p.type("hey @", ".composer textarea");
  await p.see(".mentions");
  assert.deepEqual((await p.texts(".mentions button")).map((t) => t.split("Everyone")[0]).sort(), ["@Asha Rao", "@Bilal Khan", "@all"]);
  await p.type("bi");
  assert.deepEqual(await p.texts(".mentions button"), ["@Bilal Khan"]);
  await p.key("Enter");
  assert.equal(await p.run(() => document.querySelector("textarea").value), "hey @Bilal Khan ");
  await p.type("chai?"); await p.key("Enter");
  await p.see(".bubble.mine .mention", "@Bilal Khan");
  const mentions = () => p.run(() => T.server.table("messages").at(-1).mentions.map((id) => T.server.table("profiles").find((x) => x.id === id).display_name).sort());
  await p.see(".when", "Sent");
  assert.deepEqual(await mentions(), ["Bilal Khan"]);
  await p.type("@al"); await p.key("ArrowDown"); await p.key("Tab"); await p.type("now"); await p.key("Enter");
  await p.see(".bubble.mine .mention", "@all");
  await p.until(() => T.server.table("messages").at(-1).mentions?.length === 2);
  assert.deepEqual(await mentions(), ["Asha Rao", "Bilal Khan"]);
  await p.type("@"); await p.key("Escape");
  await p.gone(".mentions");
});

inBrowser("editing with the up arrow, and seeing others edit", async (p) => {
  p.expect(/Failed to fetch/);
  await p.start(C);
  await p.write("helo");
  await p.see(".when", "Sent");
  await p.key("ArrowUp");
  await p.see(".context", "Editing");
  await p.fill(".composer textarea", "hello");
  await p.run(() => {
    const rpc = T.client.rpc;
    T.client.rpc = function (name, ...args) {
      if (name !== "edit_message") return rpc.call(this, name, ...args);
      this.rpc = rpc;
      return Promise.resolve({ error: { message: "Failed to fetch" } });
    };
  });
  await p.key("Enter");
  await p.see("#toast", "offline");
  await p.see(".context", "Editing");
  await p.see(".bubble.mine", "helo");
  assert.equal(await p.run(() => $t(".composer textarea").value), "hello");
  await p.key("Enter");
  await p.see(".bubble.mine", "hello");
  await p.see(".when", "Edited");
  assert.equal((await p.run((c) => T.seenBy("Asha", c), C)).at(-1), "hello");
  await p.run(async (c) => { const a = await T.friend("Asha Rao"), m = (await a.messages(T.chat(c).id)).find((x) => x.payload.text === "welcome everyone"); await a.edit(m, "welcome all", []); }, C);
  await p.see(".bubble", "welcome all");
});

inBrowser("the menu only offers what's allowed", async (p) => {
  await p.start(C);
  await p.write("mine");
  await p.see(".when", "Sent");
  await more(p, "mine");
  assert.deepEqual(await p.texts(".menu [role=menuitem]"), ["Reply", "Forward", "Copy text", "Pin", "Edit", "Who's read it", "Delete for me", "Delete for everyone"]);
  await p.key("Escape");
  await more(p, "welcome everyone");
  assert.deepEqual(await p.texts(".menu [role=menuitem]"), ["Reply", "Forward", "Copy text", "Pin", "Delete for me"]);
  await p.key("Escape");
  // Too old to change for others.
  await p.run((c) => { T.server.table("messages").filter((m) => m.user_id === "me-id").forEach((m) => { m.created_at = new Date(Date.now() - 3 * 86400_000).toISOString(); }); }, C);
  await p.reload(); await p.see(".chat-title", C);
  await more(p, "mine");
  assert.deepEqual(await p.texts(".menu [role=menuitem]"), ["Reply", "Forward", "Copy text", "Pin", "Who's read it", "Delete for me"]);
});

inBrowser("deleting for everyone, and only for me", async (p) => {
  await p.start(C);
  await p.write("oops");
  await p.see(".when", "Sent");
  await more(p, "oops", "Delete for everyone");
  await p.click(".sheet .danger");
  await p.see(".bubble.quiet", "This message was deleted");
  assert.equal((await p.run((c) => T.seenBy("Asha", c), C)).at(-1), "deleted");
  await more(p, "welcome everyone", "Delete for me");
  await p.gone(".bubble", "welcome everyone");
  await p.reload();
  await p.see(".bubble.quiet");
  await p.gone(".bubble", "welcome everyone");
});

inBrowser("sent, delivered, read", async (p) => {
  await p.start(C);
  await p.write("seen?");
  await p.see(".when", "Sent");
  const mark = (who, read) => p.run(async (w, r, c) => { const b = await T.friend(w), id = T.server.table("messages").findLast((m) => m.user_id === "me-id").id; await b.markSeen(T.chat(c).id, id, r ? id : null); }, who, read, C);
  await mark("Asha Rao", false);
  await p.see(".when", "Delivered");
  await mark("Asha Rao", true);
  await p.see(".when", "Read by Asha");
  await more(p, "seen?", "Who's read it");
  await p.see(".sheet .person", "Asha RaoRead");
  await p.see(".sheet .person", "Bilal KhanNot delivered yet");
  await p.click(".sheet [aria-label=Close]");
  await mark("Bilal Khan", true);
  await p.see(".when", "Read by everyone");
});

inBrowser("reading marks the chat read, unless receipts are off", async (p) => {
  await p.start();
  await p.see(".chat-row .badge");
  await p.open(C);
  await p.until(() => !$t(".chat-row", "Chai Club").querySelector(".badge"));
  const mine = () => p.run((c) => T.server.table("read_states").find((r) => r.group_id === T.chat(c).id && r.user_id === "me-id"), C);
  const first = await mine();
  assert.ok(first.read_id > 0);
  await p.click(".my-button");
  await p.click(".sheet .switch", "Send read receipts");
  await p.click(".sheet [aria-label=Close]");
  await p.says("Asha", "psst");
  await p.until((c, d) => T.server.table("read_states").find((r) => r.group_id === T.chat(c).id && r.user_id === "me-id").delivered_id > d, C, first.delivered_id);
  assert.equal((await mine()).read_id, first.read_id);
});

inBrowser("polls: making one, voting, changing your mind, seeing who voted", async (p) => {
  await p.start(C);
  await p.click("[aria-label=Attach]"); await p.click(".menu button", "Poll");
  assert.equal(await p.run(() => $t(".sheet .primary").disabled), true);
  await p.type("Lunch?", ".sheet input[placeholder=Question]");
  await p.type("Dosa", '.sheet input[placeholder="Option 1"]'); await p.type("Momos", '.sheet input[placeholder="Option 2"]');
  await p.type("Rolls", '.sheet input[placeholder="Option 3"]');
  await p.click(".sheet .switch");
  await p.click(".sheet .primary", "Send poll");
  await p.see(".bubble.mine .poll", "Pick any number");
  await p.until(() => !$t(".option").disabled);
  await p.click(".option", "Dosa"); await p.click(".option", "Rolls");
  await p.run(async (c) => { const a = await T.friend("Asha Rao"), g = T.chat(c); await a.vote(g.id, (await a.messages(g.id)).at(-1).id, [2]); }, C);
  await p.see(".poll", "2 voted");
  assert.deepEqual(await p.run(() => [...document.querySelectorAll(".option")].map((o) => [o.querySelector("b").textContent, o.ariaPressed])), [["1", "true"], ["0", "false"], ["2", "true"]]);
  await p.click(".option", "Dosa");
  await p.until(() => document.querySelector(".option b").textContent === "0");
  await p.click(".poll > button", "see votes");
  await p.see(".sheet", "Rolls · 2");
  await p.see(".sheet .person", "Asha Rao");
  await p.until(async (c) => { const a = await T.friend("Asha Rao"), g = T.chat(c); return JSON.stringify([...(await a.votes(g.id, 0)).values()][0].get("me-id")) === "[2]"; }, C);
});

inBrowser("one-answer polls move your vote", async (p) => {
  await p.start(C);
  await p.says("Asha", { t: "text", text: "x", poll: { question: "Tea?", options: ["Yes", "No"], multiple: false } });
  await p.click(".option", "Yes"); await p.click(".option", "No");
  await p.until(() => [...document.querySelectorAll(".option b")].map((b) => b.textContent).join() === "0,1");
  await p.click(".option", "No");
  await p.see(".poll", "No votes yet");
});

inBrowser("pinned messages", async (p) => {
  await p.start(C, { messages: 90 });
  await more(p, "welcome everyone", "Pin");
  await p.see(".pinned", "welcome everyone");
  await p.run(async (c) => { const a = await T.friend("Asha Rao"); await a.setPinned((await a.messages(T.chat(c).id, { limit: 200 })).find((m) => m.payload.text === "note 3").id, true); }, C);
  await p.see(".pinned", "Pinned 1 of 2");
  await p.see(".pinned", "note 3");
  await p.click(".pinned button", "note 3"); // far back: has to be loaded first
  await p.see(".flash", "note 3");
  await p.see(".pinned", "Pinned 2 of 2");
  await p.click(".pinned [aria-label=Unpin]");
  await p.see(".pinned", "note 3");
  assert.equal(await p.run(() => T.server.table("message_pins").filter((x) => !x.unpinned_at).length), 1);
});

inBrowser("searching, also in messages that aren't loaded", async (p) => {
  await p.start(C, { messages: 130 });
  await p.click("[aria-label='Search this chat']");
  await p.type("note 12");
  await p.see(".count", "1 of 11"); // 129 to 120, and 112
  await p.see(".flash", "note 129");
  await p.click("[aria-label='Older match']");
  await p.see(".count", "2 of 11");
  await p.run(() => document.querySelector("#chat-search").focus());
  await p.key("Enter"); await p.key("Enter", { shift: true }); await p.key("Enter", { shift: true });
  await p.see(".count", "1 of 11");
  await p.fill("#chat-search", "note 59");
  await p.see(".search-note", "Nothing in recent messages");
  await p.click(".search-note button", "Search older");
  await p.see(".flash", "note 59");
  await p.see(".count", "1 of 1");
  await p.fill("#chat-search", "zebra");
  await p.until(() => { const b = $t(".search-note button"); b?.click(); return $t(".search-note", "Nothing found"); });
  await p.key("Escape");
  await p.gone(".searchbar");
});

inBrowser("photos and files: send, open, download", async (p) => {
  await p.start(C);
  await p.run(async () => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 3000, height: 1500 });
    canvas.getContext("2d").fillRect(0, 0, 3000, 1500);
    const d = new DataTransfer();
    d.items.add(new File([await new Promise((r) => canvas.toBlob(r))], "a.png", { type: "image/png" }));
    d.items.add(new File(["the notes"], "notes.pdf", { type: "application/pdf" }));
    const input = document.querySelector(".composer input[type=file]");
    input.files = d.files;
    input.dispatchEvent(new Event("change"));
  });
  await p.see(".file", "notes.pdf");
  await p.see(".bubble.image img:not(.loading)");
  const media = await p.run(async (c) => { const a = await T.friend("Asha Rao"); const [img, file] = (await a.messages(T.chat(c).id)).slice(-2).map((m) => m.payload); return { w: img.media.w, h: img.media.h, thumb: img.media.thumb.length, body: await (await fetch(await a.mediaUrl(file.media))).text() }; }, C);
  assert.deepEqual([media.w, media.h, media.body], [2048, 1024, "the notes"]);
  assert.ok(media.thumb > 50 && media.thumb < 3000);
  assert.ok(!await p.run(async () => (await Promise.all([...T.server.files.values()].map((f) => f.text()))).join().includes("the notes")), "encrypted before it leaves");
  await p.click(".photo");
  await p.see(".sheet.wide img:not(.loading)");
  await p.click(".sheet [aria-label=Close]");
  await p.run(() => { HTMLAnchorElement.prototype.click = function () { globalThis.saved = this.download; }; });
  await p.click(".file");
  await p.until(() => globalThis.saved === "notes.pdf");
});

inBrowser("dropping and pasting files; too big, or not really a picture", async (p) => {
  p.expect(/25 MB|open that image/);
  await p.start(C);
  await p.run(() => {
    const d = new DataTransfer(); d.items.add(new File(["hi"], "drop.txt", { type: "text/plain" }));
    document.querySelector(".chat").dispatchEvent(new DragEvent("drop", { dataTransfer: d, bubbles: true, cancelable: true }));
  });
  await p.see(".file", "drop.txt");
  await p.run(() => {
    const d = new DataTransfer(); d.items.add(new File(["hi"], "paste.txt", { type: "text/plain" }));
    document.querySelector("textarea").dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true }));
  });
  await p.see(".file", "paste.txt");
  const drop = (name, type, big) => p.run((n, t, b) => { const d = new DataTransfer(); d.items.add(new File([b ? new Uint8Array(26 * 1024 * 1024) : "x"], n, { type: t })); document.querySelector(".chat").dispatchEvent(new DragEvent("drop", { dataTransfer: d })); }, name, type, big);
  await drop("big.zip", "application/zip", true);
  await p.see("#toast", "up to 25 MB");
  await drop("fake.png", "image/png");
  await p.see("#toast", "Couldn't open that image");
  assert.equal((await p.texts(".file")).length, 2);
});

inBrowser("a picture that doesn't match what was sent isn't shown", async (p) => {
  p.expect(/tampered|Couldn't/);
  await p.start(C);
  await p.run(async (c) => { const a = await T.friend("Asha Rao"), g = T.chat(c); const media = await a.upload(g.id, new Uint8Array([1, 2, 3]), "image/jpeg", { w: 10, h: 10 }); await T.says("Asha", { t: "image", media: { ...media, sha256: "0".repeat(64) } }, c); }, C);
  await p.until(() => document.querySelector(".bubble.image img")?.alt === "Couldn't load this picture");
});

inBrowser("voice notes: record, send, play", async (p) => {
  await p.start(C);
  await p.click("[aria-label='Record a voice message']");
  await p.see(".recording", "0:01");
  await p.click("[aria-label='Send voice message']");
  await p.see(".bubble.mine .voice");
  const sent = await p.run(async (c) => {
    const a = await T.friend("Asha Rao");
    const wait = async () => { const m = (await a.messages(T.chat(c).id)).at(-1).payload; return m.voice ? m : new Promise((r) => setTimeout(r, 50)).then(wait); };
    const m = await wait();
    return { ms: m.voice.ms, wave: m.voice.wave, mime: m.media.mime, size: m.media.size, name: m.media.name };
  }, C);
  assert.ok(sent.ms >= 1000 && sent.ms < 6000, `${sent.ms} ms`);
  assert.match(sent.wave, /^[0-9a-v]{40}$/);
  assert.match(sent.mime, /^audio\/(mp4|webm)$/);
  assert.ok(sent.size > 500);
  await p.see("[aria-label='Record a voice message']");
  await p.click(".play");
  await p.see(".play", "Pause");
  await p.until(() => document.querySelector(".wave .on"));
  await p.click(".rate", "1×");
  await p.see(".rate", "1.5×");
});

inBrowser("voice notes: discarding, too short, no microphone", async (p) => {
  p.expect(/need the microphone/);
  await p.start(C);
  await p.click("[aria-label='Record a voice message']");
  await p.see(".recording");
  await p.click("[aria-label='Delete recording']");
  await p.gone(".recording");
  await p.click("[aria-label='Record a voice message']");
  await p.click("[aria-label='Send voice message']");
  await p.see("#toast", "too short");
  await p.gone(".recording");
  await p.run(() => { navigator.mediaDevices.getUserMedia = async () => { throw new Error("denied"); }; });
  await p.click("[aria-label='Record a voice message']");
  await p.see("#toast", "Voice messages need the microphone");
  assert.equal(await p.run(() => document.querySelectorAll(".voice").length), 0);
});

inBrowser("what you were writing is kept per chat", async (p) => {
  await p.start(C);
  await p.type("half a thou", ".composer textarea");
  await p.open("Bilal Khan");
  assert.equal(await p.run(() => document.querySelector("textarea").value), "");
  await p.open(C);
  assert.equal(await p.run(() => document.querySelector("textarea").value), "half a thou");
});

inBrowser("messages without a key wait, then unlock when someone shares it", async (p) => {
  await p.start();
  await p.run(async () => {
    const a = await T.friend("Asha Rao"), g = await a.createGang("Night Canteen", "restaurant");
    await T.people.say(a, g, "before you came");
    T.server.write("group_members", { group_id: g.id, user_id: "me-id", role: "member" });
    T.hide(true); T.hide(false);
  });
  await p.open("Night Canteen");
  await p.see(".bubble.quiet", "Waiting for someone");
  await p.run(async () => (await T.friend("Asha Rao")).shareHistory());
  await p.see(".bubble", "before you came");
});

inBrowser("message requests: nothing is given away until you accept", async (p) => {
  await p.start(null, { chats: true });
  await p.run(() => { Object.assign(T.chat("Bilal Khan"), { dm_status: "pending", requested_by: T.find("Bilal").id }); T.hide(true); T.hide(false); });
  await p.see(".chat-list h2", "Message requests");
  await p.open("Bilal Khan");
  await p.see(".request", "Bilal Khan wants to message you");
  await p.gone(".composer textarea");
  await sleep(200);
  assert.equal(await p.run(() => T.server.table("read_states").filter((r) => r.user_id === "me-id").length), 0);
  await p.click(".request button", "Accept");
  await p.write("hi Bilal");
  await p.see(".when", "Sent");
});

inBrowser("declining a request removes it", async (p) => {
  await p.start();
  await p.run(() => { Object.assign(T.chat("Bilal Khan"), { dm_status: "pending", requested_by: T.find("Bilal").id }); T.hide(true); T.hide(false); });
  await p.see(".chat-list h2", "Message requests");
  await p.open("Bilal Khan");
  await p.click(".request button", "Decline");
  await p.gone(".chat-row", "Bilal Khan");
  await p.see(".empty", "Pick a chat");
});

inBrowser("in an admins-only gang, members can read but not write", async (p) => {
  await p.start();
  await p.run((c) => { T.chat(c).message_permission = "admins"; }, C);
  await p.open(C);
  await p.see(".composer .note", "Only admins");
  await p.gone(".composer textarea");
  await more(p, "welcome everyone");
  assert.deepEqual(await p.texts(".menu [role=menuitem]"), ["Forward", "Copy text", "Delete for me"]);
});
