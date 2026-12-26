// The look of the chats and what came with it: cards, the bar with Today, the + in a chat, fingers, hidden chats.
import assert from "node:assert/strict";
import { inBrowser } from "./driver.mjs";

const C = "Chai Club", row = ".chat-list .chat-row";
const options = (p, name) => p.run((n) => $t(".chat-list .chat-row", n).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 60, clientY: 200 })), name);
const code = async (p, digits) => { for (const d of digits) await p.click(".pad button", d); };
const hide = async (p, name, silent = true) => {
  await options(p, name); await p.click(".menu button", "Hide chat");
  await p.see(".sheet", `Hide ${name}?`);
  if (!silent) await p.click(".sheet .switch");
  await p.click(".sheet .primary", "Hide chat");
};
const hold = (p) => p.run(async () => { const l = document.querySelector(".logo"); l.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); await new Promise((r) => setTimeout(r, 600)); l.dispatchEvent(new PointerEvent("pointerup", { bubbles: true })); });
const swipe = async (p, from, to) => {
  const at = (i) => ({ x: from[0] + (to[0] - from[0]) * i / 6, y: from[1] + (to[1] - from[1]) * i / 6 });
  await p.cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at(0)] });
  for (let i = 1; i <= 6; i++) await p.cdp("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [at(i)] });
  await p.cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
};

inBrowser("a card and its chat have the same colour, with when and how many on it", async (p) => {
  await p.start();
  await p.says("Asha", "anyone?");
  await p.see(".chat-item.card", C); await p.see(".chat-item.card .badge"); await p.see(".chat-item.card time");
  const colour = await p.run(() => getComputedStyle($t(".chat-list .chat-row", "Chai Club")).backgroundColor);
  await p.open(C);
  assert.equal(await p.run(() => getComputedStyle(document.querySelector(".chat-top")).backgroundColor), colour);
  await p.write("me"); assert.equal(await p.run(() => getComputedStyle($t(".bubble.mine")).backgroundColor), colour);
});

inBrowser("the + in a chat opens what the gang shares, and closes again", async (p) => {
  await p.start(C);
  await p.run(async () => { const a = await T.friend("Asha Rao"); await a.addPlan({ group_id: T.chat("Chai Club").id, kind: "lunch", title: "Momos", starts_at: new Date(Date.now() + 3600_000).toISOString() }); });
  await p.click(".more-tools"); await p.see(".hub.shown .tile-button", "Momos");
  await p.still(); await p.click(".more-tools"); await p.until(() => !document.querySelector(".hub.shown"));
  await p.tool("Map"); await p.see(".panel h2", "Campus map"); await p.until(() => !document.querySelector(".hub.shown"));
});

inBrowser("Today: my things from the list, in the gang I pick", async (p) => {
  await p.start();
  await p.click(".dock-today"); await p.see(".drawer", "Add your classes"); await p.still();
  await p.key("Escape"); await p.gone(".drawer");
  await p.click(".dock-today"); await p.still(); await p.click(".drawer button", "Attendance"); await p.see(".sheet"); await p.key("Escape"); await p.gone(".drawer");
  await p.click(".dock-today"); await p.still(); await p.click(".drawer button", "Expenses");
  await p.see(".chat-title", C); await p.see(".panel .money");
});

inBrowser("the camera on the list asks who it's for first", async (p) => {
  await p.start();
  await p.click(".dock .shoot"); await p.see(".sheet .chat-row", C); await p.gone(".sheet .chat-row", "Announcements"); await p.click(".sheet .chat-row", C);
  await p.see(".chat-title", C); await p.see(".viewfinder");
  await p.key("Escape"); await p.gone(".sheet");
});

inBrowser("fingers: the top drags down to put a chat back, messages go sideways to the next channel", async (p) => {
  await p.size(390, 844, true); await p.start(C);
  await p.run(async () => { const a = await T.friend("Asha Rao"); return a; });
  await p.click(".channels [aria-label='New channel']"); await p.fill(".sheet input[type=text]", "lunch"); await p.click(".sheet .primary"); await p.see(".chat-title", "#lunch"); await p.still();
  await swipe(p, [60, 450], [330, 460]); await p.see(".chat-title strong", "Announcements");
  await p.still(); await swipe(p, [330, 450], [60, 460]); await p.see(".chat-title", "#lunch"); await p.still();
  await swipe(p, [60, 450], [90, 455]); await p.see(".chat-title", "#lunch"); // too short to mean it
  await swipe(p, [150, 30], [150, 80]); await p.still(); await p.see(".chat"); // so is this
  await swipe(p, [150, 30], [150, 330]); await p.gone(".chat"); await p.see(row, C);
  assert.equal(await p.run(() => document.querySelector(".main").style.transform), "");
});

inBrowser("hiding a chat: gone everywhere until the code, and again after leaving", async (p) => {
  await p.start(C);
  await hide(p, C);
  await p.see(".sheet", "Choose a code"); await code(p, "2468"); await p.see(".pad-say", "Once more"); await code(p, "1111"); await p.see(".pad-say", "weren't the same");
  await code(p, "2468"); await p.see(".pad-say", "Once more"); await code(p, "2468");
  await p.gone(".chat"); await p.gone(row, C);
  assert.ok(!(await p.run(() => JSON.stringify(localStorage))).includes("2468"), "the code itself isn't kept");
  await p.says("Asha", "psst"); await p.gone(row, C); await p.until(() => !document.title.includes("(2)"));
  await p.fill("#search", "chai"); await p.gone(row, C); await p.key("Escape");
  await p.reload(); await p.see(".chat-list"); await p.gone(row, C);
  // Its address asks for the code too.
  await p.run(() => { location.hash = "c=" + T.chat("Chai Club").id; }); await p.see(".sheet", "Hidden chats"); await p.gone(".chat"); await p.key("Escape"); await p.gone(".sheet");
  await hold(p); await code(p, "0000"); await p.see(".pad-say", "Wrong code"); await code(p, "2468"); await p.gone(".sheet");
  await p.see(".logo", "Hidden"); await p.open(C); await p.see(".bubble", "psst");
  await p.run(() => T.hide(true)); await p.gone(".chat"); await p.run(() => T.hide(false)); await p.see(".logo", "gng"); await p.gone(row, C);
  // The other way in, and out for good.
  await p.click(".my-button"); await p.click(".sheet .list-item", "Hidden chats"); await code(p, "2468"); await p.see(row, C);
  await options(p, C); await p.click(".menu button", "Stop hiding"); await p.gone(row, C);
  await p.click(".dock-today", "Lock"); await p.see(row, C);
  assert.equal(await p.run(() => Object.entries(localStorage).find(([k]) => k.startsWith("gng:hidden"))[1]), '{"chats":{}}', "the next one gets a new code");
});

inBrowser("hidden chats: too many wrong codes have to wait", async (p) => {
  await p.start(); await hide(p, C); await code(p, "2468"); await p.see(".pad-say", "Once more"); await code(p, "2468"); await p.gone(row, C);
  await hold(p);
  for (let i = 0; i < 5; i++) { await code(p, "0000"); await p.until(() => !document.querySelector(".pad-dots .on")); }
  await p.see(".pad-say", "Too many tries"); await code(p, "2468"); await p.see(".pad-say", "Too many tries"); await p.gone(row, C);
});

inBrowser("cards are one stack, all the same size; the open one is pulled a little way out, once", async (p) => {
  await p.start();
  const look = () => p.run(() => {
    const all = [...document.querySelectorAll(".chat-item")], box = (e) => e.getBoundingClientRect();
    return { heights: new Set(all.map((e) => e.offsetHeight)).size, stacked: all.slice(1).every((e, i) => { const b = box(e); return b.top < box(all[i]).bottom - 10 && document.elementFromPoint(b.x + b.width / 2, b.top + 6).closest(".chat-item") === e; }),
      out: all.filter((e) => e.matches(".lifted")).map((e) => [e.querySelector("strong").textContent, getComputedStyle(e).translate, parseFloat(getComputedStyle(e).rotate) > 1, box(e).width > Math.max(0, ...all.filter((x) => x !== e).map((x) => box(x).width))]) };
  });
  assert.deepEqual(await look(), { heights: 1, stacked: true, out: [] });
  await p.open(C); await p.still(); assert.deepEqual(await look(), { heights: 1, stacked: true, out: [[C, "0px -6px", true, true]] });
  await new Promise((r) => setTimeout(r, 500)); await p.says("Asha", "again"); await p.see(".chat-item.lifted", "again"); assert.equal(await p.run(() => document.querySelectorAll(".pop").length), 0);
  await p.open("Bilal Khan"); await p.still(); assert.deepEqual(await look(), { heights: 1, stacked: true, out: [["Bilal Khan", "0px -6px", true, true]] });
});

inBrowser("the chat list is as wide as you drag it, within reason, and stays so", async (p) => {
  await p.start(C);
  const width = () => p.run(() => Math.round(document.querySelector(".sidebar").getBoundingClientRect().width)), mouse = (type, x, more) => p.cdp("Input.dispatchMouseEvent", { type, x, y: 300, button: "left", clickCount: 1, ...more });
  const drag = async (to) => { const x = await width(); await mouse("mousePressed", x); await mouse("mouseMoved", (x + to) / 2, { buttons: 1 }); await mouse("mouseMoved", to, { buttons: 1 }); await mouse("mouseReleased", to); };
  assert.equal(await width(), 372);
  await drag(560); assert.equal(await width(), 560);
  await p.reload(); await p.see(".chat"); assert.equal(await width(), 560, "kept");
  await drag(50); assert.equal(await width(), 300); await drag(1270); assert.equal(await width(), 880, "the chat keeps its room");
  await p.tool("Plans and exams"); await p.see(".panel"); await p.still(); assert.ok(await width() <= 532, "and with a panel open too"); await p.click(".panel [aria-label=Close]");
  await p.size(900, 800); assert.equal(await width(), 500); await p.size(1280, 800);
  await p.run(() => document.querySelector(".edge").focus()); const key = (k) => p.run((n) => document.querySelector(".edge").dispatchEvent(new KeyboardEvent("keydown", { key: n, bubbles: true, cancelable: true })), k);
  await key("Home"); await key("ArrowRight"); assert.deepEqual([await width(), await p.run(() => document.querySelector(".edge").ariaValueNow)], [324, "324"]);
  await p.run(() => document.querySelector(".edge").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))); assert.equal(await width(), 372);
  await p.size(390, 800, true); await p.gone(".edge");
});

inBrowser("an open chat fills the width it has: messages, and the box to write in", async (p) => {
  await p.size(1600, 900); await p.start(C); await p.write("mine"); await p.see(".bubble.mine"); await p.still();
  const gaps = () => p.run(() => { const box = (s) => document.querySelector(s).getBoundingClientRect(), chat = box(".paper"); return [box(".composer").left - chat.left, chat.right - box(".composer").right, chat.right - box(".bubble.mine").right, box(".row:not(.mine)").left - chat.left].map(Math.round); });
  for (const w of [1600, 1000]) { await p.size(w, 900); await p.until(() => true); const all = await gaps(); assert.ok(all.every((x) => x >= 0 && x <= 36), `${w}: ${all}`); }
});
