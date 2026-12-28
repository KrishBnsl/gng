// Runs the real site in a headless Chrome, with a made-up server behind it. No packages needed.
// Chrome is found in the usual places; set CHROME to use another one.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, posix } from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("../..", import.meta.url));
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".ttf": "font/ttf", ".webmanifest": "application/manifest+json" };
const CHROME = [process.env.CHROME, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"].find((p) => p && existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let base, http, chrome, profile, ws, nextId = 0;
const waiting = new Map(), sessions = new Map();

/** Serves web/, with [connected] standing in for a configured project (see world.js). */
function serve(req, res) {
  const url = new URL(req.url, "http://x");
  let path = posix.normalize(decodeURIComponent(url.pathname));
  const connected = !/(^|; )unconfigured=1/.test(req.headers.cookie ?? "");
  if (path.endsWith("/")) path += "index.html";
  let body;
  try { body = readFileSync(join(web, path)); } catch { res.writeHead(404).end(); return; }
  if (connected && path === "/index.html") body = String(body).replace('<script type="module"', '<script type="module" src="test/browser/world.js"></script>\n  $&');
  if (connected && path === "/js/config.js") body = `export const SUPABASE_URL = "https://test.invalid"; export const SUPABASE_ANON_KEY = "x"; export const GIPHY_KEY = "${/(^|; )giphy=1/.test(req.headers.cookie ?? "") ? "k" : ""}";`;
  if (connected && path === "/vendor/supabase.js") body = "globalThis.supabase = { createClient: () => T.client };";
  res.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
}

function send(method, params = {}, sessionId) {
  return new Promise((ok, no) => {
    const id = ++nextId;
    waiting.set(id, (m) => (m.error ? no(new Error(`${method}: ${m.error.message}`)) : ok(m.result)));
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
}

before(async () => {
  if (!CHROME) throw new Error("These tests need Google Chrome (or set CHROME to its path)");
  http = createServer(serve).listen(0, "127.0.0.1");
  await new Promise((r) => http.once("listening", r));
  base = `http://localhost:${http.address().port}/`;
  profile = mkdtempSync(join(tmpdir(), "gng-chrome-"));
  chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", "--user-data-dir=" + profile, "--no-first-run", "--no-default-browser-check", "--mute-audio",
    "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream=device-count=2", "--autoplay-policy=no-user-gesture-required",
    // A mouse, even on a machine without one (like GitHub's): otherwise the site acts as on a phone. Tests of phones emulate touch.
    "--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4",
    ...(process.env.CI ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore" });
  const portFile = join(profile, "DevToolsActivePort");
  for (let i = 0; i < 150 && !(existsSync(portFile) && readFileSync(portFile, "utf8").includes("\n/")); i++) await sleep(100);
  const [port, path] = readFileSync(portFile, "utf8").split("\n");
  ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); } else sessions.get(m.sessionId)?.(m);
  };
});
after(async () => {
  ws?.close();
  if (chrome) { const gone = new Promise((r) => chrome.once("exit", r)); chrome.kill(); await gone; }
  http?.closeAllConnections();
  http?.close();
  // On Windows, Chrome can hold on to its files a little longer. A folder left among the temporary files is no failed test.
  try { if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (e) { console.warn("left behind:", profile, e.code); }
});

/** Finds things the way a person would: visible, by what they say. Runs in the page. */
function helpers() {
  globalThis.$t = (sel, says) => [...document.querySelectorAll(sel)].findLast((e) => e.checkVisibility() && (says == null || (e.textContent + " " + (e.ariaLabel ?? "")).includes(says)));
}

class Page {
  constructor(context, session) { Object.assign(this, { context, session, problems: [], expected: [] }); }
  cdp(method, params) { return send(method, params, this.session); }
  /** Runs [fn] in the page and returns its result. It can't see variables from here: pass them as [args]. */
  async run(fn, ...args) {
    const r = await this.cdp("Runtime.evaluate", { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }
  async until(fn, ...args) {
    let last;
    for (const end = Date.now() + 8000; Date.now() < end; await sleep(40)) {
      try { last = await this.run(fn, ...args); if (last) return last; } catch (e) { last = e.message; }
    }
    throw new Error(`Waited in vain for ${fn} ${JSON.stringify(args)} (last: ${JSON.stringify(last)})\nOn screen: ${(await this.run(() => document.body.innerText)).slice(-700)}`);
  }
  see(sel, says) { return this.until((s, t) => !!$t(s, t), sel, says); }
  gone(sel, says) { return this.until((s, t) => !$t(s, t), sel, says); }
  text(sel) { return this.run((s) => $t(s)?.textContent ?? null, sel); }
  texts(sel) { return this.run((s) => [...document.querySelectorAll(s)].filter((e) => e.checkVisibility()).map((e) => e.textContent), sel); }
  /** A real click in the middle of it, which fails if something else is on top. */
  async click(sel, says, { button = "left" } = {}) {
    await this.see(sel, says);
    const at = await this.until((s, t) => {
      const e = $t(s, t);
      if (e.disabled) return null;
      e.scrollIntoView({ block: "nearest", inline: "nearest" });
      const b = e.getBoundingClientRect(), x = b.x + b.width / 2, y = b.y + b.height / 2, hit = document.elementFromPoint(x, y);
      return hit && (e.contains(hit) || hit.contains(e)) ? { x, y } : null;
    }, sel, says);
    await this.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
    for (const type of ["mousePressed", "mouseReleased"]) await this.cdp("Input.dispatchMouseEvent", { type, ...at, button, clickCount: 1 });
  }
  /** Once nothing slides any more: a click goes where things are, not where they're going. */
  still() { return this.until(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect.getTiming().iterations === Infinity)); }
  /** Something behind the + at the top of the chat. */
  async tool(name) {
    if (!await this.run(() => !!$t(".hub.shown"))) await this.click(".more-tools");
    await this.still();
    await this.click(".hub .tile-button", name);
  }
  async type(text, sel) {
    if (sel) await this.run((s) => { $t(s).focus(); }, sel);
    await this.cdp("Input.insertText", { text });
  }
  async fill(sel, text) { await this.see(sel); await this.run((s) => { const e = $t(s); e.focus(); e.select?.(); }, sel); await this.type(text); }
  async key(key, { shift = false } = {}) {
    const code = { Enter: 13, Escape: 27, ArrowUp: 38, ArrowDown: 40, Tab: 9 }[key];
    const common = { key, code: key, windowsVirtualKeyCode: code, modifiers: shift ? 8 : 0 };
    await this.cdp("Input.dispatchKeyEvent", { type: "keyDown", ...common, ...(key === "Enter" && { text: "\r" }) });
    await this.cdp("Input.dispatchKeyEvent", { type: "keyUp", ...common });
  }
  async go(path = "") {
    await this.cdp("Page.navigate", { url: base + path });
    await this.until((want) => document.readyState === "complete" && location.href.startsWith(want.split("#")[0]), base + path);
  }
  async reload() {
    await this.run(() => { globalThis.old = true; });
    await this.cdp("Page.reload");
    await this.until(() => !globalThis.old && document.readyState === "complete");
  }
  async size(width, height, touch = false) {
    await this.cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: touch });
    await this.cdp("Emulation.setTouchEmulationEnabled", { enabled: touch });
  }
  dark(on) { return this.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: on ? "dark" : "light" }] }); }
  /** Before any of the page's own scripts. */
  early(fn) { return this.cdp("Page.addScriptToEvaluateOnNewDocument", { source: `(${fn})()` }); }
  unconfigured() { return this.cdp("Network.setCookie", { name: "unconfigured", value: "1", url: base }); }
  /** With a GIPHY key. The test has to answer for GIPHY itself. */
  giphy() { return this.cdp("Network.setCookie", { name: "giphy", value: "1", url: base }); }
  /** Errors in the console fail a test, unless they're [pattern]. */
  expect(pattern) { this.expected.push(pattern); }

  // --- gng ---
  /** The world in world.js, me signed in, and the app open. Optionally in the chat called [chat]. */
  async start(chat, seed = {}) {
    await this.go();
    await this.run((s) => T.seed(s), seed);
    await this.reload();
    await this.see(".chat-row, .chat-list .empty");
    if (chat) await this.open(chat);
  }
  async open(chat) { await this.click(".chat-row", chat); await this.see(".chat-title", chat); await this.until(() => !$t(".note", "Loading messages")); await this.still(); }
  /** Someone else writes something. */
  says(who, text, chat = "Chai Club") { return this.run((w, t, c) => T.says(w, t, c), who, text, chat); }
  async write(text) { await this.see(".composer textarea"); await this.type(text, ".composer textarea"); await this.key("Enter"); }
}

/** A test with a page of its own: nothing stored carries over from another test. */
export function inBrowser(name, fn) {
  test(name, { timeout: 45_000 }, async (t) => {
    const { browserContextId } = await send("Target.createBrowserContext");
    const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId, width: 1280, height: 800 });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const page = new Page(browserContextId, sessionId);
    sessions.set(sessionId, ({ method, params }) => {
      if (method === "Runtime.exceptionThrown") page.problems.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
      if (method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(params.type)) page.problems.push(params.args.map((a) => a.description ?? a.value).join(" "));
      if (method === "Log.entryAdded" && params.entry.level === "error") page.problems.push(`${params.entry.text} ${params.entry.url ?? ""}`);
    });
    try {
      for (const d of ["Runtime", "Log", "Page", "Network"]) await page.cdp(d + ".enable");
      await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
      await page.early(helpers);
      await page.size(1280, 800);
      await page.dark(false);
      await fn(page, t);
      const bad = page.problems.filter((x) => !page.expected.some((p) => p.test(x)));
      if (bad.length) throw new Error("In the console:\n" + bad.join("\n"));
    } finally {
      sessions.delete(sessionId);
      await send("Target.disposeBrowserContext", { browserContextId });
    }
  });
}
export { sleep };
