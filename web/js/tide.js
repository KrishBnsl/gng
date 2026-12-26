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
    return { line, el: h("button.tile-button", { type: "button", ariaLabel: label, onclick: () => { chat.toggleHub(false); app.togglePanel(id, true); } }, icon(i), h("span", h("strong", short), line)) };
  };
  const all = { plans: tile("plans", "event", "Plans and exams", "Lunch, midsems, money", "Plans"), squad: tile("squad", "groups", "Squad", dm ? "Where you both are" : "Who's where"),
    map: tile("map", "map", "Map", "Campus map"), notes: tile("notes", "menu_book", "Notes", "Shared notes"), classes: tile("classes", "school", "Classes", "When everyone's free"), info: tile("info", "info", "Chat info", dm ? "Mute, verify" : "Members, mute", "Info") };
  // What's going on, once it's known. Without it the tiles still say what they're for.
  be.plans(chat.gangId).then(([p]) => { if (p) all.plans.line.textContent = `${p.title}, ${f.time(new Date(p.starts_at))}`; }).catch(() => {});
  be.notes?.(chat.gangId).then((n) => { if (n.length) all.notes.line.textContent = n.length === 1 ? "1 shared note" : `${n.length} shared notes`; }).catch(() => {});
  return Object.values(all).map((t) => t.el);
}

/** Today: everything of yours in one place, over the bar at the bottom of the list. */
export function todayDrawer(app, anchor) {
  document.querySelector(".drawer")?.remove();
  const close = () => { el.remove(); anchor.ariaExpanded = "false"; removeEventListener("pointerdown", outside, true); removeEventListener("keydown", key, true); };
  const outside = (e) => { if (!el.contains(e.target) && !anchor.contains(e.target) && !e.target.closest?.(".menu")) close(); };
  const key = (e) => { if (e.key === "Escape" && !document.querySelector(".menu, dialog[open]")) { e.stopPropagation(); close(); anchor.focus(); } };
  const tile = (i, label, small, run) => h("button.tile-button", { type: "button", onclick: run }, icon(i), h("span", h("strong", label), h("small", small)));
  const inGang = (panel) => (e) => app.pickGang(e.currentTarget, (v) => { close(); app.openWith(v.id, () => app.togglePanel(panel, true)); });
  const mine = app.today?.slots ?? [], left = mine.length ? f.classStatus(mine, f.campusNow()) : {}, now = left.here ?? left.next;
  const el = h("section.drawer", { ariaLabel: "Today" }, h("h2", now ? now.subject : mine.length ? "No more classes today" : "Today"), h("p", now ? [f.whenLabel(now, f.campusNow().time), now.room].filter(Boolean).join(", ") : mine.length ? "The rest of the day is yours." : "Add your classes and they show up here."),
    h("div.tile-grid",
      tile("check_circle", "Attendance", "All subjects", () => { close(); attempt(async () => (await import("./everyday.js")).attendanceSheet(app, mine)); }),
      tile("school", "Classes", "Yours and theirs", inGang("classes")), tile("receipt_long", "Expenses", "Who owes whom", inGang("plans")),
      tile("map", "Map", "Who's where", inGang("map")), tile("event", "Plans", "Lunch, outings, exams", inGang("plans")), tile("bolt", "I'm bored", "Tell the gang", inGang("plans"))));
  anchor.closest(".dock").before(el);
  anchor.ariaExpanded = "true";
  addEventListener("pointerdown", outside, true); addEventListener("keydown", key, true);
  return close;
}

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
