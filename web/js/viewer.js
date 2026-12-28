// A picture as big as the window, to zoom into.
import { busyButton, h, iconButton, sheet } from "./ui.js";

/** Scroll, pinch or double-click to zoom, drag to look around. [turn] goes to the next photo (1) or the one before (-1). */
function zoomable(img, turn) {
  let scale = 1, x = 0, y = 0;
  const fingers = new Map(), box = h("div.zoom", { tabIndex: 0, role: "group", ariaLabel: turn ? "Photo. Arrow keys go to the others, plus and minus zoom." : "Photo. Plus and minus zoom, arrow keys move." }, img);
  img.draggable = false;
  const draw = () => {
    const farX = Math.max(0, (img.offsetWidth * scale - box.clientWidth) / 2), farY = Math.max(0, (img.offsetHeight * scale - box.clientHeight) / 2);
    x = Math.max(-farX, Math.min(farX, x)); y = Math.max(-farY, Math.min(farY, y));
    img.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    box.classList.toggle("zoomed", scale > 1);
  };
  /** Keeps what's under [at] there. */
  const zoom = (by, at) => {
    const b = box.getBoundingClientRect(), cx = at ? at.clientX - b.x - b.width / 2 : 0, cy = at ? at.clientY - b.y - b.height / 2 : 0;
    const next = Math.max(1, Math.min(6, scale * by));
    x = cx - ((cx - x) * next) / scale; y = cy - ((cy - y) * next) / scale; scale = next;
    draw();
  };
  box.addEventListener("wheel", (e) => { e.preventDefault(); zoom(Math.exp(-e.deltaY / (e.ctrlKey ? 100 : 400)), e); }, { passive: false });
  box.ondblclick = (e) => zoom(scale > 1 ? 0.01 : 2.5, e);
  let swipe = null; // where a finger went down, while it may still be a swipe
  box.onpointerdown = (e) => { box.setPointerCapture(e.pointerId); fingers.set(e.pointerId, [e.clientX, e.clientY]); swipe = turn && scale === 1 && fingers.size === 1 ? [e.clientX, e.clientY] : null; };
  box.onpointerup = box.onpointercancel = (e) => {
    fingers.delete(e.pointerId);
    if (!swipe) return;
    const dx = e.clientX - swipe[0], dy = e.clientY - swipe[1];
    swipe = null;
    img.style.translate = "";
    if (e.type === "pointerup" && Math.abs(dx) > 60 && Math.abs(dx) > 1.5 * Math.abs(dy)) turn(dx < 0 ? 1 : -1);
  };
  box.onpointermove = (e) => {
    const from = fingers.get(e.pointerId), to = [e.clientX, e.clientY];
    if (!from) return;
    const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1], share = other ? 2 : 1;
    fingers.set(e.pointerId, to);
    if (other || scale > 1) swipe = null;
    if (swipe) { img.style.translate = `${to[0] - swipe[0]}px`; return; }
    img.style.translate = "";
    x += (to[0] - from[0]) / share; y += (to[1] - from[1]) / share;
    if (other) {
      const apart = (p) => Math.max(1, Math.hypot(p[0] - other[0], p[1] - other[1]));
      zoom(apart(to) / apart(from), { clientX: (to[0] + other[0]) / 2, clientY: (to[1] + other[1]) / 2 });
    } else draw();
  };
  box.onkeydown = (e) => {
    if (turn && scale === 1 && /^Arrow(Left|Right)$/.test(e.key)) { e.preventDefault(); return turn(e.key === "ArrowRight" ? 1 : -1); }
    const step = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[e.key];
    if (step) { e.preventDefault(); x += step[0]; y += step[1]; draw(); }
    if (e.key === "+" || e.key === "=") zoom(1.5);
    if (e.key === "-") zoom(1 / 1.5);
  };
  return { box, zoom };
}

/** [img] is the picture, still loading or not. [save] downloads it. */
export function viewPhoto(title, img, save) { return viewPhotos(title, [{ img: () => img, save }], 0); }

/**
 * Several, starting at number [at]: swipe, the arrow keys or the buttons go to the others. Each is {img: () => element, save}.
 * Close to the first one, [older] is asked for those before it: a promise of some more, or of none if that's all.
 */
export function viewPhotos(title, photos, at, older) {
  const many = photos.length > 1 || !!older, stage = h("div.stage"), count = h("span.count", { ariaLive: "polite" });
  let zoom;
  const turn = many && ((by) => { if (photos[at + by]) { at += by; draw(); more(); } });
  const where = () => { back.disabled = at === 0; on.disabled = at === photos.length - 1; count.textContent = photos.length > 1 ? `${at + 1} of ${photos.length}` : ""; };
  let asking = false;
  const more = async () => {
    if (!older || asking || at > 1) return;
    asking = true;
    const found = await older().catch((e) => { console.warn("photos:", e.message); return []; });
    asking = false;
    if (!stage.isConnected) return;
    if (!found.length) older = null; else { photos = [...found, ...photos]; at += found.length; }
    where();
    more();
  };
  const back = many && iconButton("chevron_right", "Previous photo", () => turn(-1), "turn before"), on = many && iconButton("chevron_right", "Next photo", () => turn(1), "turn");
  const draw = () => {
    const shown = zoomable(photos[at].img(), turn), focused = stage.contains(document.activeElement);
    zoom = shown.zoom;
    stage.replaceChildren(...[shown.box, back, on].filter(Boolean));
    if (!many) return;
    where();
    if (focused) shown.box.focus();
  };
  draw();
  const el = sheet(title, () => [stage, h("div.actions.zoom-bar", iconButton("add", "Zoom in", () => zoom(1.5)), h("button.icon-button", { type: "button", ariaLabel: "Zoom out", title: "Zoom out", onclick: () => zoom(1 / 1.5) }, h("i.minus")),
    h("span.grow"), many && count, photos[at].save && busyButton("button.tonal", "Download", () => photos[at].save()))], { cls: "wide" });
  if (many) { stage.querySelector(".zoom").focus({ focusVisible: false }); more(); }
  return el;
}
