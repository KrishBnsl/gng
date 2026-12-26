// Making a sticker out of a picture: framing, a caption and a white edge. And opening sticker packs.
import { attempt, h, sheet } from "./ui.js";

const SIZE = 512, COLORS = [["#ffffff", "White"], ["#000000", "Black"], ["#ffd60a", "Yellow"], ["#ff453a", "Red"], ["#30d158", "Green"]];
const LIMIT = 100 * 1024; // WhatsApp's, so stickers made here work there too

const toWebp = (canvas, quality) => new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("Couldn't make that sticker"))), "image/webp", quality));
async function small(canvas) {
  let blob;
  for (const q of [0.9, 0.8, 0.65, 0.5, 0.35, 0.2]) if ((blob = await toWebp(canvas, q)).size <= LIMIT) break;
  return blob;
}
function seeThrough(bitmap) {
  const g = h("canvas", { width: 64, height: 64 }).getContext("2d");
  g.drawImage(bitmap, 0, 0, 64, 64);
  const { data } = g.getImageData(0, 0, 64, 64);
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return true;
  return false;
}

/** [done] gets the sticker and whether to send it right away. */
export async function openMaker(file, done) {
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error("Couldn't open that image"); });
  const cutout = seeThrough(bitmap), fit = Math.min((SIZE - 32) / bitmap.width, (SIZE - 32) / bitmap.height), cover = Math.max(SIZE / bitmap.width, SIZE / bitmap.height);
  // A photo fills the square; something with its own shape fits inside it.
  const start = cutout ? fit : cover, look = { zoom: 1, x: SIZE / 2, y: SIZE / 2, color: COLORS[0][0], textX: 0.5, textY: 0.85, edge: cutout };
  const canvas = h("canvas.maker", { width: SIZE, height: SIZE, tabIndex: 0, role: "img", ariaLabel: "Your sticker. Drag to move it, arrow keys work too." }), g = canvas.getContext("2d");
  const layer = h("canvas", { width: SIZE, height: SIZE }), l = layer.getContext("2d");
  const text = h("input", { type: "text", name: "caption", maxLength: 40, placeholder: "Add a caption", autocomplete: "off", oninput: () => draw() });
  let box = null; // where the caption is, for dragging it

  function draw() {
    const s = start * look.zoom, w = bitmap.width * s, tall = bitmap.height * s;
    l.clearRect(0, 0, SIZE, SIZE);
    l.imageSmoothingQuality = "high";
    l.drawImage(bitmap, look.x - w / 2, look.y - tall / 2, w, tall);
    g.clearRect(0, 0, SIZE, SIZE);
    g.save();
    if (!cutout) { g.beginPath(); g.roundRect(0, 0, SIZE, SIZE, 40); g.clip(); }
    if (cutout && look.edge) {
      // The same shape in white, pushed out in every direction.
      const white = h("canvas", { width: SIZE, height: SIZE }), wg = white.getContext("2d");
      wg.drawImage(layer, 0, 0);
      wg.globalCompositeOperation = "source-in"; wg.fillStyle = "#fff"; wg.fillRect(0, 0, SIZE, SIZE);
      for (let i = 0; i < 24; i++) g.drawImage(white, Math.cos((i / 12) * Math.PI) * 9, Math.sin((i / 12) * Math.PI) * 9);
    }
    g.drawImage(layer, 0, 0);
    g.restore();
    const words = text.value.trim();
    box = null;
    if (!words) return;
    let px = 64;
    const font = () => { g.font = `800 ${px}px "Plus Jakarta Sans", system-ui, sans-serif`; };
    font();
    const wide = g.measureText(words).width;
    if (wide > SIZE * 0.92) { px *= (SIZE * 0.92) / wide; font(); }
    const half = g.measureText(words).width / 2 + px * 0.1, x = Math.max(half, Math.min(SIZE - half, look.textX * SIZE)), y = Math.max(px * 0.6, Math.min(SIZE - px * 0.6, look.textY * SIZE));
    Object.assign(g, { textAlign: "center", textBaseline: "middle", lineJoin: "round", lineWidth: px * 0.16, strokeStyle: look.color === "#000000" ? "#fff" : "#000", fillStyle: look.color });
    g.strokeText(words, x, y); g.fillText(words, x, y);
    box = { x, y, half: half + 12, tall: Math.max(30, px * 0.7) };
  }
  const zoom = h("input", { type: "range", min: 0.4, max: 4, step: 0.02, value: 1, oninput: () => { look.zoom = Number(zoom.value); draw(); } });
  const setZoom = (to) => { zoom.value = to; zoom.oninput(); };
  const fingers = new Map();
  let holding = null;
  const at = (e) => { const b = canvas.getBoundingClientRect(); return [((e.clientX - b.x) * SIZE) / b.width, ((e.clientY - b.y) * SIZE) / b.height]; };
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    const p = at(e);
    if (!fingers.size) holding = box && Math.abs(p[0] - box.x) < box.half && Math.abs(p[1] - box.y) < box.tall ? "text" : "picture";
    fingers.set(e.pointerId, p);
  };
  canvas.onpointerup = canvas.onpointercancel = (e) => fingers.delete(e.pointerId);
  canvas.onpointermove = (e) => {
    const from = fingers.get(e.pointerId);
    if (!from) return;
    const to = at(e), other = [...fingers].find(([id]) => id !== e.pointerId)?.[1], apart = (p) => Math.max(1, Math.hypot(p[0] - other[0], p[1] - other[1]));
    fingers.set(e.pointerId, to);
    if (other) return setZoom((look.zoom * apart(to)) / apart(from));
    move(to[0] - from[0], to[1] - from[1]);
  };
  const clamp = (v, max) => Math.max(0, Math.min(max, v));
  function move(dx, dy) {
    if (holding === "text") { look.textX = clamp(look.textX + dx / SIZE, 1); look.textY = clamp(look.textY + dy / SIZE, 1); }
    else { look.x = clamp(look.x + dx, SIZE); look.y = clamp(look.y + dy, SIZE); }
    draw();
  }
  canvas.addEventListener("wheel", (e) => { e.preventDefault(); setZoom(look.zoom * Math.exp(-e.deltaY / 400)); }, { passive: false });
  canvas.onkeydown = (e) => {
    const step = { ArrowLeft: [-12, 0], ArrowRight: [12, 0], ArrowUp: [0, -12], ArrowDown: [0, 12] }[e.key];
    if (step) { e.preventDefault(); holding = "picture"; move(...step); }
  };

  sheet("Make a sticker", (close) => {
    const finish = async (send, b) => {
      for (const x of b.parentNode.children) x.disabled = true;
      await attempt(async () => { await done(await small(canvas), send); close(); });
      for (const x of b.parentNode.children) x.disabled = false;
    };
    const colors = h("div.accents", { role: "radiogroup", ariaLabel: "Caption colour" }, COLORS.map(([c, label]) => h("button", { type: "button", role: "radio", ariaLabel: label, title: label, ariaChecked: String(c === look.color), style: { background: c }, onclick: (e) => {
      look.color = c; for (const b of colors.children) b.ariaChecked = String(b === e.currentTarget); draw();
    } })));
    return [canvas, h("label.field", h("span", "Size"), zoom), h("label.field", h("span", "Caption"), text), colors,
      cutout && h("label.switch", h("span", h("strong", "White edge")), h("input", { type: "checkbox", checked: look.edge, onchange: (e) => { look.edge = e.currentTarget.checked; draw(); } })),
      h("div.actions", h("button.tonal", { type: "button", onclick: (e) => finish(false, e.currentTarget) }, "Save"), h("button.primary", { type: "button", onclick: (e) => finish(true, e.currentTarget) }, "Save and send"))];
  });
  draw();
  document.fonts.load('800 64px "Plus Jakarta Sans"').then(draw, () => {});
}

// --- packs: a .wastickers file is a zip of pictures ----------------------------------------------------------

export const isPack = (file) => /\.(wastickers|zip)$/i.test(file.name);
const MOST = 100, BIGGEST = 1024 * 1024;

/** The stickers in a pack, as they are (they may move). */
export async function readPack(file) {
  const bytes = new Uint8Array(await file.arrayBuffer()), v = new DataView(bytes.buffer), bad = () => new Error("Couldn't open that sticker pack");
  // The list of what's inside is at the end.
  let end = bytes.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw bad();
  const out = [];
  try {
    for (let i = 0, at = v.getUint32(end + 16, true); i < v.getUint16(end + 10, true) && out.length < MOST; i++) {
      if (v.getUint32(at, true) !== 0x02014b50) throw bad();
      const method = v.getUint16(at + 10, true), packed = v.getUint32(at + 20, true), nameLength = v.getUint16(at + 28, true), local = v.getUint32(at + 42, true);
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
      at += 46 + nameLength + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
      if (!/\.webp$/i.test(name) || /(^|\/)(\.|__MACOSX)/.test(name)) continue; // the pack's own icon is a .png
      const from = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true), data = await unpack(bytes.subarray(from, from + packed), method);
      if (data) out.push(new Blob([data], { type: "image/webp" }));
    }
  } catch { throw bad(); }
  if (!out.length) throw new Error("There are no stickers in that file");
  return out;
}
/** Null if it's more than a sticker can be: a small zip can unpack to something huge. */
async function unpack(data, method) {
  if (method === 0) return data.length <= BIGGEST ? data.slice() : null;
  if (method !== 8) return null;
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader(), parts = [];
  for (let size = 0; ;) {
    const { done, value } = await reader.read();
    if (done) return new Uint8Array(await new Blob(parts).arrayBuffer());
    if ((size += value.length) > BIGGEST) { await reader.cancel(); return null; }
    parts.push(value);
  }
}
