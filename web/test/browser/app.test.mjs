import assert from "node:assert/strict";
import { inBrowser } from "./driver.mjs";

const C = "Chai Club";
const close = (p) => p.click(".sheet [aria-label=Close]");

inBrowser("the chat list: newest first, previews, unread, tab title", async (p) => {
  await p.start();
  assert.deepEqual(await p.texts(".chat-row strong"), ["Bilal Khan", C]);
  await p.see(".chat-row .last-line", "hey there");
  const total = async () => (await p.texts(".badge")).filter((x) => x !== "@").reduce((n, x) => n + Number(x), 0);
  assert.equal(await p.run(() => document.title), `(${await total()}) gng`);
  const focused = await p.run((c) => { const row = $t(".chat-row", c); row.focus(); return row.hash; }, C);
  await p.says("Asha", { t: "text", text: "@Me Myself look" });
  await p.see(".chat-row", "Asha: @Me Myself look");
  await p.until((c) => document.querySelector(".chat-row strong").textContent === c, C);
  assert.equal(await p.run(() => document.activeElement.hash), focused);
  await p.run(async (c) => { const a = await T.friend("Asha Rao"); await T.people.say(a, T.chat(c), { t: "text", text: "@all now", mentions: ["me-id"] }); }, C);
  await p.see(".chat-row .badge", "@");
  assert.equal(await p.run(() => document.title), `(${await total()}) gng`);
});

inBrowser("the open chat is in the address: reload, back, and nonsense", async (p) => {
  await p.start(C);
  await p.reload();
  await p.see(".chat-title", C);
  await p.open("Bilal Khan");
  await p.run(() => history.back());
  await p.see(".chat-title", C);
  await p.run(() => { location.hash = "c=nope"; });
  await p.see(".empty", "Pick a chat");
  assert.equal(await p.run(() => location.hash), "");
});

inBrowser("searching for chats and people", async (p) => {
  await p.start();
  await p.type("chai", "#search");
  await p.see(".chat-list h2", "Chats");
  assert.deepEqual(await p.texts(".chat-row strong"), [C]);
  await p.fill("#search", "asha");
  await p.see(".chat-list h2", "People on gng");
  await p.click(".chat-row", "@asha");
  await p.see(".chat-title", "Asha Rao");
  assert.equal(await p.run(() => document.querySelector("#search").value), "");
  await p.fill("#search", "zzzz");
  await p.see(".note", "Nobody found");
});

inBrowser("messaging someone from the menu", async (p) => {
  await p.start();
  await p.click("[aria-label='New chat']"); await p.click(".menu button", "Message someone");
  await p.see(".sheet .chat-row", "Bilal Khan");
  await p.type("ash", ".sheet input");
  await p.gone(".sheet .chat-row", "Bilal Khan");
  await p.click(".sheet .chat-row", "Asha Rao");
  await p.see(".chat-title", "Asha Rao");
  await p.write("hello");
  await p.see(".when", "Sent");
});

inBrowser("starting a gang and inviting people", async (p) => {
  await p.start();
  await p.click("[aria-label='New chat']"); await p.click(".menu button", "Start a gang");
  await p.type("Night Canteen", ".sheet input");
  await p.click(".icon-pick [aria-label=Coffee]");
  assert.deepEqual(await p.run(() => [...document.querySelectorAll(".icon-pick [aria-checked=true]")].map((b) => b.ariaLabel)), ["Coffee"]);
  await p.click(".sheet .primary", "Start gang");
  await p.see(".sheet", "Invite people");
  const g = await p.run(() => ({ ...T.chat("Night Canteen") }));
  assert.equal(g.emoji, "coffee");
  await p.see(".sheet .code", g.invite_code);
  await p.run(() => { navigator.clipboard.writeText = async (t) => { globalThis.copied = t; }; });
  await p.click(".sheet .primary", "Copy link");
  await p.see("#toast", "Link copied");
  assert.equal(await p.run(() => copied), "https://krishbnsl.github.io/gng/join/?c=" + g.invite_code);
  await close(p);
  await p.see(".chat-title", "Night Canteen");
  await p.see(".event", "is live");
  // Someone joining shows up live.
  await p.run(async (code) => (await T.friend("Asha Rao")).joinGang(code), g.invite_code);
  await p.see(".event", "Asha Rao joined");
  await p.see(".chat-title", "2 members · Asha");
});

inBrowser("joining with a code", async (p) => {
  await p.start();
  await p.run(async () => { const g = await (await T.friend("Asha Rao")).createGang("Lab", "computer"); T.server.table("groups").find((x) => x.id === g.id).invite_code = "K7P2QX"; T.server.table("groups").find((x) => x.name === "Chai Club").invite_code = "AAAAAA"; });
  const code = async (text) => { await p.click("[aria-label='New chat']"); await p.click(".menu button", "Join with a code"); await p.type(text, ".sheet input"); await p.click(".sheet .primary", "Continue"); };
  await code("abc");
  await p.see("#toast", "6 letters and digits");
  await close(p);
  await code("ZZZZZZ");
  await p.see("#toast", "No gang has that code");
  await code("aaaaaa"); // already in it
  await p.see(".chat-title", C);
  await code("https://krishbnsl.github.io/gng/join/?c=k7p2qx");
  await p.see(".sheet .hero", "1 member");
  await p.click(".sheet .primary", "Join");
  await p.see(".chat-title", "Lab");
});

inBrowser("chat info: members, muting, leaving", async (p) => {
  await p.start(C);
  await p.click(".chat-title"); await p.see(".about.shown"); await p.still();
  await p.see(".chat-title", "3 members"); await p.gone(".about", "Chai Club"); // the bar says it already
  await p.gone(".panel h2");
  await p.see(".about-person", "AshaAdmin");
  await p.click(".about-button[aria-label^='Mute']"); await p.click(".menu button", "For 8 hours");
  await p.see(".about-button[aria-label^='Unmute']");
  const until = await p.run((c) => T.server.table("group_members").find((m) => m.group_id === T.chat(c).id && m.user_id === "me-id").muted_until, C);
  assert.ok(Math.abs(new Date(until) - Date.now() - 8 * 3600_000) < 60_000);
  await p.open("Bilal Khan");
  const title = await p.run(() => document.title);
  await p.says("Asha", "quiet");
  await p.see(".chat-row .badge.quiet");
  assert.equal(await p.run(() => document.title), title, "muted chats don't count");
  await p.open(C); await p.click(".chat-title"); await p.see(".about.shown"); await p.still();
  await p.click(".about-button[aria-label^='Unmute']");
  await p.see(".about-button[aria-label^='Mute']");
  await p.click(".about-button[aria-label^='Leave gang']");
  await p.click(".sheet .danger", "Leave");
  await p.gone(".chat-row", C);
});

inBrowser("on a phone the side panel takes focus and gives it back", async (p) => {
  await p.size(390, 844, true);
  await p.start(C);
  await p.tool("Plans");
  await p.see(".panel[role=dialog][aria-modal=true]", "Plans and exams");
  assert.equal(await p.run(() => document.activeElement === $t(".panel [aria-label=Close]")), true);
  await p.key("Tab");
  assert.equal(await p.run(() => !!document.activeElement.closest(".panel")), true);
  await p.run(() => $t(".panel-tabs button", "Squad").focus());
  await p.key("Enter");
  await p.see(".panel", "Squad");
  assert.equal(await p.run(() => document.activeElement.textContent), "Squad", "the keyboard stays on the tab");
  await p.size(1280, 800);
  await p.until(() => $t(".panel").role !== "dialog" && !$t(".app > .main").inert);
  await p.size(390, 844, true);
  await p.see(".panel[role=dialog]");
  await p.key("Escape");
  await p.gone(".panel");
  assert.equal(await p.run(() => document.activeElement.classList.contains("more-tools")), true);
});

inBrowser("checking a friend's safety code, and messaging from the member list", async (p) => {
  await p.start(C);
  await p.tool("Chat info"); await p.see(".about.shown"); await p.still();
  await p.click(".about-person", "Asha");
  await p.click(".sheet .reach button", "Message");
  await p.see(".chat-title", "Asha Rao");
  await p.click(".chat-title"); await p.see(".about.shown"); await p.still(); await p.click(".about-button[aria-label^='Verify encryption']");
  await p.see(".sheet .code");
  assert.equal(await p.text(".sheet .code"), await p.run(async () => (await T.friend("Asha Rao")).safetyCode("me-id")));
});

inBrowser("plans: make, answer, delete, and others' answers live", async (p) => {
  await p.start(C);
  await p.tool("Plans and exams");
  await p.see(".panel", "Nothing coming up");
  await p.click(".kinds button", "Snacks");
  assert.equal(await p.run(() => document.querySelector(".sheet [name=title]").value), "Evening snacks");
  assert.match(await p.run(() => document.querySelector(".sheet [name=when]").value), /T17:30$/);
  await p.fill(".sheet [name=title]", "Chai run");
  await p.type("Mic Mac", '.sheet input[placeholder="Mic Mac"]');
  await p.click(".sheet .primary");
  await p.see(".plan", "Chai run");
  await p.see(".plan", "Mic Mac");
  await p.see(".plan", "Nobody's in yet");
  await p.click(".plan .segments button", "I'm in");
  await p.see(".plan", "1 going: You");
  assert.equal(await p.run(() => $t(".plan .segments button", "I'm in").ariaPressed), "true");
  await p.run(async (c) => { const a = await T.friend("Asha Rao"); await a.rsvp((await a.plans(T.chat(c).id))[0], "in"); }, C);
  await p.see(".plan", "Asha");
  assert.equal(await p.run(() => T.server.table("plans")[0].kind), "snacks");
  await p.click(".plan [aria-label='Delete plan']");
  await p.click(".sheet .danger");
  await p.gone(".plan");
});

inBrowser("exams, with how soon they are", async (p) => {
  await p.start(C);
  await p.tool("Plans and exams");
  await p.click(".panel .tonal", "Add exam");
  await p.type("Operating Systems", ".sheet input[type=text]");
  await p.run(() => { document.querySelector(".sheet input[type=date]").value = new Date(Date.now() + 86400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }); });
  await p.click(".sheet .primary");
  await p.see(".exam.soon", "Tomorrow");
  await p.see(".exam", "Operating Systems");
});

inBrowser("settings: profile, photo and theme are kept", async (p) => {
  await p.start();
  await p.click(".my-button");
  await p.fill(".sheet input[name=name]", "Mina");
  await p.fill(".sheet input[name=status]", "surviving on chai");
  await p.run(async () => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 900, height: 300 }), d = new DataTransfer();
    d.items.add(new File([await new Promise((r) => canvas.toBlob(r))], "me.png", { type: "image/png" }));
    const input = document.querySelector(".sheet input[type=file]"); input.files = d.files; input.dispatchEvent(new Event("change"));
  });
  await p.see(".sheet .avatar img");
  await p.click(".sheet .primary", "Save profile");
  await p.see("#toast", "Saved");
  const me = await p.run(async () => { const x = T.server.table("profiles").find((q) => q.id === "me-id"); const b = await createImageBitmap(await (await fetch(x.avatar_url)).blob()); return [x.display_name, x.status_text, x.username, b.width, b.height]; });
  assert.deepEqual(me, ["Mina", "surviving on chai", "myself", 300, 300]);
  await p.click(".sheet .segments button", "Dark");
  const background = () => p.run(() => getComputedStyle(document.documentElement).backgroundColor);
  assert.equal(await background(), "rgb(0, 0, 0)");
  await p.run(() => T.server.table("profiles").forEach((x) => { x.avatar_url = null; })); // blob addresses end with the page
  await p.reload();
  await p.see(".chat-row");
  assert.equal(await background(), "rgb(0, 0, 0)");
  await p.click(".my-button");
  assert.equal(await p.run(() => document.querySelector(".sheet input[name=name]").value), "Mina");
  await p.click(".sheet .segments button", "Auto");
  assert.equal(await background(), "rgb(244, 242, 240)");
});

const notifications = (permission) => `() => { globalThis.shown = []; globalThis.Notification = class { static permission = "${permission}"; static requestPermission = async () => "${permission}"; constructor(title, o) { shown.push([title, o.body]); } close() {} }; }`;

inBrowser("notifications: only when away, not for muted chats unless you're tagged", async (p) => {
  await p.early(notifications("granted"));
  await p.start();
  await p.click(".my-button"); await p.click(".sheet .switch", "Notify me"); await close(p);
  await p.says("Asha", "looking at it");
  await p.see(".chat-row", "looking at it");
  assert.deepEqual(await p.run(() => shown), []);
  await p.run(() => T.hide(true));
  await p.says("Asha", "are you there");
  await p.until(() => shown.length === 1);
  assert.deepEqual(await p.run(() => shown[0]), [C, "Asha: are you there"]);
  await p.run(() => T.hide(false));
  await p.open(C); await p.click(".chat-title"); await p.see(".about.shown"); await p.still(); await p.click(".about-button[aria-label^='Mute']"); await p.click(".menu button", "For a week"); await p.see(".about-button[aria-label^='Unmute']");
  await p.run(() => T.hide(true));
  await p.says("Asha", "shh");
  await p.run(async (c) => { await T.people.say(await T.friend("Asha Rao"), T.chat(c), { t: "text", text: "@Me Myself!", mentions: ["me-id"] }); }, C);
  await p.until(() => shown.length === 2);
  assert.equal(await p.run(() => shown[1][1]), "Asha: @Me Myself!");
});

inBrowser("notifications stay off when the browser says no", async (p) => {
  await p.early(notifications("denied"));
  await p.start();
  await p.click(".my-button"); await p.click(".sheet .switch", "Notify me");
  await p.see("#toast", "Allow notifications");
  assert.equal(await p.run(() => $t(".sheet .switch", "Notify me").querySelector("input").checked), false);
});

inBrowser("losing the connection shows, and what was missed is fetched after", async (p) => {
  await p.start(C);
  const status = (s) => p.run((x) => { for (const ch of T.server.channels) if (ch.client === T.client && ch.name.startsWith("web-chat")) ch.report(x); }, s);
  // The demo server never disconnects, so hold on to the app's status callback.
  await p.run(() => { const make = T.client.channel; T.client.channel = function (n) { const ch = make.call(this, n), sub = ch.subscribe; ch.subscribe = (fn) => { ch.report = fn; return sub(fn); }; return ch; }; });
  await p.run(() => { sessionStorage.setItem("spy", "1"); });
  await p.early(() => { if (!sessionStorage.getItem("spy")) return; let t; Object.defineProperty(globalThis, "T", { configurable: true, get: () => t, set(v) { t = v; const make = v.client.channel; v.client.channel = function (n) { const ch = make.call(this, n), sub = ch.subscribe; ch.subscribe = (fn) => { ch.report = fn; return sub(fn); }; return ch; }; } }); });
  await p.reload();
  await p.see(".chat-title", C);
  await status("CHANNEL_ERROR");
  await p.see(".offline", "Reconnecting");
  await p.run(async (c) => { const notify = T.server.notify; T.server.notify = () => {}; await T.says("Asha", "you missed this", c); T.server.notify = notify; }, C);
  await p.gone(".bubble", "you missed this");
  await status("SUBSCRIBED");
  await p.gone(".offline");
  await p.see(".bubble", "you missed this");
});

inBrowser("catching up updates an edited preview and removes withdrawn reactions and votes", async (p) => {
  await p.start(C);
  const poll = await p.says("Asha", { t: "text", text: "Tea?", poll: { question: "Tea?", options: ["Yes", "No"] } });
  await p.run(async (c, id) => {
    const a = await T.friend("Asha Rao"), g = T.chat(c);
    await a.vote(g.id, id, [0]);
    await a.react(g.id, id, "🔥");
  }, C, poll);
  await p.says("Asha", "old preview");
  await p.see(".chat-list .channel", "old preview");
  await p.see(".reactions button", "🔥");
  await p.see(".poll", "1 voted");
  await p.run(async (c, id) => {
    const a = await T.friend("Asha Rao"), g = T.chat(c);
    const latest = (await a.messages(g.id)).at(-1);
    const notify = T.server.notify;
    T.server.notify = () => {};
    try {
      await a.edit(latest, "corrected preview", []);
      await a.react(g.id, id, null);
      await a.vote(g.id, id, []);
    } finally {
      T.server.notify = notify;
    }
    T.hide(false);
  }, C, poll);
  await p.see(".bubble", "corrected preview");
  await p.see(".chat-list .channel", "corrected preview");
  await p.see(".poll", "No votes yet");
  await p.gone(".reactions button", "🔥");
});

inBrowser("the demo: friends read and answer, and nothing goes to a server", async (p) => {
  await p.unconfigured();
  await p.go("?demo");
  await p.until(() => document.querySelectorAll(".chat-row").length === 3);
  await p.open("Hostel H4");
  await p.see(".poll", "birthday dinner");
  await p.see(".pinned");
  await p.write("I'm in");
  await p.see(".when", "Read by");
  await p.see(".typing", "is typing");
  await p.until(() => { const all = [...document.querySelectorAll(".bubble")]; return !all.at(-1).classList.contains("mine"); });
  const elsewhere = await p.run(() => performance.getEntriesByType("resource").map((r) => r.name).filter((n) => !n.startsWith(location.origin) && !n.startsWith("blob:") && !n.startsWith("data:")));
  assert.deepEqual(elsewhere, []);
  await p.click(".demo-bar button", "Leave demo");
  await p.until(() => document.querySelectorAll(".chat-row").length === 0 || document.querySelectorAll(".chat-row").length === 3);
});

inBrowser("news arriving in the middle of a click doesn't lose the click", async (p) => {
  await p.start(C);
  const kept = await p.run(async (c) => {
    const row = $t(".chat-row", "Bilal Khan"), general = $t(".channel", "General");
    await T.says("Asha", "one", c); await T.says("Asha", "two", c);
    await new Promise((r) => setTimeout(r, 900)); // the refresh that follows
    return [row.isConnected, general.isConnected, general.textContent.includes("two")];
  }, C);
  assert.deepEqual(kept, [true, true, true]);
});
