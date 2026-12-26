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
 * The coloured top pulls down, with a finger or the mouse: first it only stretches, and further on it shows the profile
 * (see aboutChat). On a phone, pulling again from there puts the chat back. And the messages go sideways to the next
 * channel. All of it follows the finger, and has a button too.
 */
export function gestures(chat, top, scroller) {
  const { app } = chat, main = app.main, app_ = main.parentElement, about = chat.about;
  const track = (el, axis, may, move, end) => {
    let from = null, on = false, dragged = false;
    const done = (e, dropped) => { if (from && on) { end(dropped ? 0 : axis === "y" ? e.clientY - from[1] : e.clientX - from[0], dropped); dragged = true; setTimeout(() => { dragged = false; }); } from = null; on = false; };
    el.addEventListener("pointerdown", (e) => { from = e.isPrimary && !e.button && may(e) ? [e.clientX, e.clientY] : null; on = false; });
    el.addEventListener("pointermove", (e) => {
      if (!from) return;
      const x = e.clientX - from[0], y = e.clientY - from[1];
      if (!on) {
        if (!e.buttons) { from = null; return; }
        if (Math.hypot(x, y) < 12) return;
        if ((Math.abs(x) > Math.abs(y) ? "x" : "y") !== axis) { from = null; return; }
        on = true;
        el.setPointerCapture(e.pointerId);
      }
      move(axis === "y" ? y : x);
    });
    el.addEventListener("pointerup", (e) => done(e)); el.addEventListener("pointercancel", (e) => done(e, true));
    el.addEventListener("click", (e) => { if (dragged) { e.preventDefault(); e.stopPropagation(); } }, true); // letting go isn't pressing what's under it
  };

  const inner = about.firstChild;
  let pull = null; // {was, start, full, away}
  const height = (y) => { const px = Math.max(0, pull.start + y); return px > pull.full ? pull.full + (px - pull.full) * 0.2 : px; };
  track(top, "y", (e) => !e.target.closest(".channels") && !(inner.contains(e.target) && inner.scrollHeight > inner.clientHeight), (y) => {
    if (!pull) {
      const was = about.classList.contains("shown");
      if (!was) chat.fillAbout();
      pull = { was, start: about.offsetHeight, full: inner.offsetHeight, away: was && narrow() && y > 0 };
      if (!pull.away) about.classList.add("pulling");
    }
    if (pull.away) { app_.classList.add("dragging"); main.style.transform = `translateY(${Math.max(0, y)}px)`; return; }
    const px = height(y);
    about.style.height = px + "px";
    inner.style.opacity = Math.min(1, Math.max(0, (px - 40) / 70));
  }, (y, dropped) => {
    const { was, full, away } = pull, px = height(y);
    pull = null;
    if (!away) { about.classList.remove("pulling"); inner.style.opacity = ""; return chat.toggleAbout(dropped ? was : was ? px > full - 40 : px > Math.min(90, full / 2)); }
    const back = () => { main.style.transform = ""; app_.classList.remove("dragging"); };
    if (y > 110) { back(); app.closeChat(); } else if (still()) back();
    else main.animate([{ transform: main.style.transform }, { transform: "none" }], { duration: 220, easing: "ease-out" }).finished.then(back, back);
  });
  const next = (x) => { const all = app.siblings(chat.conv); return all[all.findIndex((v) => v.id === chat.id) + (x < 0 ? 1 : -1)]; };
  track(scroller, "x", (e) => e.pointerType === "touch" && narrow() && !e.target.closest(".wave, input, video"), (x) => { chat.list.style.transform = `translateX(${next(x) ? x : x * 0.15}px)`; }, (x) => {
    chat.list.style.transform = "";
    const to = Math.abs(x) > 70 && next(x);
    if (to) app.open(to.id);
  });
}

/** Who you're talking to, under the top of the chat: a friend's profile, or the gang and its people. */
export function aboutChat(chat) {
  const { app, be } = chat, v = chat.conv, gang = app.gangOf(v), button = (i, label, run) => h("button.about-button", { type: "button", onclick: run }, icon(i), label);
  const info = button("info", "Chat info", () => app.togglePanel("info", true));
  if (v.kind === "dm") {
    const p = { ...app.person(v.other_user_id), ...chat.member(v.other_user_id)?.profiles, id: v.other_user_id };
    const facts = [p.college, p.branch, p.year && `Year ${p.year}`].filter(Boolean).join(" · ");
    return [app.convAvatar(v), h("div.about-text", h("strong", app.convName(v)), p.username && h("span", "@" + p.username), facts && h("span", facts), p.status_text && h("span", `“${p.status_text}”`),
      p.birthday && h("span", "Birthday " + f.dateLabel(p.birthday, { day: "numeric", month: "long" }))),
    h("div.about-buttons", p.display_name && button("badge", "Full profile", () => app.openPerson(p.id, p)), info)];
  }
  return [app.convAvatar(gang), h("div.about-text", h("strong", gang.name), h("span", chat.members.length === 1 ? "Just you so far" : `${chat.members.length} members`)),
    h("div.about-people", chat.members.map((m) => h("button", { type: "button", ariaLabel: `About ${chat.name(m.user_id)}`, onclick: () => app.openPerson(m.user_id, m.profiles) },
      avatar(m.profiles.display_name, m.profiles.avatar_url, m.user_id), h("small", m.user_id === be.me ? "You" : m.profiles.display_name.split(" ")[0])))),
    h("div.about-buttons", button("person_add", "Invite", () => app.inviteSheet(gang)), info)];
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

/**
 * Tabs that can be put in another order: drag one (a finger holds it for a moment first, as sliding scrolls them), or
 * press Shift and an arrow key. [save] gets the ids in their new order, then [draw] draws them.
 */
export function arrange(strip, save, draw) {
  const tabs = () => [...strip.querySelectorAll(".channel")], id = (el) => el.hash.slice(3);
  let held = null, timer, dropped = false;
  const lift = () => {
    const all = tabs(), from = all.indexOf(held.el);
    if (from < 0) { held = null; return; } // redrawn since
    const gap = parseFloat(getComputedStyle(strip).columnGap) || 0;
    Object.assign(held, { all, from, to: from, step: held.el.offsetWidth + gap, at: all.map((e) => [e.offsetLeft, e.offsetWidth]), scroll: strip.scrollLeft });
    strip.moving = true;
    strip.classList.add("moving"); held.el.classList.add("held");
    try { held.el.setPointerCapture(held.pointer); } catch { /* let go already */ }
    requestAnimationFrame(slide);
  };
  const place = () => {
    const { all, from, at } = held, last = at.at(-1), [left, wide] = at[from];
    const by = Math.max(at[0][0] - left, Math.min(last[0] + last[1] - left - wide, held.x - held.start + strip.scrollLeft - held.scroll));
    // It takes a neighbour's place once its edge is past that one's middle.
    held.to = from;
    at.forEach(([l, w], i) => { if (i > from && left + wide + by > l + w / 2) held.to = Math.max(held.to, i); if (i < from && left + by < l + w / 2) held.to = Math.min(held.to, i); });
    all.forEach((e, i) => { e.style.translate = i === from ? `${by}px` : i > from && i <= held.to ? `${-held.step}px` : i < from && i >= held.to ? `${held.step}px` : ""; });
  };
  /** Held at an end, the tabs scroll on. */
  const slide = () => {
    if (!held?.all) return;
    if (!strip.isConnected) return drop(false);
    const box = strip.getBoundingClientRect(), was = strip.scrollLeft;
    if (held.x < box.left + 32) strip.scrollLeft -= 6; else if (held.x > box.right - 32) strip.scrollLeft += 6;
    if (strip.scrollLeft !== was) place();
    requestAnimationFrame(slide);
  };
  const drop = (keep) => {
    clearTimeout(timer);
    const was = held; held = null;
    if (!was?.all) return;
    const x = was.el.getBoundingClientRect().left;
    for (const e of was.all) e.style.translate = "";
    strip.moving = false;
    strip.classList.remove("moving"); was.el.classList.remove("held");
    dropped = true; setTimeout(() => { dropped = false; }); // the click that follows doesn't open it
    if (keep && was.to !== was.from) { const ids = was.all.map(id); ids.splice(was.to, 0, ...ids.splice(was.from, 1)); save(ids); }
    draw();
    const by = x - was.el.getBoundingClientRect().left;
    if (by && was.el.isConnected && !still()) was.el.animate([{ translate: `${by}px` }, { translate: "0px" }], { duration: 180, easing: "ease-out" });
  };
  strip.addEventListener("pointerdown", (e) => {
    const el = e.target.closest(".channel");
    if (!el || e.button || !e.isPrimary) return;
    drop(false);
    held = { el, pointer: e.pointerId, start: e.clientX, x: e.clientX, y: e.clientY, touch: e.pointerType === "touch" };
    if (held.touch) timer = setTimeout(lift, 350);
  });
  strip.addEventListener("pointermove", (e) => {
    if (!held || e.pointerId !== held.pointer) return;
    if (!held.all) {
      if (Math.hypot(e.clientX - held.start, e.clientY - held.y) < 6) return;
      if (held.touch || !(e.buttons & 1)) { clearTimeout(timer); held = null; return; }
      lift();
      if (!held) return;
    }
    held.x = e.clientX;
    place();
  });
  strip.addEventListener("pointerup", () => drop(true)); strip.addEventListener("pointercancel", () => drop(false));
  strip.addEventListener("touchmove", (e) => { if (held?.all) e.preventDefault(); }, { passive: false });
  strip.addEventListener("contextmenu", (e) => { if (held?.touch) e.preventDefault(); });
  strip.addEventListener("click", (e) => { if (dropped) { e.preventDefault(); e.stopPropagation(); } }, true);
  strip.addEventListener("keydown", (e) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key], all = tabs(), from = all.indexOf(e.target), to = from + by;
    if (!by || !e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || from < 0) return;
    e.preventDefault();
    if (strip.moving || to < 0 || to >= all.length) return;
    const ids = all.map(id); [ids[from], ids[to]] = [ids[to], ids[from]];
    save(ids); draw();
    tabs()[to].focus();
  });
}
