import assert from "node:assert/strict";
import { inBrowser } from "./driver.mjs";

const C = "Chai Club";
/** A friend's browser, in the same page. */
const friend = (p, who, chat = C) => p.run(async (w, c) => {
  const { Room } = await import("./js/room.js"), b = await T.friend(w), g = T.chat(c), room = new Room(b, g.id), there = b.roomPresence(g.id, () => {});
  await room.join(); there.enter();
  (globalThis.rooms ??= {})[w.split(" ")[0]] = Object.assign(room, { there });
}, who, chat);

inBrowser("browsing together without the extension: start, see who's there, open and close pages, leave", async (p) => {
  await p.start(C);
  await p.click(".chat-head [aria-label='Browse together']");
  await p.see(".room-head", "Nobody else is here yet");
  await p.see(".room p", "Get the extension");
  await p.click(".room .text", "Ask them to join");
  await p.see(".bubble.mine", "Come browse with me!");
  await friend(p, "Asha Rao");
  await p.see(".room-head", "Browsing with Asha");
  await p.click(".room-tabs .tonal", "Open a page");
  await p.fill(".sheet input", "just some words");
  await p.click(".sheet .primary", "Open for everyone");
  await p.see("#toast", "doesn't look like a web address");
  await p.run(() => { globalThis.open = (url) => { globalThis.opened = url; }; });
  await p.fill(".sheet input", "video.example/watch?v=1");
  await p.click(".sheet .primary", "Open for everyone");
  await p.gone(".sheet");
  await p.until(() => rooms.Asha.open[0]?.url === "https://video.example/watch?v=1" && opened === "https://video.example/watch?v=1");
  await p.run(() => { rooms.Asha.share("https://docs.example/plan", "Trip plan"); });
  await p.see(".room-tab a", "Trip plan");
  assert.equal(await p.run(() => $t(".room-tab a", "Trip plan").rel), "noopener noreferrer");
  await p.click(".room-tab [aria-label='Stop sharing Trip plan']");
  await p.until(() => rooms.Asha.open.length === 1);
  // The room goes on while I look at another chat.
  await p.open("Bilal Khan");
  assert.equal(await p.run(() => rooms.Asha.people.size), 1);
  await p.gone(".room");
  await p.open(C);
  await p.click(".room .text", "Leave");
  await p.until(() => rooms.Asha.people.size === 0);
  await p.see(".room-going", "Asha is browsing together");
  await p.click(".room-going .primary", "Join");
  await p.see(".room-tab", "video.example");
});

inBrowser("the room fits next to the chat, and phones only get to join", async (p) => {
  await p.start(C);
  await friend(p, "Asha Rao");
  await friend(p, "Bilal Khan");
  await p.see(".room-going", "Asha and Bilal are browsing together");
  await p.click(".room-going .primary", "Join");
  await p.run(() => { for (let i = 0; i < 4; i++) rooms.Asha.share(`https://a.example/${i}`, "A page with quite a long name " + i); });
  await p.see(".room-tab", "long name 3");
  for (const width of [1280, 820, 390, 320]) {
    await p.size(width, 800);
    assert.equal(await p.run(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll(".room *")].every((e) => !e.checkVisibility() || e.getBoundingClientRect().right <= innerWidth + 1)), true, `${width} px`);
  }
  await p.gone(".chat-head [aria-label='Browse together']");
});

inBrowser("no rooms where there are no calls, and a server without them says so", async (p) => {
  p.expect(/room|Room/);
  await p.start("Bilal Khan");
  await p.run(() => { const old = T.client.channel; T.client.channel = function (name) { const ch = old.call(T.client, name); if (name.endsWith(":live")) ch.subscribe = (fn) => { setTimeout(() => fn("CHANNEL_ERROR")); return ch; }; return ch; }; });
  await p.click(".chat-head [aria-label='Browse together']");
  await p.see("#toast", "Couldn't open the room");
  await p.gone(".room");
  await p.see(".chat-head [aria-label='Browse together']");
});
