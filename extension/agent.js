// Runs in the room's pages only, in every frame: keeps the video at the same second as everyone else's, and shows the
// others' pointers. It sends when I play, pause or skip, and where I point and scroll: never what's on the page.
(() => {
  if (globalThis.gngAgent) return;
  const TOP = window === window.top, NETFLIX = /(^|\.)netflix\.com$/.test(location.hostname);
  const stopped = new AbortController(), { signal } = stopped, now = () => Date.now();
  const send = (m) => { try { chrome.runtime.sendMessage({ ...m, from: "agent" }).catch(() => {}); } catch { stop(); } };
  const on = (type, fn, target = document) => target.addEventListener(type, fn, { capture: true, passive: true, signal });
  const clamp = (x, by) => Math.min(by, Math.max(-by, x));

  // --- the video ------------------------------------------------------------------------------------------------------

  let want = null, known = false, offset = 0; // what the room is playing here, once gng has said so
  let gesture = 0, commanded = 0, quietUntil = 0, sought = 0, away = false, blocked = false, rate = null;
  const born = now();
  const playhead = () => Math.max(0, want.at + (want.playing ? ((now() + offset - want.since) / 1000) * want.rate : 0));
  const lengthOf = (el) => (Number.isFinite(el.duration) ? el.duration : 0);
  const quiet = () => now() < quietUntil && gesture < commanded;
  const command = (ms = 1500) => { commanded = now(); quietUntil = commanded + ms; };
  /** The page's main video, or else its sound. Not the little looping ones. */
  function main() {
    let best = null, most = 0;
    for (const el of document.querySelectorAll("video, audio")) {
      if (el.loop && el.muted) continue;
      const box = el.getBoundingClientRect(), size = el.tagName === "AUDIO" ? 1 : box.width * box.height;
      if (el.tagName === "VIDEO" && size < innerWidth * innerHeight * 0.08) continue;
      const score = (el.paused ? 1 : 4) * size;
      if (score > most) { best = el; most = score; }
    }
    return best;
  }
  /** Everyone gets ads of their own, in the same player as the video. */
  const isAd = (el) => !!el.closest(".ad-showing") || (want?.duration > 0 && lengthOf(el) > 0 && lengthOf(el) < want.duration - 2 && now() - gesture > 3000);
  const report = (el) => {
    want = { playing: !el.paused, at: el.currentTime, rate: el.playbackRate, duration: lengthOf(el), since: now() + offset };
    rate = el.playbackRate;
    send({ type: "media", ...want });
  };
  let pausing;
  function onMedia(e) {
    const el = e.target;
    if (!(el instanceof HTMLMediaElement) || !known || quiet() || el !== main() || isAd(el)) return;
    const asked = now() - gesture < 3000;
    clearTimeout(pausing);
    if (e.type === "pause") {
      if (el.ended || el.seeking) return;
      // Paused where I can't see it, by a headset or by the site itself: only for me.
      if (document.hidden) { away = true; return; }
      // Moving the slider also pauses for a moment.
      pausing = setTimeout(() => { if (el.paused && !el.seeking && !el.ended && !quiet()) report(el); }, 250);
    } else if (e.type === "play") {
      away = false;
      if (want?.playing) return apply();
      // The site started it by itself, and the room says it's paused.
      if (want && now() - born < 6000 && !asked) return apply();
      report(el);
    } else if (e.type === "seeked") {
      if (!want || Math.abs(el.currentTime - playhead()) > 1.5) report(el);
    } else if (e.type === "ratechange" && (rate == null || Math.abs(el.playbackRate - rate) > 0.001)) report(el);
  }
  for (const type of ["play", "pause", "seeked", "ratechange"]) on(type, onMedia);
  function seek(el, to) {
    sought = now();
    command(2500);
    if (NETFLIX) document.dispatchEvent(new CustomEvent("gng-seek", { detail: to })); else el.currentTime = to;
  }
  function setRate(el, to) { if (Math.abs(el.playbackRate - to) > 0.001) { rate = to; el.playbackRate = to; } }
  /** Gets my video to where the room's is: a jump if it's far off, otherwise a little faster or slower for a moment. */
  function apply() {
    const el = want && main();
    if (!el || away || isAd(el) || !el.readyState || el.seeking) return;
    const length = lengthOf(el);
    if (want.duration && length && Math.abs(length - want.duration) > 2) return; // something else is on
    if (want.playing && length && playhead() > length - 0.3) return; // it's over
    if (want.playing && el.paused) {
      command();
      el.play().then(() => { if (blocked) { blocked = false; say(""); } }, (e) => {
        if (e.name !== "NotAllowedError" || blocked) return;
        blocked = true;
        say("Click anywhere to play along", true);
      });
      if (blocked) return;
    }
    if (!want.playing && !el.paused) { command(); el.pause(); }
    if (!length && want.duration === 0) return setRate(el, want.rate); // live
    const behind = playhead() - el.currentTime, far = Math.abs(behind);
    if (!want.playing) { setRate(el, want.rate); if (far > 0.4) seek(el, playhead()); return; }
    if (el.readyState < 3) return;
    if (far > 2) { if (now() - sought > 4000) seek(el, playhead() + 0.2); return setRate(el, want.rate); }
    const nudging = Math.abs(el.playbackRate - want.rate) > 0.001;
    setRate(el, far > (nudging ? 0.04 : 0.12) ? want.rate * (1 + (Math.sign(behind) * Math.max(0.06, Math.abs(clamp(behind / 2, 0.25))))) : want.rate);
  }

  // --- pointers and scrolling --------------------------------------------------------------------------------------------------

  /** Where something is in the page, so it's found again in a window of another size. */
  function pathTo(el) {
    const parts = [];
    for (; el?.parentElement && el !== document.body; el = el.parentElement) {
      if (el.id && document.querySelectorAll("#" + CSS.escape(el.id)).length === 1) { parts.unshift("#" + CSS.escape(el.id)); break; }
      let n = 1;
      for (let x = el; (x = x.previousElementSibling);) if (x.localName === el.localName) n++;
      parts.unshift(`${CSS.escape(el.localName)}:nth-of-type(${n})`);
    }
    const path = parts.join(">");
    return path.length <= 400 ? path : "";
  }
  const find = (path) => { try { return path ? document.querySelector(path) : null; } catch { return null; } };
  const root = () => document.scrollingElement ?? document.documentElement;
  let last = 0, trailing, layer, views = new Map(), following = null, scrolledFor = 0;
  function point(m) {
    clearTimeout(trailing);
    const wait = m.down ? 0 : last + 200 - now();
    if (wait > 0) { trailing = setTimeout(() => point(m), wait); return; }
    last = now();
    send({ type: "point", ...m });
  }
  function spotOf(e) {
    const el = e.composedPath()[0] instanceof Element ? document.elementFromPoint(e.clientX, e.clientY) : null, box = el?.getBoundingClientRect(), all = root();
    return { path: el ? pathTo(el) : "", x: box?.width ? (e.clientX - box.x) / box.width : 0, y: box?.height ? (e.clientY - box.y) / box.height : 0, px: (e.clientX + scrollX) / all.scrollWidth, py: (e.clientY + scrollY) / all.scrollHeight };
  }
  function place(c) {
    const s = c.spot, el = find(s.path), box = el?.getBoundingClientRect(), all = root();
    const [x, y] = box?.width ? [box.x + s.x * box.width, box.y + s.y * box.height] : [s.px * all.scrollWidth - scrollX, s.py * all.scrollHeight - scrollY];
    c.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }
  /** Drawn where the page's own scripts can't reach it. */
  function ground() {
    if (layer) return layer;
    const host = document.createElement("div"), shadow = host.attachShadow({ mode: "closed" }), css = new CSSStyleSheet();
    host.style.cssText = "all: initial !important; position: fixed !important; inset: 0 !important; z-index: 2147483647 !important; pointer-events: none !important; overflow: hidden !important;";
    css.replaceSync(`.pointer { position: absolute; left: 0; top: 0; transition: transform 0.2s linear, opacity 0.4s; font: 600 12px/1 system-ui, sans-serif; color: #fff; }
      .pointer.idle { opacity: 0; } .pointer svg { display: block; width: 18px; height: 18px; filter: drop-shadow(0 1px 2px rgb(0 0 0 / 0.4)); }
      .pointer span { position: absolute; left: 14px; top: 16px; padding: 4px 8px; border-radius: 9px; background: var(--c); white-space: nowrap; }
      .pointer i { position: absolute; left: -14px; top: -14px; width: 28px; height: 28px; border-radius: 50%; border: 3px solid var(--c); box-sizing: border-box; animation: ring 0.5s ease-out forwards; }
      @keyframes ring { from { transform: scale(0.3); } to { transform: scale(1.4); opacity: 0; } }
      .note { position: absolute; left: 50%; bottom: 84px; transform: translateX(-50%); padding: 10px 16px; border-radius: 99px; background: rgb(18 18 22 / 0.9); color: #fff; font: 600 14px/1.3 system-ui, sans-serif; transition: opacity 0.2s; } .note:empty { opacity: 0; }
      @media (prefers-reduced-motion: reduce) { .pointer, .note { transition: none; } .pointer i { animation: none; } }`);
    shadow.adoptedStyleSheets = [css];
    const note = document.createElement("div");
    note.className = "note";
    note.setAttribute("role", "status");
    shadow.append(note);
    document.documentElement.append(host);
    return (layer = { host, shadow, note, people: new Map() });
  }
  let noteTimer;
  function say(text, stays) {
    if (!TOP) return send({ type: "say-top", text, stays }); // drawn by the page around it
    clearTimeout(noteTimer);
    ground().note.textContent = text;
    if (text && !stays) noteTimer = setTimeout(() => { layer.note.textContent = blocked ? "Click anywhere to play along" : ""; }, 3500);
  }
  function drawPointer(m) {
    if (!m.spot) return;
    const { shadow, people } = ground();
    let c = people.get(m.sid);
    if (!c) {
      const el = document.createElement("div"), name = document.createElement("span"), svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), arrow = document.createElementNS("http://www.w3.org/2000/svg", "path");
      el.className = "pointer";
      el.style.setProperty("--c", m.colour);
      svg.setAttribute("viewBox", "0 0 18 18");
      for (const [k, v] of [["d", "M1 1l5.5 15 2.4-6.1L15 7.5z"], ["fill", m.colour], ["stroke", "#fff"], ["stroke-width", "1.4"], ["stroke-linejoin", "round"]]) arrow.setAttribute(k, v);
      name.textContent = m.name;
      svg.append(arrow);
      el.append(svg, name);
      shadow.append(el);
      people.set(m.sid, c = { el });
    }
    c.spot = m.spot;
    place(c);
    c.el.classList.remove("idle");
    clearTimeout(c.idle);
    c.idle = setTimeout(() => c.el.classList.add("idle"), 8000);
    if (m.down) { const ring = document.createElement("i"); c.el.append(ring); setTimeout(() => ring.remove(), 600); }
  }
  function show(sid) {
    const view = views.get(sid), el = view && (view.path ? find(view.path) : root());
    if (!el) return;
    scrolledFor = now();
    el.scrollTo({ top: view.at * (el.scrollHeight - el.clientHeight), behavior: "smooth" });
  }
  let told = 0;
  /** Only that I did something, not what: it tells my own clicks from what a site does by itself. */
  const touch = () => { gesture = now(); if (gesture - told > 300) { told = gesture; send({ type: "touch" }); } if (blocked) setTimeout(apply); };
  on("pointerdown", (e) => { if (!e.isTrusted) return; touch(); if (TOP) point({ spot: spotOf(e), down: true }); }, window);
  on("pointerup", (e) => { if (e.isTrusted) touch(); }, window);
  on("keydown", (e) => { if (e.isTrusted) touch(); }, window);
  if (TOP) {
    on("pointermove", (e) => { if (e.isTrusted && e.pointerType === "mouse") point({ spot: spotOf(e) }); }, window);
    on("scroll", (e) => {
      for (const c of layer?.people.values() ?? []) place(c);
      const el = e.target === document ? root() : e.target;
      // The smooth scroll that follows someone isn't mine.
      if (now() - scrolledFor < 1200 || el.scrollHeight - el.clientHeight < 40 || el.clientHeight < innerHeight * 0.4) return;
      point({ view: { path: el === root() ? "" : pathTo(el), at: el.scrollTop / (el.scrollHeight - el.clientHeight) } });
    });
    on("wheel", (e) => { if (e.isTrusted && following) { following = null; send({ type: "unfollow" }); } }, window);
  }

  // --- from gng ---------------------------------------------------------------------------------------------------------------------

  const onMessage = (m) => {
    if (m.to !== "agent") return;
    if (m.type === "stop") return stop();
    if (m.type === "media") {
      ({ offset } = m);
      want = m.media;
      if (want) { away = false; if (known || want.playing) apply(); }
      known = true;
      const el = !want && main();
      if (el && !el.paused && !isAd(el)) report(el); // it's playing already, and nobody has said anything about it
      return;
    }
    if (!TOP) return;
    if (m.type === "point") {
      if (m.view) { views.set(m.sid, m.view); if (following === m.sid) show(m.sid); }
      drawPointer(m);
    }
    if (m.type === "note") say(m.text, m.stays);
    if (m.type === "follow") { following = m.sid; if (m.sid) show(m.sid); }
    if (m.type === "left") { const c = layer?.people.get(m.sid); c?.el.remove(); layer?.people.delete(m.sid); views.delete(m.sid); }
  };
  chrome.runtime.onMessage.addListener(onMessage);
  const watching = setInterval(() => { apply(); for (const c of layer?.people.values() ?? []) place(c); }, 500);
  on("visibilitychange", () => { if (!document.hidden) { away = false; apply(); } });
  function stop() {
    stopped.abort();
    clearInterval(watching);
    clearTimeout(trailing);
    layer?.host.remove();
    const el = want && main();
    if (el && rate != null && rate !== want.rate) el.playbackRate = want.rate; // not left a little fast
    try { chrome.runtime.onMessage.removeListener(onMessage); } catch { /* the extension is gone */ }
    delete globalThis.gngAgent;
  }
  globalThis.gngAgent = true;
  // A page's own title may say whose inbox it is. What it gives to anyone who links to it doesn't.
  send({ type: "loaded", title: TOP ? document.querySelector('meta[property="og:title"]')?.content ?? "" : "" });
})();
