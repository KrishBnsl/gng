// The files themselves: what the page loads, and what it isn't allowed to do.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ICONS } from "../js/icons.js";

const web = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(join(web, p), "utf8");
const page = read("index.html");
const scripts = readdirSync(join(web, "js")).filter((f) => f.endsWith(".js"));
const source = scripts.filter((f) => f !== "icons.js").map((f) => read("js/" + f)).join("\n");

test("everything the page and modules load exists", () => {
  const local = [...page.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]).filter((u) => !/^https?:/.test(u));
  assert.ok(local.length >= 5);
  for (const u of local) assert.ok(existsSync(join(web, u)), u);
  for (const f of scripts) for (const [, u] of read("js/" + f).matchAll(/(?:from|import)\s*\(?"(\.[^"]+)"/g)) assert.ok(existsSync(join(web, "js", u)), `${f}: ${u}`);
  const manifest = JSON.parse(read("manifest.webmanifest"));
  for (const i of manifest.icons) assert.ok(existsSync(join(web, i.src)));
  for (const [, u] of read("css/app.css").matchAll(/url\("([^"]+)"\)/g)) assert.ok(existsSync(join(web, "css", u)), u);
});

test("only our own scripts can run on the page that holds the keys", () => {
  const csp = Object.fromEntries(/Content-Security-Policy" content="([^"]+)"/.exec(page)[1].split(";").map((d) => { const [k, ...v] = d.trim().split(" "); return [k, v.join(" ")]; }));
  assert.equal(csp["default-src"], "'none'");
  assert.equal(csp["script-src"], "'self'");
  assert.equal(csp["style-src"], "'self'");
  assert.equal(csp["base-uri"], "'none'");
  assert.ok(!/<script(?![^>]*src=)/.test(page) && !/\son\w+=/.test(page) && !/\sstyle=/.test(page), "nothing inline");
  assert.ok(!/<(script|link)[^>]+https?:/.test(page), "nothing from elsewhere");
  assert.match(page, /name="referrer" content="no-referrer"/);
});

test("text from people never becomes HTML", () => {
  assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/);
});

test("no project is connected in git", () => {
  assert.match(read("js/config.js"), /SUPABASE_URL = "";\n.*SUPABASE_ANON_KEY = "";\n[^]*GIPHY_KEY = "";/);
});

test("every icon used was exported", () => {
  const used = [...source.matchAll(/\b(?:icon|iconButton)\("(\w+)"/g)].map((m) => m[1]);
  const listed = [...source.matchAll(/\["([a-z]+(?:_[a-z]+)*)", (?:"|pinned \?)[^\]]*?, (?:\(|async)/g)].map((m) => m[1]);
  assert.ok(used.length > 30 && listed.length > 8);
  for (const name of [...used, ...listed]) assert.ok(ICONS[name], name);
  const kotlin = read("js/main.js").match(/const names = \[([^\]]+)\]/)[1].match(/\w+/g);
  for (const name of kotlin) assert.ok(ICONS[name], name);
});

test("publishing fills in the project and leaves the tests out", () => {
  const flow = readFileSync(join(web, "../.github/workflows/pages.yml"), "utf8");
  const step = /Connect it to Supabase[\s\S]*?run: \|\n([\s\S]*?)\n      - /.exec(flow)[1].replace(/^ {10}/gm, "");
  const dir = mkdtempSync(join(tmpdir(), "gng-pages-"));
  try {
    cpSync(web, join(dir, "web"), { recursive: true });
    const run = spawnSync("bash", ["-e", "-c", step], { cwd: dir, env: { ...process.env, SUPABASE_URL: "https://x.supabase.co", SUPABASE_ANON_KEY: 'a"b', GIPHY_KEY: "g" }, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(readFileSync(join(dir, "web/js/config.js"), "utf8"), 'export const SUPABASE_URL = "https://x.supabase.co";\nexport const SUPABASE_ANON_KEY = "a\\"b";\nexport const GIPHY_KEY = "g";\n');
    assert.ok(!existsSync(join(dir, "web/test")));
  } finally {
    rmSync(dir, { recursive: true });
  }
});
