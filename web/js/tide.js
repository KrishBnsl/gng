// Tide, the look of the chats: every chat has a colour, its card in the list is the top of the chat itself, and what
// the gang shares sits behind the + on that card.
import * as f from "./format.js";
import { attempt, avatar, h, icon, menu, sheet, toast } from "./ui.js";

const COLOURS = 8;
const hash = (id) => [...String(id)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % COLOURS;
/** A colour (a class in tide.css) for each of [convs]: its own by its id, or the next free one, so neighbours differ. */
export function colours(convs) {
  const taken = new Set(), out = new Map();
  for (const v of convs.filter((x) => x.kind === "gang").sort((a, b) => (a.id < b.id ? -1 : 1))) {
    let n = hash(v.id);
    if (taken.size < COLOURS) while (taken.has(n)) n = (n + 1) % COLOURS;
    taken.add(n);
    out.set(v.id, "tide" + n);
  }
  for (const v of convs) if (v.kind === "dm") out.set(v.id, "tide" + hash(v.other_user_id ?? v.id));
  return out;
}

const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
export const narrow = () => matchMedia("(max-width: 760px)").matches;

/** On a phone the chat grows out of its card. */
export function growFrom(card, main) {
  if (!card || still()) return;
  const { top, bottom, left, right } = card;
  main.animate([{ clipPath: `inset(${Math.max(0, top)}px ${Math.max(0, innerWidth - right)}px ${Math.max(0, innerHeight - bottom)}px ${left}px round 32px)` }, { clipPath: "inset(0 round 0)" }], { duration: 260, easing: "cubic-bezier(0.16, 1, 0.3, 1)" });
}

/**
 * Fingers, on a phone: the coloured top drags down to put the chat back, and the messages go sideways to the next
 * channel. Both follow the finger, and both have a button too.
 */
export function gestures(chat, top, scroller) {
  const track = (el, axis, move, end) => {
    let from = null, on = false;
    const done = (e, dropped) => { if (from && on) end(dropped ? 0 : axis === "y" ? e.clientY - from[1] : e.clientX - from[0]); from = null; on = false; };
    el.addEventListener("pointerdown", (e) => { if (e.pointerType === "touch" && e.isPrimary && !e.target.closest(axis === "y" ? ".channels" : ".wave, input, video")) from = [e.clientX, e.clientY]; });
    el.addEventListener("pointermove", (e) => {
      if (!from) return;
      const x = e.clientX - from[0], y = e.clientY - from[1];
      if (!on) {
        if (Math.hypot(x, y) < 12) return;
        if ((Math.abs(x) > Math.abs(y) ? "x" : "y") !== axis || !narrow()) { from = null; return; }
        on = true;
        el.setPointerCapture(e.pointerId);
      }
      move(axis === "y" ? y : x);
    });
    el.addEventListener("pointerup", (e) => done(e)); el.addEventListener("pointercancel", (e) => done(e, true));
  };
  const { app } = chat, main = app.main, app_ = main.parentElement;
  track(top, "y", (y) => { app_.classList.add("dragging"); main.style.transform = `translateY(${Math.max(0, y)}px)`; }, (y) => {
    const back = () => { main.style.transform = ""; app_.classList.remove("dragging"); };
    if (y > 110) { back(); app.closeChat(); } else if (still()) back();
    else main.animate([{ transform: main.style.transform }, { transform: "none" }], { duration: 220, easing: "ease-out" }).finished.then(back, back);
  });
  const next = (x) => { const all = app.siblings(chat.conv); return all[all.findIndex((v) => v.id === chat.id) + (x < 0 ? 1 : -1)]; };
  track(scroller, "x", (x) => { chat.list.style.transform = `translateX(${next(x) ? x : x * 0.15}px)`; }, (x) => {
    chat.list.style.transform = "";
    const to = Math.abs(x) > 70 && next(x);
    if (to) app.open(to.id);
  });
}

/** What the gang (or the two of you) shares, behind the +. */
export function hubTiles(chat) {
  const { app, be } = chat, dm = chat.conv.kind === "dm";
  const tile = (id, i, label, small, short = label) => {
    const line = h("small", small);
    return { line, el: h("button.tile-button", { type: "button", ariaLabel: label, onclick: () => { if (id === "info") return chat.toggleAbout(true); chat.toggleHub(false); app.togglePanel(id, true); } }, icon(i), h("span", h("strong", short), line)) };
  };
  const all = { plans: tile("plans", "event", "Plans and exams", "Lunch, midsems, money", "Plans"), squad: tile("squad", "groups", "Squad", dm ? "Where you both are" : "Who's where"),
    map: tile("map", "map", "Map", "Campus map"), notes: tile("notes", "menu_book", "Notes", "Shared notes"), classes: tile("classes", "school", "Classes", "When everyone's free"), info: tile("info", "info", "Chat info", dm ? "Mute, verify" : "Members, mute", "Info") };
  // What's going on, once it's known. Without it the tiles still say what they're for.
  be.plans(chat.gangId).then(([p]) => { if (p) all.plans.line.textContent = `${p.title}, ${f.time(new Date(p.starts_at))}`; }).catch(() => {});
  be.notes?.(chat.gangId).then((n) => { if (n.length) all.notes.line.textContent = n.length === 1 ? "1 shared note" : `${n.length} shared notes`; }).catch(() => {});
  return Object.values(all).map((t) => t.el);
}

/** Something that rises out of the bar at the bottom of the list. [fill] gets close(). */
function drawer(anchor, label, fill) {
  document.querySelector(".drawer")?.remove();
  const close = () => { el.remove(); anchor.ariaExpanded = "false"; removeEventListener("pointerdown", outside, true); removeEventListener("keydown", key, true); };
  const outside = (e) => { if (!el.contains(e.target) && !anchor.contains(e.target) && !e.target.closest?.(".menu")) close(); };
  const key = (e) => { if (e.key === "Escape" && !document.querySelector(".menu, dialog[open]")) { e.stopPropagation(); close(); anchor.focus(); } };
  const el = h("section.drawer", { ariaLabel: label }, fill(close));
  anchor.closest(".dock").before(el);
  anchor.ariaExpanded = "true";
  addEventListener("pointerdown", outside, true); addEventListener("keydown", key, true);
  return close;
}

/** Today: everything of yours in one place. */
export function todayDrawer(app, anchor) { return drawer(anchor, "Today", (close) => {
  const tile = (i, label, small, run) => h("button.tile-button", { type: "button", onclick: run }, icon(i), h("span", h("strong", label), h("small", small)));
  const inGang = (panel) => (e) => app.pickGang(e.currentTarget, (v) => { close(); app.openWith(v.id, () => app.togglePanel(panel, true)); });
  const mine = app.today?.slots ?? [], left = mine.length ? f.classStatus(mine, f.campusNow()) : {}, now = left.here ?? left.next;
  return [h("h2", now ? now.subject : mine.length ? "No more classes today" : "Today"), h("p", now ? [f.whenLabel(now, f.campusNow().time), now.room].filter(Boolean).join(", ") : mine.length ? "The rest of the day is yours." : "Add your classes and they show up here."),
    h("div.tile-grid",
      tile("check_circle", "Attendance", "All subjects", () => { close(); attempt(async () => (await import("./everyday.js")).attendanceSheet(app, mine)); }),
      tile("school", "Classes", "Yours and theirs", inGang("classes")), tile("receipt_long", "Expenses", "Who owes whom", inGang("plans")),
      tile("map", "Map", "Who's where", inGang("map")), tile("event", "Plans", "Lunch, outings, exams", inGang("plans")))];
}); }

/** Who isn't in class right now, and a way to tell them you aren't either. */
export function freeDrawer(app, anchor) { return drawer(anchor, "Who's free", (close) => {
  const free = app.freeFriends();
  return [h("h2", free.length === 1 ? "1 friend is free" : free.length ? `${free.length} friends are free` : "Nobody's free now"), h("p", "Going by the classes they've added."),
    h("div.free-list", free.map((p) => h("button.person", { type: "button", title: "Message", onclick: () => { close(); app.message(p); } }, avatar(p.display_name, p.avatar_url, p.id), h("span", h("strong", p.display_name), h("small", p.until))))),
    h("button.bored", { type: "button", onclick: (e) => app.pickGang(e.currentTarget, (v) => { close(); attempt(async () => (await import("./everyday.js")).tellBored(app, v.id)); }) }, icon("sentiment_satisfied"), "I'm bored")];
}); }

/** The camera from the list: first who it's for, so a photo can't end up in the wrong chat. */
export async function cameraFor(app) {
  const chats = await app.writable();
  if (!chats.length) return toast("Start a chat first, then you can send photos to it.");
  sheet("Who's the photo for?", (close) => h("div.results", chats.map((v) => h("button.chat-row", { type: "button", onclick: () => {
    close();
    app.openWith(v.id, (chat) => chat.takePhoto());
  } }, app.convAvatar(v), h("span.chat-text", h("strong", app.fullName(v)))))));
}

export const faces = (people) => h("span.faces", { ariaHidden: "true" }, people.slice(0, 3).map((p) => avatar(p.display_name, p.avatar_url, p.id, "small")));

/** The edge of the chat list: drag it, or use the arrow keys. A double click puts it back. [save] gets the width, or null. */
export function edge(list, save) {
  const LEAST = 300, page = document.documentElement, most = () => Math.max(LEAST, innerWidth - 400), width = () => Math.round(list.getBoundingClientRect().width);
  const el = h("div.edge", { role: "separator", tabIndex: 0, title: "Drag to resize, double-click to reset", ariaLabel: "Width of the chat list", ariaOrientation: "vertical", ariaValueMin: String(LEAST) });
  const say = () => { el.ariaValueMax = String(most()); el.ariaValueNow = String(width()); };
  const set = (px) => { const w = Math.round(Math.min(most(), Math.max(LEAST, px))); page.style.setProperty("--side", w + "px"); say(); return w; };
  let grabbed = null;
  el.onpointerdown = (e) => { if (e.button) return; e.preventDefault(); el.focus({ focusVisible: false }); el.setPointerCapture(e.pointerId); grabbed = { by: e.clientX - width(), moved: null }; page.classList.add("resizing"); };
  el.onpointermove = (e) => { if (grabbed) grabbed.moved = set(e.clientX - grabbed.by); };
  el.onpointerup = el.onpointercancel = () => { if (grabbed?.moved) save(grabbed.moved); grabbed = null; page.classList.remove("resizing"); };
  el.ondblclick = () => { page.style.removeProperty("--side"); save(null); say(); };
  el.onkeydown = (e) => {
    const to = { ArrowLeft: width() - 24, ArrowRight: width() + 24, Home: LEAST, End: most() }[e.key];
    if (to == null) return;
    e.preventDefault();
    save(set(to));
  };
  el.onfocus = say;
  return el;
}

/**
 * Tabs that can be put in another order: drag one (a finger holds it for a moment first, as sliding scrolls them), or
 * press Shift and an arrow key. In the chat list they're cards, one under the other, and it all goes up and down.
 * [save] gets the ids in their new order, then [draw] draws them.
 */
export function arrange(strip, save, draw) {
  const tabs = () => [...strip.querySelectorAll(".channel")], id = (el) => el.hash.slice(3);
  let held = null, timer, dropped = false, down = false;
  const move = (px) => down ? `0 ${px}px` : `${px}px`, start = (el) => { const b = el.getBoundingClientRect(); return down ? b.top : b.left; };
  /** What scrolls, and how far it is. */
  const scroller = () => down ? strip.parentElement : strip, side = () => down ? "scrollTop" : "scrollLeft";
  const lift = () => {
    const all = tabs(), from = all.indexOf(held.el);
    if (from < 0) { held = null; return; } // redrawn since
    const gap = parseFloat(getComputedStyle(strip).columnGap) || 0, step = !down ? held.el.offsetWidth + gap : all.length > 1 ? all[1].offsetTop - all[0].offsetTop : held.el.offsetHeight;
    Object.assign(held, { all, from, to: from, step, at: all.map((e) => down ? [e.offsetTop, step] : [e.offsetLeft, e.offsetWidth]), scroll: scroller()[side()] });
    strip.moving = true;
    strip.classList.add("moving"); held.el.classList.add("held");
    try { held.el.setPointerCapture(held.pointer); } catch { /* let go already */ }
    requestAnimationFrame(slide);
  };
  const place = () => {
    const { all, from, at } = held, last = at.at(-1), [left, wide] = at[from];
    const by = Math.max(at[0][0] - left, Math.min(last[0] + last[1] - left - wide, held.now - held.start + scroller()[side()] - held.scroll));
    // It takes a neighbour's place once its edge is past that one's middle.
    held.to = from;
    at.forEach(([l, w], i) => { if (i > from && left + wide + by > l + w / 2) held.to = Math.max(held.to, i); if (i < from && left + by < l + w / 2) held.to = Math.min(held.to, i); });
    all.forEach((e, i) => { e.style.translate = i === from ? move(by) : i > from && i <= held.to ? move(-held.step) : i < from && i >= held.to ? move(held.step) : ""; });
  };
  /** Held at an end, the tabs scroll on. */
  const slide = () => {
    if (!held?.all) return;
    if (!strip.isConnected) return drop(false);
    const el = scroller(), box = el.getBoundingClientRect(), was = el[side()], [first, last] = down ? [box.top, box.bottom - 80] : [box.left, box.right]; // the bar lies over the end of the list
    if (held.now < first + 32) el[side()] -= 6; else if (held.now > last - 32) el[side()] += 6;
    if (el[side()] !== was) place();
    requestAnimationFrame(slide);
  };
  const drop = (keep) => {
    clearTimeout(timer);
    const was = held; held = null;
    if (!was?.all) return;
    const x = start(was.el);
    for (const e of was.all) e.style.translate = "";
    strip.moving = false;
    strip.classList.remove("moving"); was.el.classList.remove("held");
    dropped = true; setTimeout(() => { dropped = false; }); // the click that follows doesn't open it
    if (keep && was.to !== was.from) { const ids = was.all.map(id); ids.splice(was.to, 0, ...ids.splice(was.from, 1)); save(ids); }
    draw();
    const by = x - start(was.el);
    if (by && was.el.isConnected && !still()) was.el.animate([{ translate: move(by) }, {}], { duration: 180, easing: "ease-out" });
  };
  strip.addEventListener("pointerdown", (e) => {
    const el = e.target.closest(".channel");
    if (!el || e.button || !e.isPrimary) return;
    drop(false);
    down = strip.parentElement.matches(".chat-list");
    held = { el, pointer: e.pointerId, start: down ? e.clientY : e.clientX, now: down ? e.clientY : e.clientX, x: e.clientX, y: e.clientY, touch: e.pointerType === "touch" };
    if (held.touch) timer = setTimeout(lift, 350);
  });
  strip.addEventListener("pointermove", (e) => {
    if (!held || e.pointerId !== held.pointer) return;
    if (!held.all) {
      if (Math.hypot(e.clientX - held.x, e.clientY - held.y) < 6) return;
      if (held.touch || !(e.buttons & 1)) { clearTimeout(timer); held = null; return; }
      lift();
      if (!held) return;
    }
    held.now = down ? e.clientY : e.clientX;
    place();
  });
  strip.addEventListener("pointerup", () => drop(true)); strip.addEventListener("pointercancel", () => drop(false));
  strip.addEventListener("touchmove", (e) => { if (held?.all) e.preventDefault(); }, { passive: false });
  strip.addEventListener("contextmenu", (e) => { if (held?.touch) e.preventDefault(); });
  strip.addEventListener("click", (e) => { if (dropped) { e.preventDefault(); e.stopPropagation(); } }, true);
  strip.addEventListener("keydown", (e) => {
    const by = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key], all = tabs(), from = all.indexOf(e.target), to = from + by;
    if (!by || !e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || from < 0) return;
    e.preventDefault();
    if (strip.moving || to < 0 || to >= all.length) return;
    const ids = all.map(id); [ids[from], ids[to]] = [ids[to], ids[from]];
    save(ids); draw();
    tabs()[to].focus();
  });
}

/**
 * The chat list going from cards to icons, or back: each card grows out of its icon or returns to it, all together. Made
 * before the list is redrawn, played after; a card that's redrawn on the way (it was read, say) carries on from there.
 */
export class Turn {
  constructor(list, rail, before) {
    Object.assign(this, { list, rail, at: performance.now(), was: new Map(), moving: new Map() });
    if (still() || narrow() || !list.kept) return;
    for (const [key, { el }] of list.kept) if (el.matches(".chat-item")) {
      const box = el.getBoundingClientRect(), face = el.querySelector(".avatar").getBoundingClientRect();
      this.was.set(key, { x: box.left, y: box.top, face: face.width && { x: face.left - box.left, y: face.top - box.top, size: face.width } });
    }
    before?.stop();
    list.classList.add("turning");
    this.timer = setTimeout(() => this.stop(), Turn.MS);
  }
  static MS = 300;
  get on() { return this.was.size > 0 && performance.now() - this.at < Turn.MS; }
  stop() { clearTimeout(this.timer); for (const all of this.moving.values()) for (const a of all) a.cancel(); this.moving.clear(); this.was.clear(); this.list.classList.remove("turning"); }
  play() {
    if (!this.on) return;
    const run = (el, frames, origin) => { if (origin) el.style.transformOrigin = origin; const a = el.animate(frames, { duration: Turn.MS, easing: "cubic-bezier(0.3, 0, 0.1, 1)", fill: "both" }); a.currentTime = performance.now() - this.at; return a; };
    const fresh = [...this.list.kept].filter(([key, { el }]) => this.was.has(key) && !this.moving.has(el)).map(([key, { el }]) => {
      const face = el.querySelector(".avatar"), box = el.getBoundingClientRect(), f = face.getBoundingClientRect();
      return { el, face, box, was: this.was.get(key), now: f.width && { x: f.left - box.left, y: f.top - box.top, size: f.width } };
    });
    for (const { el, face, box, was, now } of fresh) {
      const all = [], from = `translate(${was.x - box.left}px, ${was.y - box.top}px)`;
      if (this.rail) all.push(run(el, [{ transform: from }, { transform: "none" }]));
      else {
        all.push(run(el, [{ transform: from, clipPath: `inset(0 ${box.width - 52}px ${box.height - 52}px 0 round 18px)` }, { transform: "none", clipPath: "inset(-24px -8px -8px round 32px)" }]));
        all.push(run(el.querySelector(".chat-text"), [{ opacity: 0 }, { opacity: 1 }]));
      }
      if (was.face && now) all.push(run(face, [{ transform: `translate(${was.face.x - now.x}px, ${was.face.y - now.y}px) scale(${was.face.size / now.size})` }, { transform: "none" }], "0 0"));
      this.moving.set(el, all);
    }
  }
}
