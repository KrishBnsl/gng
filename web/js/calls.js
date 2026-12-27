// Voice and video calls, compatible with the phone app's CallManager: every pair of people gets its own
// WebRTC connection, encrypted between the two of them. Supabase only passes the handshake along, on a
// private channel for the conversation's members.
import * as config from "./config.js";
import { otherCamera } from "./media.js";

export const RING_MS = 45_000;
const HELLO_MS = 3000, OFFER_AGAIN_MS = 4000, MAX_RESTARTS = 3;

function iceServers() {
  const turn = (config.TURN_URLS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  return [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
    ...(turn.length ? [{ urls: turn, username: config.TURN_USERNAME, credential: config.TURN_CREDENTIAL }] : [])];
}
const cameraCount = async () => (await globalThis.navigator?.mediaDevices?.enumerateDevices().catch(() => []) ?? []).filter((d) => d.kind === "videoinput").length;
const device = {
  mic: () => navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }),
  camera: (which = { facingMode: "user" }) => navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, ...which } }),
};

/** At most one call at a time: [current], or null. Emits "change" whenever something to draw changed. */
export class Calls extends EventTarget {
  constructor(be, media = device) {
    super();
    Object.assign(this, { be, media, current: null, active: new Map(), seen: new Set() });
  }
  changed() { this.dispatchEvent(new Event("change")); }

  /** What's going on in my chats when gng opens. */
  async load() { for (const row of await this.be.activeCalls()) this.active.set(row.group_id, row); this.changed(); }

  /** A call started or ended somewhere. [ring] says who's calling, or null if this chat shouldn't ring. */
  onRow(row, ring) {
    if (row.ended_at) {
      if (this.active.get(row.group_id)?.id === row.id) this.active.delete(row.group_id);
      if (this.current?.id === row.id) this.current.finish(this.current.phase === "ringing" ? "Missed call" : "Call ended", false);
    } else {
      this.active.set(row.group_id, row);
      if (ring && !this.current && !this.seen.has(row.id) && row.started_by !== this.be.me && Date.now() - Date.parse(row.started_at) < RING_MS) {
        this.current = new Call(this, { ...ring, row, group: row.group_id, video: row.video, phase: "ringing" });
        this.current.after(RING_MS, () => this.current?.phase === "ringing" && this.current.finish("Missed call", false));
      }
      this.seen.add(row.id);
    }
    this.changed();
  }

  /** Starts a call, or joins the one already going on there. */
  async start(group, title, video, dm) {
    if (this.current) return;
    const call = this.current = new Call(this, { group, title, video, dm, phase: "calling" });
    this.changed();
    let row;
    try { row = await this.be.startCall(group, video); } catch (e) { console.warn("call:", e.message); return call.finish("Couldn't start the call", false); }
    this.seen.add(row.id);
    // Hung up before the server had even answered.
    if (call.over) { if (row.started_by === this.be.me) await this.be.endCall(row.id); return; }
    this.active.set(group, row);
    await call.join(row, row.started_by === this.be.me);
  }
  async join(row, title, video = row.video) {
    if (this.current) return;
    this.seen.add(row.id);
    this.current = new Call(this, { group: row.group_id, title, video, phase: "connecting" });
    await this.current.join(row, false);
  }
  async accept(video) {
    const call = this.current;
    if (call?.phase !== "ringing") return;
    call.clear();
    call.video = video;
    await call.join(call.row, false);
  }
  async decline() {
    const call = this.current;
    if (call?.phase !== "ringing") return;
    call.clear();
    this.current = null;
    this.changed();
    // With two people, declining ends it, so the caller isn't left hanging.
    if (call.dm) await this.be.endCall(call.row.id);
  }
  stop() { this.current?.finish(null, null); }
}

class Call {
  constructor(calls, props) {
    Object.assign(this, { calls, be: calls.be, me: calls.be.me, timers: new Set(), people: new Map(), here: new Set(), stream: new MediaStream(), mic: true, camera: false, over: false, since: null, reason: null }, props);
  }
  get id() { return this.row?.id; }
  changed() { this.calls.changed(); }
  after(ms, run) { const t = setTimeout(() => { this.timers.delete(t); if (!this.over) run(); }, ms); this.timers.add(t); }
  clear() { this.timers.forEach(clearTimeout); this.timers.clear(); }
  connected() { return [...this.people.values()].some((p) => p.connected); }

  async join(row, outgoing) {
    this.row = row;
    this.phase = outgoing ? "calling" : "connecting";
    this.changed();
    try {
      const mic = await this.calls.media.mic().catch(() => { throw new Error("Calls need the microphone"); });
      this.keep(mic);
      // No camera, or not allowed: a video call still works with your voice.
      if (this.video) await this.calls.media.camera().then((s) => { this.keep(s); this.camera = true; }, () => {});
      this.cameras = await cameraCount();
      if (this.over) return this.release();
      this.channel = this.be.callChannel(row.id, {
        signal: (s) => this.onSignal(s), presence: (all) => this.onPresence(all), ended: () => this.finish("Call ended", false),
      });
      await this.channel.ready;
    } catch (e) {
      return this.finish(/microphone/.test(e.message) ? e.message : "Couldn't connect", outgoing);
    }
    if (this.over) return;
    this.track();
    // Broadcasts can get lost, so keep saying hello until someone's there.
    const hello = (left) => { if (!left || this.connected()) return; this.send("*", "hello"); this.after(HELLO_MS, () => hello(left - 1)); };
    hello(15);
    if (outgoing) this.after(RING_MS, () => this.connected() || this.finish("No answer", null));
    this.changed();
  }
  keep(stream) { for (const t of stream.getTracks()) this.stream.addTrack(t); }
  send(to, type, more) { if (this.channel) Promise.resolve(this.channel.send({ from: this.me, to, type, ...more })).catch(() => {}); }
  track() { Promise.resolve(this.channel?.track({ user_id: this.me, mic: this.mic, cam: this.camera })).catch(() => {}); }

  toggleMic() {
    this.mic = !this.mic;
    for (const t of this.stream.getAudioTracks()) t.enabled = this.mic;
    this.track();
    this.changed();
  }
  async toggleCamera() {
    if (this.camera) {
      for (const t of this.stream.getVideoTracks()) { t.stop(); this.stream.removeTrack(t); }
      this.camera = false;
    } else {
      const s = await this.calls.media.camera().catch(() => { throw new Error("Allow the camera for this site in your browser first"); });
      if (this.over) return s.getTracks().forEach((t) => t.stop());
      this.keep(s);
      this.camera = this.video = true;
      this.cameras = await cameraCount();
    }
    for (const p of this.people.values()) if (p.pc) await this.attach(p.pc);
    this.track();
    this.changed();
  }
  /** Front to back on a phone, the next one elsewhere. The old one goes first: many phones can't open two at once. */
  async flipCamera() {
    const [old] = this.stream.getVideoTracks();
    if (!old || this.flipping) return;
    this.flipping = true;
    try {
      const { facingMode, deviceId } = old.getSettings(), next = await otherCamera(old);
      old.stop();
      this.stream.removeTrack(old);
      // If the other one won't open, back to the one that did.
      const s = await this.calls.media.camera(next).catch(() => this.calls.media.camera(deviceId ? { deviceId: { exact: deviceId } } : { facingMode })).catch(() => null);
      if (this.over) return s?.getTracks().forEach((t) => t.stop());
      if (s) this.keep(s); else this.camera = false;
      for (const p of this.people.values()) if (p.pc) await this.attach(p.pc);
      this.track();
      if (!s) throw new Error("Couldn't switch cameras");
    } finally {
      this.flipping = false;
      this.changed();
    }
  }
  /** Mine is shown like a mirror, unless it's the one on the back. */
  get mirrored() { return this.stream.getVideoTracks()[0]?.getSettings().facingMode !== "environment"; }

  // --- who's here ------------------------------------------------------------------------------------------------

  person(id) {
    if (!this.people.has(id)) this.people.set(id, { id, mic: true, cam: false, connected: false, reconnecting: false, stream: new MediaStream(), waiting: [], restarts: 0, queue: Promise.resolve() });
    return this.people.get(id);
  }
  onPresence(all) {
    if (this.over) return;
    const here = new Map(all.filter((s) => s && s.user_id !== this.me).map((s) => [s.user_id, s]));
    this.here = new Set(here.keys());
    for (const [id, s] of here) {
      Object.assign(this.person(id), { mic: s.mic !== false, cam: !!s.cam, present: true });
      this.meet(id);
    }
    // Gone from the list. Someone we can still hear only lost the server for a moment.
    for (const p of [...this.people.values()]) if (p.present && !here.has(p.id) && !p.connected) this.drop(p.id);
    this.changed();
  }
  /** The smaller id makes the offer, so two people never both do. */
  meet(id) { if (this.me < id && !this.person(id).pc) this.inTurn(id, () => this.person(id).pc || this.offer(id)); }
  /** One handshake step at a time per person, in the order they arrived. */
  inTurn(id, step) {
    const p = this.person(id);
    p.queue = p.queue.then(() => (this.over || this.people.get(id) !== p ? undefined : step())).catch((e) => console.warn("call:", e.message));
  }
  onSignal(s) {
    if (this.over || s.from === this.me) return;
    if (s.type === "hello") {
      this.meet(s.from);
      if (this.me > s.from) this.send(s.from, "here");
      return this.changed();
    }
    if (s.to !== this.me) return;
    if (s.type === "bye") { this.here.delete(s.from); return this.drop(s.from); }
    if (s.type === "here") { this.meet(s.from); return this.changed(); }
    this.inTurn(s.from, () => this[{ offer: "onOffer", answer: "onAnswer", ice: "onIce" }[s.type]]?.(this.person(s.from), s));
  }

  // --- the connection to one person ------------------------------------------------------------------------------------

  connection(p) {
    if (p.pc) return p.pc;
    const pc = p.pc = new RTCPeerConnection({ iceServers: iceServers(), bundlePolicy: "max-bundle", rtcpMuxPolicy: "require", iceCandidatePoolSize: 2 });
    pc.onicecandidate = ({ candidate: c }) => { if (c?.candidate) this.send(p.id, "ice", { candidate: c.candidate, mid: c.sdpMid, index: c.sdpMLineIndex }); };
    pc.ontrack = ({ track }) => { for (const t of p.stream.getTracks()) if (t.kind === track.kind) p.stream.removeTrack(t); p.stream.addTrack(track); this.changed(); };
    pc.onconnectionstatechange = () => {
      if (this.over || p.pc !== pc) return;
      const now = pc.connectionState;
      if (now === "connected") {
        if (!this.since) { this.since = Date.now(); this.be.markAnswered(this.id).catch(() => {}); }
        Object.assign(p, { connected: true, reconnecting: false, restarts: 0 });
        this.phase = "active";
        this.tune(pc);
      } else if (now === "disconnected") {
        // Often comes back by itself; if not, look for another way.
        p.reconnecting = p.connected;
        this.after(3000, () => p.pc === pc && pc.connectionState === "disconnected" && this.recover(p));
      } else if (now === "failed") {
        p.reconnecting = p.connected;
        this.recover(p);
      }
      this.changed();
    };
    return pc;
  }
  async offer(id, iceRestart = false) {
    const p = this.person(id), pc = this.connection(p);
    // One audio and one video slot, both ways, from the start: the camera can then come on without a new handshake.
    if (!pc.getTransceivers().length) for (const kind of ["audio", "video"]) pc.addTransceiver(kind, { direction: "sendrecv", streams: [this.stream] });
    await this.attach(pc);
    await pc.setLocalDescription(await pc.createOffer({ iceRestart }));
    const again = (left) => {
      if (p.pc !== pc || pc.signalingState !== "have-local-offer") return;
      this.send(id, "offer", { sdp: pc.localDescription.sdp });
      if (left) this.after(OFFER_AGAIN_MS, () => again(left - 1));
    };
    again(3);
  }
  async onOffer(p, { sdp }) {
    const pc = this.connection(p);
    // The same offer again means our answer got lost.
    if (p.offered !== sdp || pc.signalingState !== "stable") {
      await pc.setRemoteDescription({ type: "offer", sdp });
      p.offered = sdp;
      await this.attach(pc);
      await this.flush(p);
      await pc.setLocalDescription(await pc.createAnswer());
      this.tune(pc);
    }
    this.send(p.id, "answer", { sdp: pc.localDescription.sdp });
  }
  async onAnswer(p, { sdp }) {
    if (p.pc?.signalingState !== "have-local-offer") return;
    await p.pc.setRemoteDescription({ type: "answer", sdp });
    await this.flush(p);
    this.tune(p.pc);
  }
  async onIce(p, { candidate, mid, index }) {
    const c = { candidate, sdpMid: mid ?? null, sdpMLineIndex: index ?? 0 };
    if (p.pc?.remoteDescription) await p.pc.addIceCandidate(c); else p.waiting.push(c);
  }
  async flush(p) { for (const c of p.waiting.splice(0)) await p.pc.addIceCandidate(c); }

  /** Puts my microphone and camera (or nothing) on the two slots. */
  async attach(pc) {
    for (const t of pc.getTransceivers()) {
      const kind = t.receiver.track.kind;
      if (t.stopped) continue;
      await t.sender.replaceTrack(this.stream.getTracks().find((x) => x.kind === kind) ?? null);
      t.sender.setStreams?.(this.stream);
      if (t.direction !== "sendrecv") t.direction = "sendrecv";
      if (kind === "video" && t.setCodecPreferences) {
        // VP8 first: every phone can play it, unlike some H.264.
        const rank = { "video/vp8": 0, "video/vp9": 1, "video/h264": 2, "video/rtx": 9, "video/red": 9, "video/ulpfec": 9 };
        const codecs = RTCRtpReceiver.getCapabilities("video")?.codecs ?? [];
        try { t.setCodecPreferences([...codecs].sort((a, b) => (rank[a.mimeType.toLowerCase()] ?? 5) - (rank[b.mimeType.toLowerCase()] ?? 5))); } catch { /* the browser's own order */ }
      }
    }
    this.tune(pc);
  }
  /** Less video per person the more people there are; the voice always goes first. */
  tune(pc) {
    const n = this.people.size, video = n <= 1 ? 1_800_000 : n <= 3 ? 900_000 : 500_000;
    for (const s of pc.getSenders()) {
      const params = s.getParameters();
      if (!s.track || !params.encodings?.length) continue;
      for (const e of params.encodings) Object.assign(e, s.track.kind === "video" ? { maxBitrate: video } : { maxBitrate: 64_000, priority: "high", networkPriority: "high" });
      s.setParameters(params).catch(() => {});
    }
  }
  /** The side that made the offer looks for a new route; the other waits for it. */
  recover(p) {
    const pc = p.pc;
    if (p.restarts++ >= MAX_RESTARTS) return this.drop(p.id, true);
    if (this.me < p.id) this.inTurn(p.id, () => this.offer(p.id, true));
    else this.after(12_000, () => p.pc === pc && pc.connectionState !== "connected" && this.drop(p.id, true));
  }
  drop(id, failed) {
    const p = this.people.get(id);
    if (!p || this.over) return;
    this.people.delete(id);
    p.pc?.close();
    if (!this.people.size && this.phase === "active") return this.finish(failed ? "Connection lost" : "Call ended", null);
    if (!this.people.size && failed) return this.finish(config.TURN_URLS ? "Couldn't connect" : "Couldn't connect. This network may block calls", null);
    this.changed();
  }

  // --- the end ------------------------------------------------------------------------------------------------------------

  hangUp() { return this.finish(null, null); }
  /**
   * [end]: true ends it for everyone, false doesn't, null only if nobody else is left in it, or there were only two of us.
   * A browser that lost its own connection has nobody left either, but the others may still be talking: [here] says so.
   */
  async finish(reason, end) {
    if (this.over) return;
    this.over = true;
    this.clear();
    this.reason = reason;
    this.phase = "ended";
    const others = [...this.people.values()].filter((p) => p.pc);
    // Also to those I lost: the server may still reach them.
    for (const id of new Set([...others.map((p) => p.id), ...this.here])) this.send(id, "bye");
    for (const p of this.people.values()) p.pc?.close();
    this.release();
    this.changed();
    // "Call ended" stays up for a moment.
    setTimeout(() => { if (this.calls.current === this) { this.calls.current = null; this.changed(); } }, reason ? 1600 : 0);
    if (this.id && (end ?? (this.dm || (!others.length && !this.here.size)))) await this.be.endCall(this.id).catch(() => {});
    const channel = this.channel;
    this.channel = null;
    if (channel) setTimeout(() => channel.close(), 300); // let the goodbyes out first
  }
  release() { for (const t of this.stream.getTracks()) { t.stop(); this.stream.removeTrack(t); } }
}
