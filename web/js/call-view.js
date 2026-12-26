// What a call looks like: ringing, the people in it, and the controls. Small enough to chat next to.
import { clock } from "./format.js";
import { attempt, avatar, h, icon } from "./ui.js";

const round = (name, label, onclick, cls = "") => h("button.call-button", { type: "button", class: cls, ariaLabel: label, title: label, onclick }, icon(name));

export function callView(app, calls) {
  const el = h("section.call", { hidden: true, role: "dialog", ariaLabel: "Call" });
  document.body.append(el);
  let shown = null, tiles = new Map(), small = false, mine, grid, status, bar, bell;
  const name = (id) => app.people.get(id)?.display_name ?? "Someone";

  const label = (c) => c.phase === "ended" ? c.reason ?? "Call ended" : c.phase === "calling" ? "Calling…" : c.phase === "connecting" ? "Connecting…"
    : [...c.people.values()].every((p) => p.reconnecting) ? "Reconnecting…" : clock(Date.now() - c.since);
  const ticking = setInterval(() => { if (shown && status) status.textContent = label(shown); }, 1000);

  function ringing(c) {
    el.className = "call ringing";
    el.replaceChildren(h("div.ring-who", c.face(), h("span", h("strong", c.title), h("small", `${c.dm ? "" : c.caller + " · "}${c.video ? "Video" : "Voice"} call`))),
      h("div.ring-answers", round("call_end", "Decline", () => attempt(() => calls.decline()), "end"),
        round("call", "Answer", () => attempt(() => calls.accept(false)), "go"), c.video && round("videocam", "Answer with video", () => attempt(() => calls.accept(true)), "go")));
    bell = ringtone();
  }
  function open(c) {
    tiles = new Map();
    small = false;
    mine = h("video.me", { autoplay: true, playsInline: true, muted: true });
    mine.srcObject = c.stream;
    grid = h("div.call-grid");
    status = h("small", { role: "status" });
    bar = h("div.call-bar");
    el.replaceChildren(h("header", h("span", h("strong", c.title), status), round("picture_in_picture_alt", "Make smaller", () => { small = !small; draw(); }, "plain")), grid, mine, bar);
  }
  function tile(p) {
    const video = h("video", { autoplay: true, playsInline: true });
    video.srcObject = p.stream; // also plays the sound in voice calls
    const note = h("span.tile-name");
    return { video, note, el: h("div.tile", video, avatar(name(p.id), app.people.get(p.id)?.avatar_url, p.id, "large"), note) };
  }
  function draw() {
    const c = calls.current;
    if (c !== shown || (c && (c.phase === "ringing") !== el.classList.contains("ringing"))) {
      bell?.();
      bell = null;
      shown = c;
      el.hidden = !c;
      el.classList.remove("ringing");
      if (!c) return el.replaceChildren();
      if (c.phase === "ringing") return ringing(c);
      open(c);
    }
    if (!c || c.phase === "ringing") return;
    el.className = "call" + (small ? " small" : "");
    el.querySelector("header button").ariaLabel = el.querySelector("header button").title = small ? "Make bigger" : "Make smaller";
    status.textContent = label(c);
    for (const p of c.people.values()) {
      if (!tiles.has(p.id)) tiles.set(p.id, tile(p));
      const t = tiles.get(p.id);
      t.el.classList.toggle("seen", p.cam && p.connected);
      t.note.replaceChildren(p.mic ? "" : icon("mic_off", "Muted"), name(p.id), p.reconnecting ? " · Reconnecting…" : p.connected ? "" : " · Connecting…");
    }
    const now = [...c.people.keys()].map((id) => tiles.get(id).el);
    if (!now.length) now.push(h("div.tile.waiting", c.face?.() ?? app.convAvatar(app.convs.find((v) => v.id === c.group) ?? { id: c.group, name: c.title })));
    if (now.length !== grid.children.length || now.some((n, i) => n !== grid.children[i])) grid.replaceChildren(...now);
    grid.dataset.n = Math.min(now.length, 5);
    mine.hidden = !c.camera;
    mine.classList.toggle("mirror", c.mirrored);
    const over = c.phase === "ended";
    bar.replaceChildren(
      round(c.mic ? "mic" : "mic_off", c.mic ? "Mute" : "Unmute", () => c.toggleMic(), c.mic ? "" : "off"),
      round(c.camera ? "videocam" : "videocam_off", c.camera ? "Turn camera off" : "Turn camera on", () => attempt(() => c.toggleCamera()), c.camera ? "" : "off"),
      ...(c.camera && c.cameras > 1 ? [round("cameraswitch", "Switch camera", () => attempt(() => c.flipCamera()))] : []),
      round("call_end", "Hang up", () => c.hangUp(), "end"));
    for (const b of bar.children) b.disabled = over || (c.flipping && b.title === "Switch camera");
  }
  calls.addEventListener("change", draw);
  draw();
  return () => { calls.removeEventListener("change", draw); clearInterval(ticking); bell?.(); el.remove(); };
}

/** Two soft notes, over and over. Silent if the browser doesn't let this page make sound yet. */
function ringtone() {
  const audio = new AudioContext();
  const ring = () => [[660, 0], [880, 0.22]].forEach(([hz, at]) => {
    const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + at;
    o.frequency.value = hz;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    o.connect(g).connect(audio.destination);
    o.start(t); o.stop(t + 0.55);
  });
  ring();
  const timer = setInterval(ring, 2400);
  return () => { clearInterval(timer); audio.close(); };
}
