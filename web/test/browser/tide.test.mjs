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

/** Classes today: someone in one now, or done with one (they started at midnight, so this works at any hour). */
const classes = (p, of) => p.run((of) => {
  const now = new Date(Date.now() + 5.5 * 3600_000), day = now.getUTCDay() || 7;
  T.server.tables.timetable_slots = [];
  for (const [name, starts, ends] of of) T.server.write("timetable_slots", { user_id: T.find(name).id, day, subject: "Maths", starts, ends });
}, of);

inBrowser("the middle of the bar: who's free, and I'm bored", async (p) => {
  await p.start();
  await p.see(".dock-free", "I'm bored"); // nobody has added any classes
  await classes(p, [["Asha", "00:00:00", "00:00:01"], ["Bilal", "00:00:00", "24:00:00"]]);
  await p.reload();
  await p.see(".dock-free", "1 free");
  assert.equal(await p.run(() => document.querySelector(".dock-free").ariaLabel), "Free now: Asha");
  await p.click(".dock-free"); await p.see(".drawer h2", "1 friend is free"); await p.see(".drawer .person", "Asha RaoNo more classes today"); await p.still();
  await p.key("Escape"); await p.gone(".drawer");
  await p.click(".dock-free"); await p.still(); await p.click(".drawer .bored", "I'm bored"); await p.see("#toast", "Told"); await p.gone(".drawer");
  await p.click(".dock-free"); await p.still(); await p.click(".drawer .person", "Asha"); await p.see(".chat-title", "Asha Rao");
});

inBrowser("the camera on the list asks who it's for first", async (p) => {
  await p.start();
  await p.click("[aria-label='New chat']"); await p.click(".menu button", "Send a photo"); await p.see(".sheet .chat-row", C); await p.gone(".sheet .chat-row", "Announcements"); await p.click(".sheet .chat-row", C);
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
  await p.open(C); await p.still(); // a gang's open chat is in the stack inside its card
  assert.deepEqual(await p.run(() => { const all = [...document.querySelectorAll(".chat-list .channel")].filter((e) => getComputedStyle(e).translate !== "none"); return all.map((e) => [e.ariaCurrent, getComputedStyle(e).translate, parseFloat(getComputedStyle(e).rotate) > 1]); }), [["page", "0px -5px", true]]);
  await new Promise((r) => setTimeout(r, 500)); await p.says("Asha", "again"); await p.see(".channel[aria-current]", "again"); assert.equal(await p.run(() => document.querySelectorAll(".pop").length), 0);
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

inBrowser("channels go in the order I drag them into, and stay so", async (p) => {
  await p.start(C);
  for (const name of ["lunch", "trips"]) { await p.click(".channels [aria-label='New channel']"); await p.fill(".sheet input[type=text]", name); await p.click(".sheet .primary"); await p.see(".chat-title", "#" + name); await p.still(); }
  const order = () => p.texts(".channel span"), mid = (name) => p.run((n) => { const b = $t(".channel", n).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; }, name);
  const mouse = (type, x, y, more) => p.cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1, ...more });
  const drag = async (name, onto, past) => { const [x, y] = await mid(name), [, to] = await mid(onto); await mouse("mousePressed", x, y - 20); for (const at of [(y + to) / 2, to + past]) await mouse("mouseMoved", x, at - 20, { buttons: 1 }); return () => mouse("mouseReleased", x, to + past - 20); };
  assert.deepEqual(await order(), ["General", "Announcements", "#lunch", "#trips"]);
  const drop = await drag("#trips", "General", -10); await p.see(".channel.held", "#trips");
  await p.says("Asha", "meanwhile"); await p.see(".channel.held", "#trips"); await drop(); // a message doesn't knock it out of your hand
  await p.until(() => !document.querySelector(".channel.held")); await p.still();
  assert.deepEqual(await order(), ["#trips", "General", "Announcements", "#lunch"]);
  await (await drag("General", "#lunch", 10))(); await p.still();
  assert.deepEqual(await order(), ["#trips", "Announcements", "#lunch", "General"]); await p.see(".chat-title", "#trips"); // dragging one doesn't open it
  await p.click(".channel", "#lunch"); await p.see(".chat-title", "#lunch"); await p.still(); // a click does
  await p.reload(); await p.see(".chat"); await p.see(".channel", "General"); assert.deepEqual(await order(), ["#trips", "Announcements", "#lunch", "General"], "kept");
  const arrow = (name, key) => p.run((n, k) => { const el = $t(".channel", n); el.focus(); el.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey: true, bubbles: true, cancelable: true })); return document.activeElement.textContent.includes(n); }, name, key);
  assert.ok(await arrow("General", "ArrowLeft"), "still on it"); await arrow("#trips", "ArrowLeft");
  assert.deepEqual(await order(), ["#trips", "Announcements", "General", "#lunch"]);
});

inBrowser("a finger holds a channel to move it; without holding, it scrolls", async (p) => {
  await p.size(390, 844, true); await p.start(C); await p.still();
  const order = () => p.texts(".channel span"), ends = () => p.run(() => ["General", "Announcements"].map((n) => { const b = $t(".channel", n).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; }));
  const [a, b] = await ends();
  await swipe(p, a, b); assert.deepEqual(await order(), ["General", "Announcements"]);
  await new Promise((r) => setTimeout(r, 700)); // while the tabs still glide, the browser keeps a touch for scrolling
  const [from, to] = await ends(), touch = (type, at) => p.cdp("Input.dispatchTouchEvent", { type, touchPoints: at ? [{ x: at[0], y: at[1] }] : [] });
  await touch("touchStart", from); await p.see(".channel.held", "General");
  for (const t of [0.3, 0.6, 1]) await touch("touchMove", [from[0] + (to[0] + 20 - from[0]) * t, from[1]]);
  await touch("touchEnd"); await p.until(() => !document.querySelector(".channel.held"));
  assert.deepEqual(await order(), ["Announcements", "General"]); await p.see(".chat-title", C);
});

inBrowser("the name opens everything about the chat, right under it, and closes it again", async (p) => {
  await p.start("Bilal Khan"); await p.still();
  const height = () => p.run(() => document.querySelector(".about").offsetHeight), closed = () => p.until(() => !document.querySelector(".about").offsetHeight);
  const mouse = (type, y, more) => p.cdp("Input.dispatchMouseEvent", { type, x: 800, y, button: "left", clickCount: 1, ...more });
  await mouse("mousePressed", 30); for (const y of [60, 200]) await mouse("mouseMoved", y, { buttons: 1 }); assert.equal(await height(), 0, "dragging does nothing"); await mouse("mouseReleased", 200);
  await p.click(".chat-title"); await p.see(".about.shown [aria-label='Full profile']"); await p.still(); await p.gone(".panel h2");
  assert.equal(await p.run(() => document.querySelector(".chat-top").innerText.split("Bilal Khan").length), 2, "the name is there once");
  await p.click(".about-button[aria-label^='Full profile']"); await p.see(".sheet", "Bilal Khan"); await p.key("Escape"); await p.gone(".sheet");
  await p.click(".more-tools"); await p.see(".hub.shown"); await closed(); await p.still(); // one at a time
  await p.click(".hub .tile-button", "Info"); await p.see(".about.shown"); await p.until(() => !document.querySelector(".hub.shown")); await p.still();
  await p.click(".chat-title"); await closed(); await p.still();
  // It slides both ways, also once it has settled.
  const slides = () => p.run(async () => { const a = document.querySelector(".about"), all = []; document.querySelector(".chat-title").click(); for (const end = performance.now() + 600; performance.now() < end;) { await new Promise(requestAnimationFrame); all.push(a.offsetHeight); } const top = Math.max(...all); return { between: all.filter((x) => x > 4 && x < top - 4).length, last: all.at(-1), top }; });
  const out = await slides(), back = await slides();
  assert.ok(out.between > 3 && out.last === out.top, JSON.stringify(out)); assert.ok(back.between > 3 && back.last === 0, JSON.stringify(back));
  await p.open(C); await p.still(); await p.click(".chat-title"); await p.see(".about.shown .about-people", "Bilal"); await p.see(".about-button[aria-label^='Leave gang']");
});

inBrowser("switching channels doesn't blink, however slow the server is", async (p) => {
  await p.start(C); await p.write("in general"); await p.see(".when", "Sent");
  await p.click(".channels [aria-label='New channel']"); await p.fill(".sheet input[type=text]", "lunch"); await p.click(".sheet .primary"); await p.see(".chat-title", "#lunch"); await p.write("in lunch"); await p.see(".when", "Sent");
  await p.run(async () => { const all = (await import(new URL("js/backend.js", location.href))).Backend.prototype; for (const what of ["messages", "members", "group"]) { const real = all[what]; all[what] = async function (...a) { await new Promise((r) => setTimeout(r, 250)); return real.apply(this, a); }; } });
  const watch = (name) => p.run(async (n) => {
    const seen = new Set(); $t(".channel", n).click();
    for (const end = performance.now() + 700; performance.now() < end;) { await new Promise(requestAnimationFrame); const c = document.querySelector(".chat"), all = [c, c.querySelector(".chat-top"), c.querySelector(".composer"), c.querySelector(".scroller")]; seen.add(JSON.stringify([all.every((e) => getComputedStyle(e).opacity === "1") && c.querySelector(".composer textarea").offsetHeight === 44, !!c.querySelector(".composer textarea"), !!document.querySelector(".chat-list .channels [aria-label='New channel']"), c.querySelector(".chat-title small").textContent.includes("3 members"), c.querySelector(".messages").textContent.includes("in " + n.toLowerCase().replace("#", ""))])); }
    return [...seen].slice(1); // the first is from before the address changed
  }, name);
  for (const name of ["General", "#lunch", "General"]) for (const s of await watch(name)) assert.deepEqual(JSON.parse(s), [true, true, true, true, true], name);
});

inBrowser("the open gang's channels are cards of their own, and the main chats shrink to icons beside them", async (p) => {
  await p.start(); await p.gone(".chat-list .channel");
  await p.open(C); await p.still(); await p.see(".chat-list .channel[aria-current=page]", "General"); await p.see(".chat-list .channel", "Announcements"); await p.gone(".chat-top .channel");
  await p.write("hello all"); await p.see(".chat-list .channel", "You: hello all");
  const look = () => p.run(() => { const box = (e) => e.getBoundingClientRect(), all = [...document.querySelectorAll(".chat-list .channel")], main = [...document.querySelectorAll(".chat-list .chat-item")];
    return { icons: main.every((e) => e.querySelector(".avatar").offsetWidth === 52 && box(e).width === 52 && box(e).height === 52 && box(e).right < box(all[1]).left), dim: main.map((e) => Number(getComputedStyle(e.querySelector(".avatar")).opacity) < 1 === !e.matches(".lifted")), named: main.every((e) => e.querySelector(".chat-row").title), stacked: all.slice(1).every((e, i) => box(e).top < box(all[i]).bottom - 10), sizes: new Set(all.map((e) => e.offsetHeight)).size }; });
  await p.run(() => document.activeElement.blur()); await p.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: 900, y: 400 }); await p.still();
  assert.deepEqual(await look(), { icons: true, dim: [true, true], named: true, stacked: true, sizes: 1 });
  await p.click(".chat-list .chat-row", C); await p.gone(".chat-list.rail"); await p.gone(".channel"); await p.still(); // its icon folds it up: whole cards again, and no tabs instead
  await p.click(".filters button", "DMs"); await p.gone(".channel"); await p.click(".filters button", "All");
  await p.click(".chat-list .chat-row", C); await p.see(".chat-list.rail .channel", "General"); await p.still();
  await p.click(".chat-list .channel", "Announcements"); await p.see(".chat-title", "Announcements"); await p.see(".chat-list .channel[aria-current=page]", "Announcements");
  await p.size(390, 844, true); await p.see(".chat-top .channel", "General"); assert.equal(await p.run(() => document.querySelectorAll(".chat-list .channel").length), 0, "tabs on a phone");
  await p.size(1280, 800); await p.see(".chat-list .channel", "General"); await p.gone(".chat-top .channel");
  await p.open("Bilal Khan"); await p.gone(".chat-list .channel"); // folded up again
});

inBrowser("between a gang and a DM the cards move together, straight to where they go", async (p) => {
  await p.start(C); await p.still();
  const watch = (name) => p.run(async (n) => {
    const all = () => [...document.querySelectorAll(".chat-list .chat-item")].map((e) => { const b = e.getBoundingClientRect(); return [e.querySelector("strong").textContent, b.left, b.top]; }), frames = [];
    $t(".chat-list .chat-row", n).click(); await new Promise((r) => addEventListener("hashchange", r, { once: true }));
    for (const end = performance.now() + 700; performance.now() < end;) { await new Promise(requestAnimationFrame); frames.push(all()); }
    // How far each goes back on its way, and whether they were all still going at the same time.
    return frames[0].map(([who]) => { const y = frames.map((f) => f.find((x) => x[0] === who)[2]), way = Math.sign(y.at(-1) - y[0]); return { who, back: Math.max(0, ...y.slice(1).map((v, i) => -way * (v - y[i]))), went: Math.abs(y.at(-1) - y[0]) }; });
  }, name);
  for (const name of ["Bilal Khan", C, "Bilal Khan"]) { const all = await watch(name); assert.ok(all.every((x) => x.back < 1.5), `${name}: ${JSON.stringify(all)}`); assert.ok(all.some((x) => x.went > 4), "it's a movement, not a jump: " + JSON.stringify(all)); await p.still(); }
  assert.deepEqual(await p.run(() => [document.querySelectorAll(".turning").length, [...document.querySelectorAll(".chat-item")].filter((e) => getComputedStyle(e).clipPath !== "none").length]), [0, 0], "nothing left behind");
});
