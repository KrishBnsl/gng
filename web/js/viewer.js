// A picture as big as the window, to zoom into.
import { busyButton, h, iconButton, sheet } from "./ui.js";

/** Scroll, pinch or double-click to zoom, drag to look around. */
function zoomable(img) {
  let scale = 1, x = 0, y = 0;
  const fingers = new Map(), box = h("div.zoom", { tabIndex: 0, role: "group", ariaLabel: "Photo. Plus and minus zoom, arrow keys move." }, img);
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
  box.onpointerdown = (e) => { box.setPointerCapture(e.pointerId); fingers.set(e.pointerId, [e.clientX, e.clientY]); };
  box.onpointerup = box.onpointercancel = (e) => fingers.delete(e.pointerId);
  box.onpointermove = (e) => {
    const from = fingers.get(e.pointerId), to = [e.clientX, e.clientY];
    if (!from) return;
    const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1], share = other ? 2 : 1;
    fingers.set(e.pointerId, to);
    x += (to[0] - from[0]) / share; y += (to[1] - from[1]) / share;
    if (other) {
      const apart = (p) => Math.max(1, Math.hypot(p[0] - other[0], p[1] - other[1]));
      zoom(apart(to) / apart(from), { clientX: (to[0] + other[0]) / 2, clientY: (to[1] + other[1]) / 2 });
    } else draw();
  };
  box.onkeydown = (e) => {
    const step = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[e.key];
    if (step) { e.preventDefault(); x += step[0]; y += step[1]; draw(); }
    if (e.key === "+" || e.key === "=") zoom(1.5);
    if (e.key === "-") zoom(1 / 1.5);
  };
  return { box, zoom };
}

/** [img] is the picture, still loading or not. [save] downloads it. */
export function viewPhoto(title, img, save) {
  const { box, zoom } = zoomable(img);
  return sheet(title, () => [box, h("div.actions.zoom-bar", iconButton("add", "Zoom in", () => zoom(1.5)), h("button.icon-button", { type: "button", ariaLabel: "Zoom out", title: "Zoom out", onclick: () => zoom(1 / 1.5) }, h("i.minus")),
    h("span.grow"), save && busyButton("button.tonal", "Download", save))], { cls: "wide" });
}
