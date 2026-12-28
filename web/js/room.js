// Browsing together: people in a chat open the same sites, each in their own browser with their own login, and this
// keeps them in step. The room is a list of open pages, what's playing on each, and pointers. It lives only among the
// people in it: the server passes on messages encrypted with the chat's key and stores nothing. Whoever arrives asks
// the others what's open. The sites themselves are handled by the browser extension (extension/, see room-view.js).

export const MAX_TABS = 10;
const HELLO_AGAIN_MS = 15_000, POINT_MS = 180;

/** Pages that sign you in, or carry a secret in their address, stay with whoever opened them. */
const PRIVATE_PATH = /\/(log-?in|sign-?in|sign-?up|sso|oauth2?|authorize|reset-?password|checkout)(\/|$|\.)/i;
const PRIVATE_PARAM = /^(access_?token|id_?token|token|auth|auth_?key|api_?key|key|code|sig|signature|session(_?id)?|sid|password|pwd|secret|ticket|otp)$/i;
export function safeUrl(input) {
  let u;
  try { u = new URL(String(input)); } catch { return null; }
  return u.protocol === "https:" && !u.username && !u.password && u.href.length <= 2000 ? u.href : null;
}
export function shareable(input) {
  const href = safeUrl(input), u = href && new URL(href);
  if (!u || /^(accounts|login|auth|signin|sso)\./i.test(u.hostname) || PRIVATE_PATH.test(u.pathname)) return null;
  const inHash = /[=&]/.test(u.hash) ? [...new URLSearchParams(u.hash.slice(1)).keys()] : [];
  return [...u.searchParams.keys(), ...inHash].some((k) => PRIVATE_PARAM.test(k)) ? null : href;
}
/** What someone typed or pasted: "youtube.com/watch?v=x" works too. */
export function typedUrl(text) {
  const t = text.trim();
  return /\s/.test(t) || !/^(https:\/\/)?[^/?#]+\.[^/?#.]+/i.test(t) ? null : safeUrl(/^[a-z][\w+.-]*:\/\//i.test(t) ? t : "https://" + t);
}
export const siteName = (url) => new URL(url).hostname.replace(/^www\./, "");

/** Where a video should be at [now] (the server's time), in seconds. */
export const playhead = (m, now) => Math.max(0, m.at + (m.playing ? ((now - m.since) / 1000) * m.rate : 0));

// Every entry says when it was last changed, and by which browser. The later change wins, so everyone ends up with the same.
const newer = (a, b) => !b || a.v[0] > b.v[0] || (a.v[0] === b.v[0] && a.v[1] > b.v[1]);
const num = (x, min, max) => (Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : null);
const str = (x, max) => (typeof x === "string" ? x.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Emits "change" for anything to draw, and "go", "media", "point", "view", "tab" and "gone" for the extension. */
export class Room extends EventTarget {
  constructor(be, group) {
    super();
    Object.assign(this, { be, group, sid: crypto.randomUUID().slice(0, 12), tabs: new Map(), media: new Map(), people: new Map(), offset: 0, together: true, joined: false, over: false, lastPoint: 0 });
  }
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  now() { return Date.now() + this.offset; }
  get open() { return [...this.tabs.values()].filter((t) => !t.gone).sort((a, b) => a.made - b.made); }

  async join() {
    const clock = this.be.clockOffset().then((ms) => { this.offset = ms; });
    this.channel = this.be.roomChannel(this.group, (m) => this.queue(m), () => this.hello());
    try { await Promise.all([this.channel.ready, clock]); } catch (e) { this.leave(); throw e; }
    if (this.over) return;
    this.joined = true;
    this.hello();
    // Messages can get lost, and someone may have been offline for a moment.
    this.timer = setInterval(() => this.hello(), HELLO_AGAIN_MS);
    // A key we were missing may have arrived.
    this.onKeys = () => setTimeout(() => this.hello(), 600);
    this.be.addEventListener("keys", this.onKeys);
    this.emit("change");
  }
  leave() {
    if (this.over) return;
    this.over = true;
    clearInterval(this.timer);
    this.be.removeEventListener("keys", this.onKeys);
    const { channel } = this;
    if (this.joined) this.send({ t: "bye" }).finally(() => setTimeout(() => channel.close(), 200)); else channel?.close();
    this.emit("change");
  }
  hello() { if (this.joined && !this.over) this.send({ t: "hello", have: this.digest() }); }
  /** Differs whenever two people don't have the same. */
  digest() { return [...this.tabs.values(), ...this.media.values()].map((x) => x.id + x.v.join()).sort().join("|"); }

  // --- what I do ----------------------------------------------------------------------------------------------------

  stamp(before) { return [Math.max(this.now(), (before?.v[0] ?? 0) + 1), this.sid]; }
  put(kind, entry) {
    this[kind].set(entry.id, entry);
    this.send({ t: "set", [kind]: [entry] });
    this.emit("change");
  }
  /** Opens a page for everyone. Returns its id, or that of the one that's already open. */
  share(url, title) {
    const href = shareable(url);
    if (!href) throw new Error(safeUrl(url) ? "That page is private to you, so it can't be shared" : "Only https:// pages can be shared");
    const same = this.open.find((t) => t.url === href);
    if (same) return same.id;
    if (this.open.length >= MAX_TABS) throw new Error(`A room holds ${MAX_TABS} pages. Close one first.`);
    const id = crypto.randomUUID().slice(0, 12);
    this.put("tabs", { id, url: href, title: str(title, 120) || siteName(href), by: this.be.me, made: this.now(), gone: false, v: this.stamp() });
    return id;
  }
  /** I went to another page in a shared tab, so everyone does. */
  go(id, url, title) {
    const tab = this.tabs.get(id), href = shareable(url);
    if (!tab || tab.gone || !href || href === tab.url || !this.together) return;
    this.put("tabs", { ...tab, url: href, title: str(title, 120) || siteName(href), by: this.be.me, v: this.stamp(tab) });
  }
  /** The page's name, once it's known. */
  name(id, url, title) {
    const tab = this.tabs.get(id), name = str(title, 120);
    if (!tab || tab.gone || !name || tab.url !== url || tab.title === name || tab.by !== this.be.me) return;
    this.put("tabs", { ...tab, title: name, v: this.stamp(tab) });
  }
  close(id) {
    const tab = this.tabs.get(id);
    if (tab && !tab.gone) { this.put("tabs", { ...tab, gone: true, v: this.stamp(tab) }); this.media.delete(id); this.emit("gone", { id, by: this.be.me }); }
  }
  /** I played, paused, or skipped somewhere. */
  play(id, { playing, at, rate, duration }) {
    const tab = this.tabs.get(id);
    if (!tab || tab.gone || !this.together || num(at, 0, 1e7) == null) return;
    this.put("media", { id, url: tab.url, playing: !!playing, at: num(at, 0, 1e7), rate: num(rate, 0.25, 4) ?? 1, duration: num(duration, 0, 1e7), since: this.now(), by: this.be.me, v: this.stamp(this.media.get(id)) });
  }
  /** My pointer or scrolling. Only sent if someone else has the same page open. */
  point(id, what) {
    if (!this.together || !this.with(id).length || (!what.down && Date.now() - this.lastPoint < POINT_MS)) return;
    this.lastPoint = Date.now();
    this.send({ t: "point", id, ...what });
  }
  /** Which page I'm on now, or null. */
  look(id) { if (this.here !== id) { this.here = id; this.send({ t: "look", id }); } }
  with(id) { return [...this.people].filter(([, p]) => p.here === id).map(([sid]) => sid); }
  /** On my own for a while, or back with the others, wherever they are by now. */
  setTogether(on) { this.together = on; this.emit("change"); this.emit("together", on); }
  mediaFor(id) { const m = this.media.get(id); return m && m.url === this.tabs.get(id)?.url ? m : null; }

  // --- what the others do ---------------------------------------------------------------------------------------------

  async send(m) { try { await this.channel?.send({ from: this.sid, user: this.be.me, ...m }); } catch (e) { console.warn("room:", e.message); } }
  /** In the order they came, although decrypting takes a moment. */
  queue(opening) { this.turn = (this.turn ?? Promise.resolve()).then(async () => { const m = await opening; if (m && !this.over) this.receive(m); }).catch((e) => console.warn("room:", e.message)); }
  receive(m) {
    if (typeof m.from !== "string" || m.from === this.sid || typeof m.user !== "string") return;
    if (m.t === "bye") { this.people.delete(m.from); this.emit("left", { sid: m.from }); return this.emit("change"); }
    const person = this.people.get(m.from) ?? { user: m.user, here: null }, isNew = !this.people.has(m.from);
    person.seen = Date.now();
    this.people.set(m.from, person);
    if (m.t === "hello") {
      if (isNew) this.hello();
      if (m.have !== this.digest() && this.tabs.size) this.send({ t: "set", tabs: [...this.tabs.values()], media: [...this.media.values()] });
      if (isNew && this.here) this.send({ t: "look", id: this.here });
      this.forgetSilent();
    }
    if (m.t === "look") { person.here = this.tabs.has(m.id) ? m.id : null; this.emit("left", { sid: m.from }); }
    if (m.t === "point" && this.tabs.has(m.id) && this.together) {
      person.here = m.id;
      const spot = (s) => (s && typeof s === "object" ? { path: str(s.path, 400), x: num(s.x, -1, 2), y: num(s.y, -1, 2), px: num(s.px, 0, 1), py: num(s.py, 0, 1) } : null);
      const view = m.view && typeof m.view === "object" ? { path: str(m.view.path, 400), at: num(m.view.at, 0, 1) } : null;
      this.emit("point", { id: m.id, sid: m.from, user: m.user, spot: spot(m.spot), view, down: !!m.down });
    }
    if (m.t === "set") { this.mergeTabs(m.tabs); this.mergeMedia(m.media); }
    if (isNew || ["set", "look"].includes(m.t)) this.emit("change");
  }
  /** A browser that crashed never said goodbye. */
  forgetSilent() { for (const [sid, p] of this.people) if (Date.now() - p.seen > 150_000) { this.people.delete(sid); this.emit("left", { sid }); } }
  stampOf(x) { return Array.isArray(x?.v) && Number.isFinite(x.v[0]) && x.v[0] < this.now() + 60_000 && typeof x.v[1] === "string" && typeof x.id === "string" && x.id.length <= 40; }
  mergeTabs(list) {
    for (const x of Array.isArray(list) ? list.slice(0, 200) : []) {
      const old = this.tabs.get(x?.id), url = safeUrl(x?.url);
      if (!this.stampOf(x) || !url || !newer(x, old)) continue;
      const tab = { id: x.id, url, title: str(x.title, 120) || siteName(url), by: str(x.by, 40), made: num(x.made, 0, 1e14) ?? 0, gone: !!x.gone, v: [x.v[0], x.v[1].slice(0, 40)] };
      if (!tab.gone && (!old || old.gone) && this.open.length >= MAX_TABS) continue;
      this.tabs.set(tab.id, tab);
      if (tab.gone) { this.media.delete(tab.id); if (old && !old.gone) this.emit("gone", { id: tab.id, by: tab.by }); }
      else if (!old || old.gone) this.emit("tab", tab);
      else if (old.url !== url) this.emit("go", tab);
    }
  }
  mergeMedia(list) {
    for (const x of Array.isArray(list) ? list.slice(0, 200) : []) {
      const url = safeUrl(x?.url), at = num(x?.at, 0, 1e7), since = num(x?.since, 0, this.now() + 60_000);
      if (!this.stampOf(x) || !url || at == null || since == null || !this.tabs.has(x.id) || this.tabs.get(x.id).gone || !newer(x, this.media.get(x.id))) continue;
      const m = { id: x.id, url, playing: !!x.playing, at, rate: num(x.rate, 0.25, 4) ?? 1, duration: num(x.duration, 0, 1e7), since, by: str(x.by, 40), v: [x.v[0], x.v[1].slice(0, 40)] };
      this.media.set(x.id, m);
      if (this.mediaFor(x.id)) this.emit("media", m);
    }
  }
}
