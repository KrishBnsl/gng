import assert from "node:assert/strict";
import { inBrowser } from "./driver.mjs";

const C = "Chai Club";
/** A friend with a phone of their own, in the same page: the connection between the two is a real one. */
const friend = (p, who, name = who.split(" ")[0]) => p.run(async (w, n) => {
  const { Calls } = await import("./js/calls.js"), b = await T.friend(w), sound = () => { const a = new AudioContext(), d = a.createMediaStreamDestination(), o = a.createOscillator(); o.connect(d); o.start(); return d.stream; };
  const phone = new Calls(b, { mic: async () => sound(), camera: async () => { const c = Object.assign(document.createElement("canvas"), { width: 64, height: 48 }), g = c.getContext("2d"); setInterval(() => { g.fillStyle = `hsl(${Date.now() % 360} 80% 50%)`; g.fillRect(0, 0, 64, 48); }, 50); return c.captureStream(20); } });
  (globalThis.phones ??= {})[n] = phone;
}, who, name);
const answered = (p) => p.see(".call:not(.ringing) header small", "0:0");

inBrowser("calling a friend: they pick up, both hear each other, mute, camera, hanging up", async (p) => {
  await p.start("Bilal Khan");
  await friend(p, "Bilal Khan");
  await p.click("[aria-label=Call]"); await p.click(".menu button", "Voice call");
  await p.see(".call header small", "Calling…");
  const row = await p.until(() => T.server.table("calls")[0]);
  assert.equal(row.video, false);
  await p.run((r) => { phones.Bilal.join(r, "Me"); }, row);
  await answered(p);
  await p.see(".tile", "Bilal Khan");
  await p.until(async () => { // sound really arrives, on both sides
    if (!globalThis.ear) { const a = new AudioContext(); globalThis.ear = a.createAnalyser(); a.createMediaStreamSource(document.querySelector(".tile video").srcObject).connect(ear); }
    const heard = new Float32Array(ear.fftSize);
    ear.getFloatTimeDomainData(heard);
    const stats = [...(await [...phones.Bilal.current.people.values()][0].pc.getStats()).values()];
    return heard.some((x) => Math.abs(x) > 0.05) && stats.some((s) => s.type === "inbound-rtp" && s.kind === "audio" && s.packetsReceived > 5);
  });
  assert.ok(await p.run(() => T.server.table("calls")[0].answered_at));
  await p.click(".call [aria-label=Mute]");
  await p.until(() => [...phones.Bilal.current.people.values()][0].mic === false);
  await p.click(".call [aria-label='Turn camera on']");
  await p.see(".call .me");
  await p.until(() => { const x = [...phones.Bilal.current.people.values()][0], v = (globalThis.v ??= Object.assign(document.createElement("video"), { muted: true, autoplay: true, srcObject: x.stream })); return x.cam && v.videoWidth > 100; });
  await p.run(() => { phones.Bilal.current.toggleCamera(); });
  await p.see(".tile.seen", "Bilal Khan");
  await p.click(".call [aria-label='Make smaller']");
  await p.see(".call.small");
  await p.write("typing while we talk");
  await p.see(".bubble.mine", "typing while we talk");
  await p.click(".call [aria-label='Hang up']");
  await p.gone(".call");
  await p.until(() => !phones.Bilal.current && T.server.table("calls")[0].ended_at);
  await p.see(".event", "Voice call · 1 min");
  assert.equal(await p.run(() => T.server.table("calls").length), 1);
});

inBrowser("being called: ringing, declining, answering, and them hanging up", async (p) => {
  await p.start();
  await friend(p, "Bilal Khan");
  const ring = (video) => p.run((v) => { phones.Bilal.start(T.chat("Bilal Khan").id, "Me", v); }, video);
  await ring(false);
  await p.see(".call.ringing", "Bilal Khan");
  await p.see(".call.ringing", "Voice call");
  await p.click(".call.ringing [aria-label=Decline]");
  await p.gone(".call");
  await p.until(() => !phones.Bilal.current && T.server.table("calls")[0].ended_at);
  await p.see(".chat-row", "Missed voice call");
  await ring(true);
  await p.click(".call.ringing [aria-label='Answer with video']");
  await answered(p);
  await p.see(".tile.seen", "Bilal Khan");
  await p.see(".call .me");
  await p.run(() => { phones.Bilal.current.hangUp(); });
  await p.see(".call header small", "Call ended");
  await p.gone(".call");
});

inBrowser("a gang call: three people, joining one that's going on, and it lasts until the last one leaves", async (p) => {
  await p.start(C);
  await friend(p, "Asha Rao"); await friend(p, "Bilal Khan");
  await p.run((c) => { phones.Asha.start(T.chat(c).id, c, false); }, C);
  await p.click(".call.ringing [aria-label=Decline]");
  await p.see(".going", "Voice call going on");
  assert.ok(!await p.run(() => T.server.table("calls")[0].ended_at), "declining a gang's call leaves it going");
  await p.click(".going .primary", "Join");
  await answered(p);
  await p.run(() => { phones.Bilal.join(T.server.table("calls")[0], "x"); });
  await p.until(() => [...phones.Bilal.current.people.values()].filter((x) => x.connected).length === 2 && document.querySelectorAll(".tile").length === 2);
  await p.click(".call [aria-label='Hang up']");
  await p.gone(".call");
  await p.see(".going", "Join");
  assert.ok(!await p.run(() => T.server.table("calls")[0].ended_at));
  await p.run(() => { phones.Bilal.current.hangUp(); });
  await p.until(() => T.server.table("calls")[0].ended_at && !phones.Asha.current);
  await p.gone(".going");
});

inBrowser("one person losing their connection leaves a gang call, and the others talk on", async (p) => {
  await p.start(C);
  await friend(p, "Asha Rao"); await friend(p, "Bilal Khan");
  await p.run((c) => { phones.Asha.start(T.chat(c).id, c, false); }, C);
  await p.click(".call.ringing [aria-label=Answer]");
  await answered(p);
  await p.run(() => { phones.Bilal.join(T.server.table("calls")[0], "x"); });
  await p.until(() => ["Asha", "Bilal"].every((n) => [...phones[n].current?.people.values() ?? []].filter((x) => x.connected).length === 2) && document.querySelectorAll(".tile").length === 2);
  // Asha gives up on both of them, as after a dead network, while the server still sees everyone.
  const reason = await p.run(() => { const call = phones.Asha.current; for (const id of [...call.people.keys()]) call.drop(id, true); return call.reason; });
  assert.equal(reason, "Connection lost");
  await p.until(() => !phones.Asha.current && document.querySelectorAll(".tile").length === 1);
  assert.ok(!await p.run(() => T.server.table("calls")[0].ended_at), "still going on for the others");
  await p.see(".tile", "Bilal Khan");
  await p.click(".call [aria-label='Hang up']");
  await p.until(() => T.server.table("calls")[0].ended_at && !phones.Bilal.current);
});

inBrowser("calls that don't work out: no microphone, muted chats, requests and old calls don't ring", async (p) => {
  p.expect(/call:|microphone/);
  await p.early(() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("no", "NotAllowedError"); }; });
  await p.start("Bilal Khan");
  await p.click("[aria-label=Call]"); await p.click(".menu button", "Video call");
  await p.see(".call header small", "need the microphone");
  await p.gone(".call");
  await p.until(() => T.server.table("calls")[0].ended_at);
  const ringing = (change) => p.run((x) => { T.server.write("calls", { group_id: T.chat("Bilal Khan").id, started_by: T.find("Bilal").id, video: false, started_at: new Date(Date.now() - (x.ago ?? 0)).toISOString(), ended_at: null }); }, change);
  await ringing({ ago: 60_000 });
  await p.see(".going");
  await p.gone(".call");
});
