// The real extension in a real Chrome: gng in one tab, made-up sites in others, and a friend's browser standing in
// inside gng's page. Needs Chrome (or CHROME) and openssl. Nothing leaves this computer.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL("..", import.meta.url)), web = join(here, "../web");
const CHROME = [process.env.CHROME, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((p) => p && existsSync(p));
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- the sites -----------------------------------------------------------------------------------------------------------

/** Ten minutes of silence, a play button, a way to skip, and links. */
const VIDEO = `<!doctype html><meta property="og:title" content="A long film"><title>me@private.example - Film</title><style>body{margin:0;height:3000px}video{width:900px;height:400px;background:#000;display:block}button,a{font-size:24px;padding:10px}</style>
<video id=v></video><button id=toggle>toggle</button><button id=skip>skip</button><a id=next href="/watch?v=next">next</a><a id=login href="/login">log in</a><button id=spa>spa</button><script>
const n=8000*600,b=new Uint8Array(44+n).fill(128),d=new DataView(b.buffer),s=(a,t)=>[...t].forEach((c,i)=>d.setUint8(a+i,c.charCodeAt(0)));
s(0,"RIFF");d.setUint32(4,36+n,true);s(8,"WAVEfmt ");d.setUint32(16,16,true);d.setUint16(20,1,true);d.setUint16(22,1,true);d.setUint32(24,8000,true);d.setUint32(28,8000,true);d.setUint16(32,1,true);d.setUint16(34,8,true);s(36,"data");d.setUint32(40,n,true);
v.src=URL.createObjectURL(new Blob([b],{type:"audio/wav"}));
toggle.onclick=()=>v.paused?v.play():v.pause();skip.onclick=()=>{v.currentTime=300};spa.onclick=()=>history.pushState(null,"","/watch?v=spa");</script>`;
const SITES = {
  "video.test": (url) => (url.pathname === "/login" ? "<!doctype html><title>Log in</title><h1>Log in</h1>" : VIDEO),
  // Sends every visitor on to a page of their own.
  "geo.test": (url) => (url.pathname === "/" ? "<!doctype html><script>setTimeout(()=>location.replace('/visitor-'+Math.random().toString(36).slice(2)),50)</script>" : "<!doctype html><h1>here</h1>"),
  "frame.test": () => `<!doctype html><h1>player inside</h1><iframe src="https://video.test/watch?v=inner" allow="autoplay" width=1000 height=600></iframe>`,
  // A strict site: no scripts or styles but its own.
  "strict.test": () => "<!doctype html><h1 id=title>strict</h1>",
};
function serve(req, res) {
  const url = new URL(req.url, "https://" + req.headers.host), site = SITES[url.hostname];
  if (site) return res.writeHead(200, { "content-type": "text/html", ...(url.hostname === "strict.test" && { "content-security-policy": "default-src 'none'", "x-frame-options": "DENY" }) }).end(site(url));
  let path = normalize(url.pathname);
  if (path.endsWith("/")) path += "index.html";
  let body;
  try { body = readFileSync(join(web, path)); } catch { return res.writeHead(404).end(); }
  if (path === "/index.html") body = String(body).replace('<script type="module"', '<script type="module" src="test/browser/world.js"></script>\n  $&');
  if (path === "/js/config.js") body = 'export const SUPABASE_URL = "https://test.invalid"; export const SUPABASE_ANON_KEY = "x"; export const GIPHY_KEY = "";';
  if (path === "/vendor/supabase.js") body = "globalThis.supabase = { createClient: () => T.client };";
  res.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
}

// --- Chrome, over a pipe: the only way it takes an extension from a script -------------------------------------------------------

let chrome, http, dir, extension, nextId = 0;
const waiting = new Map();
function send(method, params = {}, sessionId) {
  return new Promise((ok, no) => {
    const id = ++nextId;
    waiting.set(id, (m) => (m.error ? no(new Error(`${method}: ${m.error.message}`)) : ok(m.result)));
    chrome.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0");
  });
}
class Tab {
  constructor(targetId, session) { Object.assign(this, { targetId, session }); }
  async run(fn, ...args) {
    const r = await send("Runtime.evaluate", { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true, userGesture: true }, this.session);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }
  async until(fn, ...args) {
    let last;
    for (const end = Date.now() + 10_000; Date.now() < end; await sleep(60)) try { last = await this.run(fn, ...args); if (last) return last; } catch (e) { last = e.message; }
    throw new Error(`Waited in vain for ${fn} ${JSON.stringify(args)} (last: ${JSON.stringify(last)})`);
  }
  async mouse(type, x, y) { await send("Input.dispatchMouseEvent", { type, x, y, ...(type !== "mouseMoved" && { button: "left", clickCount: 1 }) }, this.session); }
  async click(sel) {
    const [x, y] = await this.until((s) => { const e = document.querySelector(s), b = e?.getBoundingClientRect(); return b?.width ? [b.x + b.width / 2, b.y + b.height / 2] : null; }, sel);
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await this.mouse(type, x, y);
  }
}
const pages = async () => (await send("Target.getTargets")).targetInfos.filter((t) => t.type === "page");
async function attach(targetId) { return new Tab(targetId, (await send("Target.attachToTarget", { targetId, flatten: true })).sessionId); }
async function tabAt(part) {
  for (const end = Date.now() + 10_000; Date.now() < end; await sleep(60)) { const t = (await pages()).find((x) => x.url.includes(part)); if (t) return attach(t.targetId); }
  throw new Error(`No tab at ${part}. Open: ${(await pages()).map((t) => t.url).join(", ")}`);
}

let gng;
before(async () => {
  dir = mkdtempSync(join(tmpdir(), "gng-extension-"));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=gng.test", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")], { stdio: "ignore" });
  http = createServer({ key: readFileSync(join(dir, "key.pem")), cert: readFileSync(join(dir, "cert.pem")) }, serve).listen(0, "127.0.0.1");
  await new Promise((r) => http.once("listening", r));
  // The same extension, for gng at another address.
  cpSync(here, join(dir, "extension"), { recursive: true, filter: (f) => !f.endsWith("/test") });
  const file = join(dir, "extension/manifest.json"), manifest = JSON.parse(readFileSync(file, "utf8"));
  manifest.content_scripts[0].matches = ["https://gng.test/*"];
  writeFileSync(file, JSON.stringify(manifest));
  chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-pipe", "--enable-unsafe-extension-debugging", "--user-data-dir=" + join(dir, "profile"), "--no-first-run", "--no-default-browser-check", "--mute-audio", "--window-size=1280,800",
    "--ignore-certificate-errors", `--host-resolver-rules=MAP *.test 127.0.0.1:${http.address().port}`, "--autoplay-policy=no-user-gesture-required", ...(process.env.CI ? ["--no-sandbox"] : []), "about:blank"], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  let left = "";
  chrome.stdio[4].setEncoding("utf8").on("data", (d) => {
    const all = (left + d).split("\0");
    left = all.pop();
    for (const m of all.map((x) => JSON.parse(x))) if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); }
  });
  extension = (await send("Extensions.loadUnpacked", { path: join(dir, "extension") })).id;
});
after(async () => {
  if (chrome) { const gone = new Promise((r) => chrome.once("exit", r)); chrome.kill(); await gone; }
  http?.closeAllConnections();
  http?.close();
  if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** gng with Asha in the Chai Club's room, me too, and [url] open for everyone. */
async function together(url) {
  for (const t of await pages()) if (!t.url.startsWith("about:")) await send("Target.closeTarget", { targetId: t.targetId });
  const { targetId } = await send("Target.createTarget", { url: "https://gng.test/" });
  gng = await attach(targetId);
  await gng.until(() => document.readyState === "complete" && globalThis.T);
  await gng.run(async () => { sessionStorage.clear(); await T.seed(); location.reload(); });
  await gng.until(() => [...document.querySelectorAll(".chat-row")].find((e) => e.textContent.includes("Chai Club"))?.click() ?? location.hash.startsWith("#c="));
  await gng.until(() => !document.querySelector(".note.loading") && document.querySelector(".chat-title")?.textContent.includes("Chai Club"));
  await gng.run(async () => {
    const { Room } = await import("./js/room.js"), b = await T.friend("Asha Rao");
    globalThis.asha = new Room(b, T.chat("Chai Club").id);
    globalThis.points = [];
    asha.addEventListener("point", (e) => points.push(e.detail));
    await asha.join();
  });
  await gng.click(".chat-head [aria-label='Browse together']");
  await gng.until(() => asha.people.size === 1 && !document.querySelector(".room p"));
  if (!url) return null;
  await gng.run((u) => { globalThis.id = asha.share(u); asha.look(id); }, url);
  return tabAt(url.replace("https://", ""));
}
const active = async (tab) => tab.run(() => document.visibilityState === "visible");

test("a friend opens a video: it opens here too, and we stay on the same second", { timeout: 60_000 }, async () => {
  const tab = await together("https://video.test/watch?v=1");
  assert.ok(await active(tab), "it comes to the front, as I was looking at gng");
  await gng.until(() => [...asha.people.values()][0]?.here === id);
  await tab.until(() => v.readyState >= 3);
  await gng.run(() => { asha.play(id, { playing: true, at: 100, rate: 1, duration: 600 }); });
  await tab.until(() => !v.paused && v.currentTime > 100);
  await sleep(2500);
  const apart = async () => { const [a, b] = await Promise.all([tab.run(() => [v.currentTime, Date.now()]), gng.run(() => { const m = asha.mediaFor(id); return [m.at + (Date.now() - m.since) / 1000, Date.now()]; })]); return Math.abs(a[0] - b[0] - (a[1] - b[1]) / 1000); };
  const far = await apart();
  assert.ok(far < 0.15, `${far.toFixed(3)} s apart`);
  // Mine fell behind a little: it catches up without a jump.
  await tab.run(() => { v.currentTime -= 1; });
  await tab.until(() => v.playbackRate > 1.01);
  await tab.until(() => v.playbackRate === 1);
  assert.ok(await apart() < 0.15);
  // I pause and skip, with real clicks.
  await tab.click("#toggle");
  await gng.until(() => asha.mediaFor(id).playing === false);
  await tab.click("#skip");
  await gng.until(() => Math.abs(asha.mediaFor(id).at - 300) < 1);
  await tab.click("#toggle");
  await gng.until(() => asha.mediaFor(id).playing === true);
  // They pause.
  await gng.run(() => { asha.play(id, { playing: false, at: 42, rate: 1, duration: 600 }); });
  await tab.until(() => v.paused && Math.abs(v.currentTime - 42) < 0.5);
  // The page's name for others is what it gives to links, not its title.
  assert.equal(await gng.run(() => asha.tabs.get(id).title.includes("private")), false);
});

test("going to another page takes everyone along: a click, theirs, and inside the page", { timeout: 60_000 }, async () => {
  const tab = await together("https://video.test/watch?v=1");
  await tab.until(() => v.readyState >= 3);
  await sleep(400);
  await tab.click("#next");
  await gng.until(() => asha.tabs.get(id).url.endsWith("v=next"));
  await gng.run(() => { asha.go(id, "https://video.test/watch?v=theirs"); });
  await tab.until(() => location.search === "?v=theirs" && v.readyState >= 3);
  await sleep(400);
  await tab.click("#spa");
  await gng.until(() => asha.tabs.get(id).url.endsWith("v=spa"));
  // Logging in is only for me, and what the others do in the meantime doesn't matter here.
  await tab.click("#login");
  await tab.until(() => location.pathname === "/login");
  await sleep(500);
  assert.ok(await gng.run(() => asha.tabs.get(id).url.endsWith("v=spa")));
  assert.equal((await pages()).filter((t) => t.url.includes("video.test")).length, 1);
});

test("a site that sends everyone somewhere else doesn't start a chase", { timeout: 60_000 }, async () => {
  const tab = await together("https://geo.test/");
  await tab.until(() => location.pathname.startsWith("/visitor-"));
  await sleep(800);
  assert.equal(await gng.run(() => asha.tabs.get(id).url), "https://geo.test/");
});

test("a video in a frame, and pointers on a strict site", { timeout: 60_000 }, async () => {
  await together("https://frame.test/");
  await sleep(1500);
  await gng.run(() => { asha.play(id, { playing: true, at: 50, rate: 1, duration: 600 }); });
  const inner = async () => {
    const t = (await send("Target.getTargets")).targetInfos.find((x) => x.type === "iframe" && x.url.includes("video.test"));
    return t && (await attach(t.targetId)).run(() => !v.paused && v.currentTime > 50);
  };
  let plays = false;
  for (let i = 0; i < 80 && !(plays = await inner().catch(() => false)); i++) await sleep(100);
  assert.ok(plays);

  const strict = await together("https://strict.test/");
  await gng.until(() => [...asha.people.values()][0]?.here === id);
  await strict.until(() => document.querySelector("#title"));
  await sleep(300);
  const [x, y] = await strict.run(() => { const b = title.getBoundingClientRect(); return [b.x + b.width / 4, b.y + b.height / 2]; });
  await strict.mouse("mouseMoved", x, y);
  const spot = await gng.until(() => points.at(-1)?.spot);
  assert.equal(spot.path, "#title");
  assert.ok(Math.abs(spot.x - 0.25) < 0.02);
  assert.equal(await strict.run(() => document.documentElement.lastElementChild.localName), "body");
  await gng.run(() => { asha.point(id, { spot: { path: "#title", x: 0.5, y: 0.5, px: 0, py: 0 }, down: true }); });
  await strict.until(() => document.documentElement.lastElementChild.localName === "div" && !document.documentElement.lastElementChild.shadowRoot);
  // Leaving takes everything of ours off the page again, which itself stays.
  await gng.run(() => { [...document.querySelectorAll(".room .text")].find((b) => b.textContent === "Leave").click(); });
  await strict.until(() => document.documentElement.lastElementChild.localName === "body");
});

test("the side panel: who's here, what's open, and the chat, without the site knowing", { timeout: 60_000 }, async () => {
  await together("https://video.test/watch?v=1");
  const { targetId } = await send("Target.createTarget", { url: `chrome-extension://${extension}/panel.html` }), panel = await attach(targetId);
  await panel.until(() => document.querySelector("h1")?.textContent === "Chai Club" && document.body.innerText.includes("welcome everyone"));
  assert.deepEqual(await panel.run(() => [...document.querySelectorAll(".row strong")].map((e) => e.textContent)), ["video.test", "Asha"]);
  assert.doesNotMatch(await panel.run(() => document.body.innerText), /false|null|undefined|\[object/);
  await panel.run(() => { document.querySelector("form input").value = "from the panel"; document.querySelector("form").requestSubmit(); });
  await gng.until(() => T.seenBy("Asha", "Chai Club").then((all) => all.includes("from the panel")));
  await panel.until(() => document.querySelector(".log .mine")?.textContent.includes("from the panel"));
  await gng.run(() => T.says("Asha", "nice one", "Chai Club"));
  await panel.until(() => document.querySelector(".log").textContent.includes("nice one"));
  await panel.run(() => { [...document.querySelectorAll("button")].find((b) => b.textContent === "Go off on my own").click(); });
  await panel.until(() => document.body.innerText.includes("You're on your own"));
  await gng.run(() => { asha.go(id, "https://video.test/watch?v=2"); });
  await sleep(500);
  assert.ok((await pages()).some((t) => t.url.endsWith("v=1")), "nothing moves me");
  await panel.run(() => { [...document.querySelectorAll("button")].find((b) => b.textContent === "Back to the others").click(); });
  await tabAt("video.test/watch?v=2");
  await send("Target.closeTarget", { targetId: gng.targetId });
  await panel.until(() => document.body.innerText.includes("You're not in a room"));
});
