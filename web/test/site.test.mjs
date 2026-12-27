// The files themselves: what the page loads, and what it isn't allowed to do.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ICONS } from "../js/icons.js";
import { FOOD_ICONS, GANG_ICONS, SPOT_ICONS } from "../js/picks.js";

const web = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(join(web, p), "utf8");
const light = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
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
  // The choices for gangs, spots and food are the app's.
  const kotlin = readFileSync(join(web, "../app/src/main/kotlin/com/gng/app/ui/icons/IconChoices.kt"), "utf8");
  for (const [set, list] of [["GroupIcons", GANG_ICONS], ["ZoneIcons", SPOT_ICONS], ["FoodIcons", FOOD_ICONS]]) {
    const keys = [...new RegExp(`val ${set} = [\\s\\S]*?fallbackKey`).exec(kotlin)[0].matchAll(/IconChoice\("(\w+)"/g)].map((m) => m[1]);
    assert.deepEqual(list.map(([key]) => key), keys, set);
    for (const key of keys) assert.ok(ICONS[key], key);
  }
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

test("every theme colour can be read, by day and at night", () => {
  const css = read("css/app.css");
  const blocks = { blue: /:root \{([\s\S]*?)\n\}/.exec(css)[1], ...Object.fromEntries([...css.matchAll(/:root\[data-accent="(\w+)"\], [^{]*\{([^}]*)\}/g)].map((m) => [m[1], m[2]])) };
  assert.deepEqual(Object.keys(blocks), ["blue", "green", "purple", "orange", "pink"]);
  for (const [name, block] of Object.entries(blocks)) {
    const pair = (v) => new RegExp(`--${v}: light-dark\\((#\\w{6}), (#\\w{6})\\)`).exec(block).slice(1);
    for (const mode of [0, 1]) {
      const [accent, on, mine, tint] = ["accent", "on-accent", "mine", "tint"].map((v) => pair(v)[mode]), page = ["#ffffff", "#121010"][mode];
      for (const [what, a, b] of [["button", accent, on], ["my bubble", mine, "#ffffff"], ["link", accent, page], ["tinted", accent, tint]]) assert.ok(contrast(a, b) >= 4.5, `${name} ${what} ${mode ? "dark" : "light"}: ${contrast(a, b).toFixed(2)}`);
    }
  }
});

test("every chat colour is readable, both ways round", () => {
  const all = [...read("css/tide.css").matchAll(/\.tide(\d) \{ --g: (#\w{6}); --gi: (#\w{6}); \}/g)];
  assert.equal(all.length, 8);
  for (const [, n, a, b] of all) assert.ok(contrast(a, b) >= 4.5, `tide${n}: ${contrast(a, b).toFixed(2)}`);
});
