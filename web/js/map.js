// The campus map: a small tile map (OpenStreetMap, like the phone app), who's where, and sharing where you are.
import { CAMPUS, distance, fanOut, pins, spotAt } from "./geo.js";
import { attempt, avatar, busyButton, field, h, icon, iconButton, sheet, toast } from "./ui.js";
import { time } from "./format.js";

const TILE = 256, MIN = 3, MAX = 19;
const project = ({ lat, lng }, z) => {
  const n = TILE * 2 ** z, s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return [((lng + 180) / 360) * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
};
const unproject = (x, y, z) => { const n = TILE * 2 ** z; return { lng: (x / n) * 360 - 180, lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI }; };

/** Drag, scroll or pinch to move. [marks] are elements kept at a place: {lat, lng, el, dx, dy}. */
class TileMap {
  constructor(center, zoom) {
    Object.assign(this, { center, zoom, tiles: new Map(), marks: [], fingers: new Map() });
    this.ground = h("div.tiles");
    this.over = h("div.marks");
    this.el = h("div.map", { tabIndex: 0, role: "application", ariaLabel: "Campus map. Arrow keys move it, plus and minus zoom." }, this.ground, this.over,
      h("div.map-zoom", iconButton("add", "Zoom in", () => this.zoomBy(1)), h("button.icon-button", { type: "button", ariaLabel: "Zoom out", title: "Zoom out", onclick: () => this.zoomBy(-1) }, h("i.minus"))),
      h("a.credit", { href: "https://www.openstreetmap.org/copyright", target: "_blank", rel: "noopener" }, "© OpenStreetMap contributors"));
    this.el.onpointerdown = (e) => { if (e.target.closest("button, a")) return; this.el.setPointerCapture(e.pointerId); this.fingers.set(e.pointerId, [e.clientX, e.clientY]); this.moved = 0; };
    this.el.onpointermove = (e) => this.drag(e);
    this.el.onpointerup = this.el.onpointercancel = (e) => { if (this.fingers.delete(e.pointerId) && e.type === "pointerup" && this.moved < 6) this.onTap?.(this.at(e)); };
    this.el.addEventListener("wheel", (e) => { e.preventDefault(); this.zoomBy(-e.deltaY / (e.ctrlKey ? 60 : 250), e); }, { passive: false });
    this.el.onkeydown = (e) => {
      if (e.target !== this.el) return;
      const step = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[e.key];
      if (step) { e.preventDefault(); this.pan(...step); }
      if (e.key === "+" || e.key === "=") this.zoomBy(1);
      if (e.key === "-") this.zoomBy(-1);
    };
    this.resizer = new ResizeObserver(() => this.draw());
    this.resizer.observe(this.el);
  }
  at(e) {
    const b = this.el.getBoundingClientRect(), [cx, cy] = project(this.center, this.zoom);
    return unproject(cx + e.clientX - b.x - b.width / 2, cy + e.clientY - b.y - b.height / 2, this.zoom);
  }
  drag(e) {
    const from = this.fingers.get(e.pointerId);
    if (!from) return;
    const to = [e.clientX, e.clientY];
    if (this.fingers.size === 2) {
      const other = [...this.fingers].find(([id]) => id !== e.pointerId)[1], apart = (a) => Math.hypot(a[0] - other[0], a[1] - other[1]);
      this.zoomBy(Math.log2(apart(to) / Math.max(1, apart(from))), { clientX: (to[0] + other[0]) / 2, clientY: (to[1] + other[1]) / 2 });
      this.pan((to[0] - from[0]) / 2, (to[1] - from[1]) / 2);
    } else this.pan(to[0] - from[0], to[1] - from[1]);
    this.moved += Math.hypot(to[0] - from[0], to[1] - from[1]);
    this.fingers.set(e.pointerId, to);
  }
  pan(dx, dy) { const [x, y] = project(this.center, this.zoom); this.center = unproject(x - dx, y - dy, this.zoom); this.soon(); }
  zoomBy(by, around) {
    const zoom = Math.max(MIN, Math.min(MAX, this.zoom + by)), fixed = around && this.at(around);
    this.zoom = zoom;
    if (fixed) { // keep what's under the pointer there
      const now = this.at(around);
      this.center = { lat: this.center.lat + fixed.lat - now.lat, lng: this.center.lng + fixed.lng - now.lng };
    }
    this.soon();
  }
  show(points, zoom = 17) {
    if (points.length) {
      const lat = points.map((p) => p.lat), lng = points.map((p) => p.lng), a = { lat: Math.max(...lat), lng: Math.min(...lng) }, b = { lat: Math.min(...lat), lng: Math.max(...lng) };
      this.center = { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
      const [x1, y1] = project(a, 0), [x2, y2] = project(b, 0), { clientWidth: w, clientHeight: tall } = this.el;
      this.zoom = Math.max(MIN, Math.min(zoom, Math.log2(Math.min((w - 110) / Math.max(1e-6, x2 - x1), (tall - 110) / Math.max(1e-6, y2 - y1))) || zoom));
    }
    this.draw();
  }
  soon() { this.frame ??= requestAnimationFrame(() => { this.frame = null; this.draw(); }); }
  draw() {
    const { clientWidth: w, clientHeight: tall } = this.el;
    if (!w) return;
    const z = Math.round(this.zoom), scale = 2 ** (this.zoom - z), size = TILE * scale, [cx, cy] = project(this.center, z), count = 2 ** z;
    const left = cx - w / 2 / scale, top = cy - tall / 2 / scale, keep = new Set();
    for (let x = Math.floor(left / TILE); x * TILE < left + w / scale; x++) {
      for (let y = Math.max(0, Math.floor(top / TILE)); y * TILE < top + tall / scale && y < count; y++) {
        const key = `${z}/${((x % count) + count) % count}/${y}`;
        keep.add(key);
        let img = this.tiles.get(key);
        if (!img) {
          // OpenStreetMap asks to be told which site its tiles are shown on; the page itself tells nobody anything.
          img = h("img", { alt: "", draggable: false, referrerPolicy: "origin", src: `https://tile.openstreetmap.org/${key}.png` });
          this.tiles.set(key, img);
          this.ground.append(img);
        }
        Object.assign(img.style, { width: size + 0.5 + "px", height: size + 0.5 + "px", transform: `translate(${(x * TILE - left) * scale}px, ${(y * TILE - top) * scale}px)` });
      }
    }
    for (const [key, img] of this.tiles) if (!keep.has(key)) { img.remove(); this.tiles.delete(key); }
    const [mx, my] = project(this.center, this.zoom);
    for (const m of this.marks) {
      const [x, y] = project(m, this.zoom);
      m.el.style.transform = `translate(${x - mx + w / 2 + (m.dx ?? 0)}px, ${y - my + tall / 2 + (m.dy ?? 0)}px) translate(-50%, -50%)`;
    }
  }
  setMarks(marks) { this.marks = marks; this.over.replaceChildren(...marks.map((m) => m.el)); this.draw(); }
  close() { this.resizer.disconnect(); cancelAnimationFrame(this.frame); }
}

// --- sharing where I am ------------------------------------------------------------------------------------

const whereAmI = () => new Promise((ok, no) => {
  if (!navigator.geolocation) return no(new Error("This browser can't tell where you are"));
  navigator.geolocation.getCurrentPosition(({ coords }) => ok({ lat: coords.latitude, lng: coords.longitude }),
    (e) => no(new Error(e.code === 1 ? "Allow location for this site in your browser first" : "Couldn't find where you are. Try again in a moment.")), { enableHighAccuracy: true, timeout: 15_000, maximumAge: 30_000 });
});

/** Only ever shares after you've chosen to, and live sharing only while gng is open here. */
export class Sharing {
  constructor(be) { this.be = be; this.key = `gng:live:${be.me}`; }
  /** Picks up live sharing after a reload. */
  resume() { const until = localStorage.getItem(this.key); if (until > new Date().toISOString()) this.follow(until); else localStorage.removeItem(this.key); }
  async set(mode) {
    this.stop();
    if (mode === "off") return this.be.shareLocation("off");
    const until = new Date(Date.now() + 3600_000).toISOString();
    const spot = await this.checkIn(mode === "live" ? until : null);
    if (mode === "live") { localStorage.setItem(this.key, until); this.follow(until); }
    return spot;
  }
  async checkIn(until) {
    const [here, zones] = await Promise.all([whereAmI(), this.be.zones()]), spot = spotAt(here, zones);
    await (until ? this.be.shareLocation("live", { zone: spot?.id, ...here, until }) : this.be.shareLocation("zone", { zone: spot?.id }));
    return spot;
  }
  follow(until) {
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      if (until > new Date().toISOString()) return this.checkIn(until).catch((e) => console.warn("location:", e.message));
      this.stop();
      this.checkIn(null).catch(() => {}); // the hour is up: back to just the spot, and the coordinates are wiped
    }, 60_000);
  }
  stop() { clearInterval(this.timer); this.timer = null; localStorage.removeItem(this.key); }
  /** For leaving the app: stops the timer, but remembers it for the next load. */
  pause() { clearInterval(this.timer); }
}

// --- the panel ---------------------------------------------------------------------------------------------------

/** Returns {el, refresh, close}: unlike the other panels it stays put while it updates. */
export function mapPanel(app, chat) {
  const map = new TileMap(CAMPUS, 16), list = h("div"), mode = h("div"), sharing = app.sharing;
  let placed = false, pinning = false, chosen = null;
  const hint = h("p.map-hint", { hidden: true }, "Tap the map where the spot is");
  map.el.append(hint);

  async function refresh() {
    const [rows, zones, mine] = await Promise.all([app.be.presence(chat.gangId), app.be.zones(), app.be.myLocation()]);
    const people = pins(rows), off = fanOut(people), here = zones.filter((z) => !z.group_id || z.group_id === chat.gangId);
    map.setMarks([
      ...here.filter((z) => z.radius_m < 400).map((z) => ({ lat: z.lat, lng: z.lng, dy: 30, el: h("span.spot", z.name) })),
      ...people.map((p) => { const [dx, dy] = off.get(p.userId); return { lat: p.lat, lng: p.lng, dx: dx * 40, dy: dy * 40, el: face(p) }; }),
    ]);
    if (!placed && map.el.clientWidth) { placed = true; map.show(people); }
    const now = mine?.mode === "live" && mine.live_until > new Date().toISOString() ? "live" : !mine || mine.mode === "off" ? "off" : "zone";
    mode.replaceChildren(h("h4", "Share where you are"), h("div.segments", { role: "group", ariaLabel: "Share where you are" },
      [["off", "Off"], ["zone", "Just the spot"], ["live", "Live, 1 hour"]].map(([id, label]) => h("button", { type: "button", ariaPressed: String(now === id), onclick: () => share(id) }, label))),
    h("p.muted", now === "live" ? `Your gangs see exactly where you are until ${time(new Date(mine.live_until))}. It keeps up while gng is open here.`
      : now === "zone" ? "Your gangs see the name of the spot you're at, never exactly where you are." : "Nobody can see where you are. If gng on your phone is sharing too, turn it off there as well."),
    h("div.actions.start", now !== "off" && busyButton("button.tonal", "Check in again", () => share(now)), h("button.tonal", { type: "button", onclick: startPin }, "Pin a spot")));
    const missing = chat.members.length - people.length;
    list.replaceChildren(h("h4", people.length ? "On the map" : "Nobody's on the map yet"), ...people.sort((a, b) => a.stale - b.stale).map((p) => h("button.person", { type: "button", onclick: () => { chosen = p.userId; map.show([p], 18); refreshSoon(); } },
      picture(p.userId), h("span", h("strong", chat.name(p.userId)), h("small", { class: p.live ? "free" : "" }, `${p.spot ?? (p.live ? "On the move" : "Somewhere")} · ${p.live ? "live" : p.ago}`)))),
    ...(missing > 0 && people.length ? [h("p.note", `${missing} not sharing`)] : []));
  }
  const refreshSoon = () => refresh().catch((e) => console.warn("map:", e.message));
  const picture = (id) => avatar(chat.name(id), chat.member(id)?.profiles.avatar_url, id);
  const face = (p) => h("button.pin", { type: "button", class: `${p.live ? "live" : ""} ${p.stale ? "stale" : ""} ${chosen === p.userId ? "chosen" : ""}`, title: `${chat.name(p.userId)}, ${p.spot ?? ""} ${p.ago}`, ariaLabel: `${chat.name(p.userId)}, ${p.spot ?? "on the map"}, ${p.live ? "live" : p.ago}`,
    onclick: () => { chosen = p.userId; toast(`${chat.name(p.userId)}${p.spot ? " at " + p.spot : ""}, ${p.live ? "live now" : p.ago}`); refreshSoon(); } }, picture(p.userId));
  const share = (id) => attempt(async () => {
    const spot = await sharing.set(id);
    if (id !== "off") toast(spot ? `Checked in at ${spot.name}` : "Checked in. You're not at a pinned spot.");
    await refresh();
  });

  function startPin() { pinning = true; hint.hidden = false; map.el.classList.add("pinning"); map.el.scrollIntoView({ block: "nearest" }); }
  map.onTap = (at) => {
    if (!pinning) return;
    pinning = false; hint.hidden = true; map.el.classList.remove("pinning");
    if (distance(at, CAMPUS) > 100_000) toast("That's a long way from campus");
    sheet("Pin a spot", (close) => {
      const name = h("input", { type: "text", maxLength: 30, required: true, placeholder: "Central Library" });
      const size = h("select", [[30, "A room or a stall"], [60, "A building"], [150, "A whole block"]].map(([v, l]) => h("option", { value: String(v), selected: v === 60 }, l)));
      const names = ["location_on", "local_library", "restaurant", "coffee", "home", "school", "science", "sports_cricket", "park", "music_note", "computer", "nightlife"];
      let emoji = names[0];
      const icons = h("div.icon-pick", { role: "radiogroup", ariaLabel: "Icon" }, names.map((n) => h("button", { type: "button", role: "radio", ariaLabel: n.replaceAll("_", " "), ariaChecked: String(n === emoji), onclick: (e) => { emoji = n; for (const b of icons.children) b.ariaChecked = String(b === e.currentTarget); } }, icon(n))));
      return h("form.stacked", { onsubmit: (e) => {
        e.preventDefault();
        attempt(async () => { await app.be.addZone({ group_id: chat.gangId, name: name.value.trim(), emoji, lat: at.lat, lng: at.lng, radius_m: Number(size.value) }); close(); await refresh(); });
      } }, field("Name", name), field("Size", size), icons, h("div.actions", h("button.primary", { type: "submit" }, "Pin it")));
    });
  };
  const timer = setInterval(() => document.hidden || refreshSoon(), 30_000);
  attempt(refresh);
  return { el: h("div.map-panel", map.el, h("div.map-more", mode, list)), refresh: refreshSoon, close: () => { clearInterval(timer); map.close(); } };
}
