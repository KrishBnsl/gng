// What the phone app has too: chat list options, settings, reactions, stickers, switching cameras.
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { inBrowser } from "./driver.mjs";

const C = "Chai Club";
const choose = (p, sel, name = "me.png", w = 900, h = 300) => p.run(async (s, n, a, b) => {
  const c = Object.assign(document.createElement("canvas"), { width: a, height: b }), d = new DataTransfer();
  c.getContext("2d").fillRect(0, 0, a, b);
  d.items.add(new File([await new Promise((r) => c.toBlob(r))], n, { type: "image/png" }));
  const i = document.querySelector(s); i.files = d.files; i.dispatchEvent(new Event("change"));
}, sel, name, w, h);
const close = (p) => p.click(".sheet [aria-label=Close]");

inBrowser("the chat list: filters, pinning, marking as read, and joining a call", async (p) => {
  await p.start();
  const names = () => p.texts(".chat-row strong");
  await p.see(".filters button", "Unread 2");
  await p.click(".filters button", "Gangs"); await p.gone(".chat-row", "Bilal Khan"); await p.see(".chat-row", C);
  await p.click(".filters button", "DMs"); await p.gone(".chat-row", C);
  await p.click(".filters button", "All"); await p.see(".chat-row", C);
  assert.deepEqual(await names(), ["Bilal Khan", C]);
  await p.click(".chat-row", C, { button: "right" }); await p.click(".menu button", "Pin to top");
  await p.until((c) => document.querySelector(".chat-row strong").textContent === c, C);
  await p.reload(); await p.see(".chat-row [aria-label=Pinned]");
  assert.deepEqual(await names(), [C, "Bilal Khan"], "still pinned");
  await p.click(".chat-row", "Bilal Khan", { button: "right" }); await p.click(".menu button", "Mark as read");
  await p.see(".filters button", "Unread 1");
  assert.ok(await p.run(() => { const g = T.chat("Bilal"); return T.server.table("read_states").find((r) => r.group_id === g.id && r.user_id === "me-id").read_id >= T.server.table("messages").filter((m) => m.group_id === g.id).at(-1).id; }));
  await p.click(".chat-row", C, { button: "right" }); await p.click(".menu button", "Mute"); await p.click(".menu button", "For a week"); await p.see(".chat-row [aria-label=Muted]");
  await p.run(async (c) => { await (await T.friend("Asha Rao")).startCall(T.chat(c).id, false); }, C);
  await p.click(".join", "Join"); await p.see(".call header", C); await p.gone(".join");
  await p.click(".call [aria-label='Hang up']");
});

inBrowser("theme colours, kept from the first moment", async (p) => {
  await p.start(); await p.click(".my-button");
  await p.click(".accents [aria-label=Green]"); await close(p);
  const accent = () => p.run(() => getComputedStyle(document.querySelector(".mark")).color);
  assert.equal(await accent(), "rgb(0, 116, 90)");
  await p.reload(); await p.see(".chat-row");
  assert.equal(await accent(), "rgb(0, 116, 90)");
});

inBrowser("notifications without the message, and reminders once each", async (p) => {
  await p.early(() => { globalThis.shown = []; globalThis.Notification = class { static permission = "granted"; static requestPermission = async () => "granted"; constructor(title, o) { shown.push([title, o.body]); } close() {} }; });
  await p.start();
  await p.run(async (c) => {
    const { be } = { be: await T.friend("Asha Rao") }, g = T.chat(c).id;
    await be.addPlan({ group_id: g, kind: "snacks", title: "Chai", place: "Nescafe", starts_at: new Date(Date.now() + 10 * 60_000 - 5000).toISOString() });
    const plan = T.server.table("plans")[0]; plan.created_at = "2020-01-01T00:00:00Z";
    T.server.write("plan_rsvps", { plan_id: plan.id, group_id: g, user_id: "me-id", answer: "in" }, "me-id", true);
    localStorage.setItem("gng:settings", JSON.stringify({ notify: true, previews: false }));
  }, C);
  await p.reload(); await p.see(".chat-row");
  assert.deepEqual(await p.until(() => shown.length && shown), [["Snacks in 10 min", "Chai at Nescafe"]]);
  await p.run(() => T.hide(true)); await p.says("Asha", "a secret");
  assert.deepEqual(await p.until(() => shown.length === 2 && shown[1]), [C, "New message"]);
  await p.run(() => T.hide(false));
  await p.reload(); await p.see(".chat-row", "a secret");
  assert.deepEqual(await p.run(async () => { await new Promise((r) => setTimeout(r, 400)); return shown; }), [], "not again");
});

inBrowser("any emoji as a reaction, who reacted, taking it back", async (p) => {
  await p.start(C);
  await p.click(".bubble", "welcome", { button: "right" }); await p.click(".menu [aria-label='Any emoji']");
  await p.fill(".react-any input", "pizza"); await p.click(".react-any .emojis button", "🍕");
  await p.see(".reactions button", "🍕");
  await p.run(async (c) => { const b = await T.friend("Bilal Khan"), m = (await b.messages(T.chat(c).id)).findLast((x) => x.payload.text?.startsWith("welcome")); await b.react(T.chat(c).id, m.id, "🔥"); }, C);
  await p.see(".reactions button", "🔥");
  await p.click(".bubble", "welcome", { button: "right" }); await p.click(".menu button", "Reactions");
  await p.see(".sheet .person", "Bilal Khan🔥"); await p.click(".sheet .person", "You");
  await p.gone(".reactions button", "🍕"); await p.see(".reactions button", "🔥");
});

inBrowser("two quick taps with a finger are a heart", async (p) => {
  await p.size(400, 800, true); await p.start(C);
  const tap = async () => {
    const at = await p.run(() => { const b = $t(".bubble", "welcome").getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
    await p.cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] }); await p.cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  await p.still();
  await tap(); await tap();
  await p.see(".reactions button", "❤️");
});

inBrowser("making a sticker: a caption, its colour, small enough for WhatsApp", async (p) => {
  await p.start(C);
  await p.click(".composer [aria-label^=Emoji]"); await p.click(".picker .segments button", "Stickers");
  await choose(p, ".picker input[type=file]", "photo.png", 1600, 900);
  await p.see(".sheet .maker");
  const pixel = (x, y) => p.run((a, b) => [...document.querySelector(".maker").getContext("2d").getImageData(a, b, 1, 1).data], x, y);
  assert.deepEqual([(await pixel(0, 0))[3], (await pixel(256, 256))[3]], [0, 255], "fills the square, with round corners");
  await p.fill(".sheet [name=caption]", "IIIIII"); await p.click(".sheet .accents [aria-label=Red]");
  const red = () => p.run(() => { const d = document.querySelector(".maker").getContext("2d").getImageData(0, 0, 512, 512).data; let n = 0, y = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 240 && d[i + 1] < 90 && d[i + 2] < 80) { n++; y += Math.floor(i / 4 / 512); } return [n, y / n]; });
  const [some, low] = await red(); assert.ok(some > 200 && low > 380, "at the bottom to begin with");
  await p.run(() => { const m = document.querySelector(".maker"), b = m.getBoundingClientRect(), at = (y) => ({ bubbles: true, pointerId: 1, clientX: b.x + b.width / 2, clientY: b.y + b.height * y }); m.setPointerCapture = () => {}; m.dispatchEvent(new PointerEvent("pointerdown", at(0.85))); m.dispatchEvent(new PointerEvent("pointermove", at(0.25))); m.dispatchEvent(new PointerEvent("pointerup", at(0.25))); });
  assert.ok((await red())[1] < 200, "dragged to the top");
  await p.click(".sheet .primary", "Save and send"); await p.see(".bubble.sticker img:not(.loading)"); await p.gone(".picker");
  const [w, size] = await p.run(async (c) => { const a = await T.friend("Asha Rao"), { media } = (await a.messages(T.chat(c).id)).at(-1).payload; return [media.w, (await (await fetch(await a.mediaUrl(media))).blob()).size]; }, C);
  assert.ok(w === 512 && size <= 100 * 1024, `${w} ${size}`);
});

/** A small zip, by hand. */
function zip(files) {
  const parts = [], list = []; let at = 0;
  for (const [name, data, packed] of files) {
    const n = Buffer.from(name), body = packed ? deflateRawSync(data) : data, local = Buffer.alloc(30), entry = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(n.length, 26);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(packed ? 8 : 0, 10); entry.writeUInt32LE(body.length, 20); entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(n.length, 28); entry.writeUInt32LE(at, 42);
    parts.push(local, n, body); list.push(entry, n); at += 30 + n.length + body.length;
  }
  const dir = Buffer.concat(list), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]).toString("base64");
}
inBrowser("sticker packs: opened, junk and oversized things left out", async (p) => {
  p.expect(/open that sticker pack|no stickers in that file/);
  await p.start(C);
  await p.click(".composer [aria-label^=Emoji]"); await p.click(".picker .segments button", "Stickers");
  const picture = (color) => p.run(async (x) => { const c = Object.assign(document.createElement("canvas"), { width: 512, height: 512 }), g = c.getContext("2d"); g.fillStyle = x; g.fillRect(0, 0, 200, 200); return btoa(String.fromCharCode(...new Uint8Array(await (await new Promise((r) => c.toBlob(r, "image/webp"))).arrayBuffer()))); }, color);
  const drop = (data) => p.run((b) => { const d = new DataTransfer(); d.items.add(new File([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], "cats.wastickers")); const i = document.querySelector(".picker input[type=file]"); i.files = d.files; i.dispatchEvent(new Event("change")); }, data);
  const one = Buffer.from(await picture("red"), "base64"), two = Buffer.from(await picture("blue"), "base64");
  await drop(zip([["title.txt", Buffer.from("Cats")], ["tray.png", Buffer.from("x")], ["1.webp", one, true], ["2.webp", two], ["bomb.webp", Buffer.alloc(3 << 20), true]]));
  await p.see("#toast", "2 stickers added");
  await p.until(() => document.querySelectorAll(".pictures button").length === 2);
  await drop(Buffer.from("not a zip at all, sorry").toString("base64")); await p.see("#toast", "Couldn't open that sticker pack");
  await drop(zip([["title.txt", Buffer.from("Cats")]])); await p.see("#toast", "no stickers in that file");
});

inBrowser("switching cameras in a call", async (p) => {
  await p.start("Bilal Khan");
  await p.click("[aria-label=Call]"); await p.click(".menu button", "Video call");
  const camera = () => p.run(() => document.querySelector(".call .me").srcObject.getVideoTracks().filter((t) => t.readyState === "live").map((t) => t.getSettings().deviceId));
  await p.see(".call [aria-label='Switch camera']");
  const first = await camera();
  await p.click(".call [aria-label='Switch camera']");
  await p.until((old) => { const t = document.querySelector(".call .me").srcObject.getVideoTracks()[0]; return t?.readyState === "live" && t.getSettings().deviceId !== old; }, first[0]);
  assert.equal((await camera()).length, 1, "only one camera is on");
  await p.click(".call [aria-label='Turn camera off']"); await p.gone(".call [aria-label='Switch camera']");
  await p.click(".call [aria-label='Hang up']");
});

inBrowser("on an iPhone, holding a chat opens its options instead of the chat", async (p) => {
  await p.cdp("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" });
  await p.size(400, 800, true); await p.start();
  const at = await p.run((c) => { const b = $t(".chat-row", c).getBoundingClientRect(); return { x: b.x + 80, y: b.y + 20 }; }, C);
  await p.run(() => { addEventListener("contextmenu", (e) => { if (e.isTrusted) e.stopImmediatePropagation(); }, true); }); // iPhones never send one
  await p.cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  await p.see(".menu button", "Pin to top");
  await p.cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  assert.equal(await p.run(() => location.hash), "");
  await p.click(".menu button", "Pin to top"); await p.see(".chat-row [aria-label=Pinned]");
});

inBrowser("today's class above the chats, and one tap to say I went", async (p) => {
  await p.start();
  await p.gone(".today");
  await p.run(async () => { // whatever the time is, a class that has started today
    const { campusNow } = await import("./js/format.js"), now = campusNow();
    T.server.write("timetable_slots", { user_id: "me-id", day: now.day, starts: "00:00:00", ends: "23:59:59", subject: "Networks", room: "SPS-9" }, "me-id");
  });
  await p.reload();
  await p.see(".today", "Networks · SPS-9"); await p.see(".today", "Now, until 11:59pm"); await p.see(".today", "Went to Networks at 12am?");
  await p.click(".today button", "Yes"); await p.gone(".today button", "Yes"); await p.see(".today", "Networks");
  assert.deepEqual(await p.run(() => T.server.table("attendance").map((m) => [m.user_id, m.subject, m.status])), [["me-id", "Networks", "went"]]);
});

inBrowser("the camera button in the message box, and switching cameras there", async (p) => {
  await p.start(C);
  await p.click(".composer [aria-label='Take a photo']"); await p.see(".viewfinder");
  const id = () => p.run(() => document.querySelector(".viewfinder").srcObject?.getVideoTracks()[0].getSettings().deviceId);
  await p.until(() => document.querySelector(".viewfinder").videoWidth > 0);
  const before = await id();
  await p.click(".sheet [aria-label='Other camera']");
  await p.until((old) => { const t = document.querySelector(".viewfinder").srcObject?.getVideoTracks()[0]; return t?.readyState === "live" && t.getSettings().deviceId !== old; }, before);
  await p.click(".sheet [aria-label='Take photo']"); await p.click(".sheet .primary", "Send"); await p.see(".bubble.mine.image img:not(.loading)");
  await p.size(400, 800, true);
  await p.see("[aria-label='Take a photo']"); await p.type("hey", ".composer textarea"); await p.gone("[aria-label='Take a photo']");
});
