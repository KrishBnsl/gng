// The few building blocks every screen uses. Text always goes in as text, never as HTML.
import { ICONS } from "./icons.js";

/** h("button.primary", {onclick, ariaLabel}, "Send") */
export function h(spec, props, ...children) {
  if (props instanceof Node || typeof props !== "object" || Array.isArray(props) || props === null) { children.unshift(props); props = {}; }
  const [tag, ...classes] = spec.split(".");
  const el = document.createElement(tag || "div");
  if (classes.length) el.className = classes.join(" ");
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (k === "style") for (const [name, value] of Object.entries(v)) el.style.setProperty(name, value);
    else if (k.startsWith("data-") || k === "for" || k === "role") el.setAttribute(k, v);
    else if (k === "class") el.classList.add(...v.split(" ").filter(Boolean));
    else el[k] = v;
  }
  el.append(...children.flat(3).filter((x) => x != null && x !== false));
  return el;
}

const SVG = "http://www.w3.org/2000/svg";
export function icon(name, label) {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 -960 960 960");
  svg.setAttribute("class", "icon");
  if (label) { svg.setAttribute("role", "img"); svg.setAttribute("aria-label", label); } else svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", ICONS[name] ?? ICONS.groups);
  svg.append(path);
  return svg;
}
export const iconButton = (name, label, onclick, cls = "") => h("button.icon-button", { type: "button", class: cls, ariaLabel: label, title: label, onclick }, icon(name));

/** The gng mark, from the app icon. */
export function mark() {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "24 20 60 68");
  svg.setAttribute("class", "mark");
  svg.setAttribute("aria-hidden", "true");
  const add = (tag, attrs) => { const e = document.createElementNS(SVG, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); svg.append(e); };
  add("path", { d: "M68,32V68A12,12 0,0 1,45.6 74", fill: "none", stroke: "currentColor", "stroke-width": 10, "stroke-linecap": "round" });
  add("circle", { cx: 54, cy: 48, r: 18, fill: "currentColor" });
  for (const [cx, r] of [[42.5, 3.2], [49.5, 3.8], [56.5, 3.2]]) add("circle", { cx, cy: 48, r, class: "dot" });
  return svg;
}

const hue = (key) => [...String(key)].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 7) % 8;
export function avatar(name, photo, key, cls = "") {
  const el = h("span.avatar", { class: `hue${hue(key)} ${cls}`, ariaHidden: "true" });
  const initials = () => el.replaceChildren((name || "?").split(/\s+/).slice(0, 2).map((w) => [...w][0] ?? "").join("").toUpperCase());
  if (photo && /^(https|blob):/.test(photo)) el.append(h("img", { src: photo, alt: "", loading: "lazy", onerror: initials }));
  else initials();
  return el;
}
export function gangAvatar(gang, cls = "") {
  return gang.photo_url && /^(https|blob):/.test(gang.photo_url)
    ? avatar(gang.name, gang.photo_url, gang.id, cls)
    : h("span.avatar.gang", { class: cls, ariaHidden: "true" }, icon(ICONS[gang.emoji] ? gang.emoji : "groups"));
}

let toastTimer;
export function toast(message) {
  let el = document.getElementById("toast");
  if (!el) document.body.append(el = h("div", { id: "toast", role: "status" }));
  el.textContent = message;
  el.classList.add("shown");
  // Above any open sheet.
  if (el.showPopover) { el.popover = "manual"; try { el.hidePopover(); } catch { /* wasn't open */ } el.showPopover(); }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("shown"), 4500);
}
export const friendly = (e) =>
  !navigator.onLine || /fetch|network/i.test(e?.message ?? "") ? "You're offline. Try again in a moment."
    : /Invalid login/i.test(e?.message) ? "Wrong email or password" : e?.message || "Something went wrong";
/** Runs [action], showing what went wrong if it fails. */
export async function attempt(action) {
  try { return await action(); } catch (e) { console.error(e); toast(friendly(e)); return undefined; }
}

/** A dialog. [build] gets a function that closes it. */
export function sheet(title, build, { onclose, cls = "" } = {}) {
  const dialog = h("dialog.sheet", { class: cls, ariaLabel: title });
  const close = () => dialog.close();
  dialog.append(h("header", h("h2", title), iconButton("close", "Close", close)), h("div.sheet-body", build(close)));
  dialog.addEventListener("close", () => { dialog.remove(); onclose?.(); });
  dialog.addEventListener("click", (e) => { if (e.target === dialog) close(); });
  document.body.append(dialog);
  dialog.showModal();
  return close;
}
export function confirmSheet(title, body, action, onYes) {
  sheet(title, (close) => [
    h("p", body),
    h("div.actions", h("button.text", { type: "button", onclick: close }, "Cancel"),
      h("button.danger", { type: "button", onclick: () => { close(); onYes(); } }, action)),
  ]);
}

/** A menu under (or over) [anchor]. Items: [icon, label, action, danger]. */
export function menu(anchor, items, top) {
  document.querySelector(".menu")?.remove();
  const back = anchor;
  const el = h("div.menu", { role: "menu" }, top, items.filter(Boolean).map(([i, label, action, danger]) =>
    h("button", { type: "button", role: "menuitem", class: danger ? "bad" : "", onclick: () => { close(); back.focus?.({ preventScroll: true }); action(); } }, icon(i), label)));
  function close() { el.remove(); removeEventListener("pointerdown", outside, true); removeEventListener("keydown", key, true); }
  const outside = (e) => { if (!el.contains(e.target)) close(); };
  const key = (e) => {
    const all = [...el.querySelectorAll("button")];
    const at = all.indexOf(document.activeElement);
    if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); e.stopPropagation(); close(); back.focus?.(); }
    if (e.key === "ArrowDown") { e.preventDefault(); all[(at + 1) % all.length].focus(); }
    if (e.key === "ArrowUp") { e.preventDefault(); all[(at - 1 + all.length) % all.length].focus(); }
  };
  document.body.append(el);
  const a = anchor.getBoundingClientRect();
  const { width, height } = el.getBoundingClientRect();
  const y = a.bottom + height + 12 > innerHeight ? Math.max(8, a.top - height - 6) : a.bottom + 6;
  el.style.left = Math.max(8, Math.min(a.right - width, innerWidth - width - 8)) + "px";
  el.style.top = Math.min(y, Math.max(8, innerHeight - height - 8)) + "px";
  addEventListener("pointerdown", outside, true);
  addEventListener("keydown", key, true);
  el.querySelector("button")?.focus();
  return close;
}
/**
 * Makes [parent]'s children [items], each {key, sig, build}, building only what's new or has a new [sig]. What stays
 * isn't touched at all: replacing something while it's being clicked would lose the click.
 */
export function keepChildren(parent, items) {
  const before = parent.kept ?? new Map(), next = parent.kept = new Map();
  for (const { key, sig, build } of items) next.set(key, before.get(key)?.sig === sig ? before.get(key) : { sig, el: build() });
  const els = new Set([...next.values()].map((x) => x.el));
  for (const old of [...parent.childNodes]) if (!els.has(old)) old.remove();
  let at = parent.firstChild;
  for (const el of els) { if (el === at) at = at.nextSibling; else parent.insertBefore(el, at); }
}
export const field = (label, input) => h("label.field", h("span", label), input);
/** A button that's busy while its action runs. */
export function busyButton(spec, label, action) {
  const b = h(spec, { type: "button" }, label);
  b.onclick = async () => { b.disabled = true; try { await attempt(action); } finally { b.disabled = false; } };
  return b;
}

/** Menus open with a right click, which a long press is too, except on iPhones and iPads: there this makes it one. */
export function longPresses(signal) {
  if (!/iPhone|iPad|iPod/.test(navigator.userAgent) && !(/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1)) return;
  let timer, from, held = false;
  const stop = () => clearTimeout(timer), on = (type, fn, more) => document.addEventListener(type, fn, { signal, capture: true, ...more });
  on("pointerdown", (e) => {
    stop();
    held = false;
    if (e.pointerType !== "touch" || !e.isPrimary) return;
    from = [e.clientX, e.clientY];
    timer = setTimeout(() => { held = !e.target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: from[0], clientY: from[1] })); }, 500);
  });
  on("pointermove", (e) => { if (from && Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 10) stop(); });
  for (const type of ["pointerup", "pointercancel"]) on(type, stop);
  // A browser that does send it on its own.
  on("contextmenu", (e) => { if (e.isTrusted) stop(); });
  // Letting go would otherwise also open the link that was held.
  on("click", (e) => { if (held) { held = false; e.preventDefault(); e.stopPropagation(); } });
}
