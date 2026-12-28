// Rooms: several browsers that have to end up with the same thing, over the made-up server with real encryption.
import assert from "node:assert/strict";
import test from "node:test";
import { playhead, Room, safeUrl, shareable, typedUrl } from "../js/room.js";
import { gangOf, person } from "./people.mjs";

const until = async (what) => { for (let i = 0; i < 200; i++) { if (await what()) return; await new Promise((r) => setTimeout(r, 5)); } assert.fail("waited in vain for " + what); };
async function room(t, b, g) { const r = new Room(b, g.id); t.after(() => r.leave()); await r.join(); return r; }
const urls = (r) => r.open.map((x) => x.url);

test("which addresses can be opened and shared", () => {
  for (const bad of ["javascript:alert(1)", "http://x.com", "file:///etc/passwd", "data:text/html,x", "https://me:pw@x.com", "chrome://settings", "nope", null]) assert.equal(safeUrl(bad), null, bad);
  for (const own of ["https://accounts.google.com/x", "https://x.com/login?next=1", "https://x.com/en/sign-in/", "https://x.com/r?token=abc", "https://x.com/cb#access_token=1&x=2", "https://shop.com/checkout"]) assert.equal(shareable(own), null, own);
  for (const ok of ["https://www.youtube.com/watch?v=abc&list=x", "https://www.netflix.com/watch/1?trackId=2", "https://docs.google.com/document/d/x/edit#heading=h.1", "https://x.com/blog/login-screens-explained"]) assert.equal(shareable(ok), ok);
  assert.equal(typedUrl(" youtube.com/watch?v=x "), "https://youtube.com/watch?v=x");
  for (const no of ["cats", "funny cats.com x", "javascript:alert(1)", "http://x.com"]) assert.equal(typedUrl(no), null, no);
});

test("everyone sees the same pages, also those who come later", async (t) => {
  const { people: [a, b, c], g } = await gangOf("A", "B", "C");
  const [ra, rb] = [await room(t, a, g), await room(t, b, g)];
  const id = ra.share("https://video.example/1", "One");
  await until(() => rb.open.length === 1);
  assert.deepEqual([rb.open[0].title, rb.open[0].by], ["One", a.me]);
  assert.equal(rb.share("https://video.example/1"), id, "the same page isn't opened twice");
  rb.go(id, "https://video.example/2", "Two");
  await until(() => urls(ra)[0] === "https://video.example/2");
  ra.play(id, { playing: true, at: 12, rate: 1, duration: 100 });
  const rc = await room(t, c, g);
  await until(() => rc.mediaFor(id)?.at === 12);
  assert.deepEqual(urls(rc), urls(ra));
  assert.equal(rc.digest(), ra.digest());
  rc.close(id);
  await until(() => !ra.open.length && !rb.open.length);
  const rd = await room(t, a, g);
  await until(() => rd.tabs.size === 1);
  assert.equal(rd.open.length, 0, "closed stays closed");
});

test("two people at the same moment: the later one wins, everywhere", async (t) => {
  const { people: [a, b], g } = await gangOf("A", "B");
  const [ra, rb] = [await room(t, a, g), await room(t, b, g)];
  const id = ra.share("https://video.example/1");
  await until(() => rb.open.length === 1);
  ra.now = () => 5e12 - 100; rb.now = () => 5e12;
  ra.play(id, { playing: true, at: 10, rate: 1, duration: 100 });
  rb.play(id, { playing: false, at: 20, rate: 1, duration: 100 });
  await until(() => ra.media.get(id).at === 20);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(rb.media.get(id).at, 20);
  rb.go(id, "https://video.example/2");
  await until(() => urls(ra)[0].endsWith("/2"));
  assert.equal(ra.mediaFor(id), null, "another page, another video");
});

test("where the video is", () => {
  const m = { playing: true, at: 60, rate: 1.5, since: 1000 };
  assert.equal(playhead(m, 11_000), 75);
  assert.equal(playhead({ ...m, playing: false }, 11_000), 60);
});

test("on my own: nothing I do is sent, and pointers don't reach me", async (t) => {
  const { people: [a, b], g } = await gangOf("A", "B");
  const [ra, rb] = [await room(t, a, g), await room(t, b, g)], id = ra.share("https://video.example/1"), seen = [];
  await until(() => rb.open.length === 1);
  rb.addEventListener("point", (e) => seen.push(e.detail));
  rb.look(id); ra.look(id);
  await until(() => ra.with(id).length === 1);
  ra.point(id, { spot: { path: "#x", x: 0.5, y: 0.5, px: 0.1, py: 0.1 }, down: true });
  await until(() => seen.length === 1);
  rb.setTogether(false);
  rb.go(id, "https://video.example/9");
  rb.play(id, { playing: true, at: 1, rate: 1 });
  ra.point(id, { spot: { path: "#x", x: 0.5, y: 0.5, px: 0.1, py: 0.1 }, down: true });
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual([urls(ra)[0], ra.media.size, seen.length], ["https://video.example/1", 0, 1]);
});

test("the server only passes on ciphertext, and someone outside the chat can't read it", async (t) => {
  const { server, people: [a, b], g } = await gangOf("A", "B"), passed = [];
  const out = await person(server, "Outsider");
  await out.unlock();
  const ear = server.client(out.me).channel(`room:${g.id}:live`);
  ear.on("broadcast", { event: "room" }, (m) => passed.push(m.payload)).subscribe();
  const [ra, rb] = [await room(t, a, g), await room(t, b, g)];
  ra.share("https://video.example/secret-title", "Secret");
  await until(() => rb.open.length === 1);
  assert.ok(passed.length);
  assert.ok(passed.every((p) => Object.keys(p).sort().join() === "c,e") && !JSON.stringify(passed).includes("video.example"));
  assert.equal(await out.epochKey(g.id, passed[0].e), null);
});

test("nonsense from someone in the chat does no harm", async (t) => {
  const { people: [a, b], g } = await gangOf("A", "B");
  const [ra, rb] = [await room(t, a, g), await room(t, b, g)], now = Date.now();
  const tab = (id, url, v = [now, "z"]) => ({ id, url, title: "x", by: "B", made: now, gone: false, v });
  await rb.send({ t: "set", tabs: [tab("1", "javascript:alert(1)"), tab("2", "http://x.com/"), tab("3", "https://ok.example/", [now + 1e9, "z"]), tab({}, "https://ok.example/"), null, 7, tab("5", "https://fine.example/")],
    media: [{ id: "5", url: "https://fine.example/", playing: true, at: NaN, v: [now, "z"] }, { id: "nope", url: "https://fine.example/", at: 1, since: now, v: [now, "z"] }] });
  await rb.send({ t: "set", tabs: "x", media: 3 });
  await rb.send({ t: "point", id: "5", spot: "x", view: 9 });
  await until(() => ra.open.length === 1);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual([urls(ra), ra.media.size], [["https://fine.example/"], 0]);
  await rb.send({ t: "set", tabs: Array.from({ length: 50 }, (_, i) => tab("t" + i, `https://many.example/${i}`)) });
  await until(() => ra.open.length === 10);
});

test("leaving is noticed, and a slow clock is corrected", async (t) => {
  const { server, people: [a, b], g } = await gangOf("A", "B");
  const [ra, rb] = [await room(t, a, g), await room(t, b, g)];
  await until(() => ra.people.size === 1);
  rb.leave();
  await until(() => ra.people.size === 0);
  a.db.rpc = async () => ({ data: Date.now() + 7000, error: null });
  assert.ok(Math.abs(await a.clockOffset() - 7000) < 50);
  assert.ok(server);
});
