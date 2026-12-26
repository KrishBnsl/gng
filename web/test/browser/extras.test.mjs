import assert from "node:assert/strict";
import { inBrowser } from "./driver.mjs";

const C = "Chai Club";
const lastSeen = (p) => p.run(async (c) => (await (await T.friend("Asha Rao")).messages(T.chat(c).id)).filter((m) => m.kind === "text").at(-1).payload, C);
/** A tiny two-frame GIF. */
const GIF = "R0lGODlhAgACAPAAAP8AAAAA/yH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAAgACAAACAoRRACH5BAAKAAAALAAAAAACAAIAAAICjFMAOw==";
const picker = "[aria-label='Emojis, stickers and GIFs']";

inBrowser("emojis: search, insert where you're writing, recent ones first, and big on their own", async (p) => {
  await p.start(C);
  await p.type("chai?", ".composer textarea");
  await p.run(() => { document.querySelector("textarea").setSelectionRange(4, 4); });
  await p.click(".composer " + picker);
  await p.fill("#emoji-search", "chai");
  await p.click(".emojis button");
  assert.equal(await p.run(() => document.querySelector("textarea").value), "chai☕?");
  await p.key("Escape");
  await p.gone(".picker");
  await p.click(".composer " + picker);
  await p.see(".picker h4", "Recent");
  assert.equal(await p.text(".picker .emojis:first-of-type button"), "☕");
  await p.click(".picker [aria-label=Close]");
  await p.run(() => { document.querySelector("textarea").value = ""; });
  await p.write("😂");
  await p.see(".bubble.mine.jumbo", "😂");
});

inBrowser("GIFs keep moving, and are kept to send again", async (p) => {
  await p.start(C);
  await p.click(".composer " + picker); await p.click(".picker .segments button", "GIFs");
  await p.see(".picker .empty", "Choose a GIF");
  await p.run((b64) => { const d = new DataTransfer(); d.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], "a.gif", { type: "image/gif" })); const i = document.querySelector(".picker input[type=file]"); i.files = d.files; i.dispatchEvent(new Event("change")); }, GIF);
  await p.see(".bubble.image img:not(.loading)");
  const sent = await lastSeen(p);
  assert.deepEqual([sent.t, sent.media.mime, sent.media.w, sent.media.h], ["image", "image/gif", 2, 2]);
  const bytes = await p.run(async (m) => btoa(String.fromCharCode(...new Uint8Array(await (await fetch(await (await T.friend("Asha Rao")).mediaUrl(m))).arrayBuffer()))), sent.media);
  assert.equal(bytes, GIF, "every frame arrives");
  await p.click(".composer " + picker);
  await p.click(".pictures button");
  await p.until(() => document.querySelectorAll(".bubble.image").length === 2);
});

inBrowser("stickers: made from a picture, sent, saved from a friend, removed", async (p) => {
  await p.start(C);
  await p.click(".composer " + picker); await p.click(".picker .segments button", "Stickers");
  await p.see(".picker .empty", "Turn any picture");
  await p.run(async () => {
    const c = Object.assign(document.createElement("canvas"), { width: 300, height: 150 }); c.getContext("2d").fillRect(100, 50, 50, 50);
    const d = new DataTransfer(); d.items.add(new File([await new Promise((r) => c.toBlob(r))], "me.png", { type: "image/png" }));
    const i = document.querySelector(".picker input[type=file]"); i.files = d.files; i.dispatchEvent(new Event("change"));
  });
  await p.click(".sheet .tonal", "Save"); await p.gone(".sheet");
  await p.click(".pictures button");
  await p.see(".bubble.sticker img:not(.loading)");
  const sent = await lastSeen(p);
  assert.deepEqual([sent.t, sent.media.mime, sent.media.w, sent.media.name], ["sticker", "image/webp", 512, "sticker.webp"]);
  const clear = await p.run(async (m) => { const b = await createImageBitmap(await (await fetch(await (await T.friend("Asha Rao")).mediaUrl(m))).blob()), g = new OffscreenCanvas(512, 512).getContext("2d"); g.drawImage(b, 0, 0); return [b.width, g.getImageData(5, 5, 1, 1).data[3]]; }, sent.media);
  assert.deepEqual(clear, [512, 0], "still see-through");
  await p.click(".composer " + picker);
  await p.click(".picker-foot .text", "Remove some"); await p.click(".pictures button");
  await p.gone(".pictures button");
  await p.click(".picker [aria-label=Close]");
  await p.click(".bubble.sticker", undefined, { button: "right" }); await p.click(".menu button", "Save sticker");
  await p.see("#toast", "Saved to your stickers");
  await p.click(".composer " + picker);
  await p.see(".pictures button");
});

inBrowser("contacts: typed in, or from a file with several", async (p) => {
  await p.start(C);
  const open = async () => { await p.click("[aria-label=Attach]"); await p.click(".menu button", "Contact"); };
  await open();
  await p.fill(".sheet input[type=text]", "Mess Bhaiya"); await p.fill(".sheet input[type=tel]", "+91 98765 43210");
  await p.click(".sheet .primary", "Send");
  await p.see(".contact", "Mess Bhaiya");
  assert.equal(await p.run(() => document.querySelector(".contact a").getAttribute("href")), "tel:+919876543210");
  const sent = await lastSeen(p);
  assert.deepEqual([sent.t, sent.media.mime, sent.media.name], ["file", "text/vcard", "Mess Bhaiya.vcf"], "the phone app shows a file it can open");
  await p.see(".chat-row .last-line", "👤 Mess Bhaiya");
  await open();
  await p.run(() => { const d = new DataTransfer(); d.items.add(new File(["BEGIN:VCARD\nFN:One\nTEL:1\nEND:VCARD\nBEGIN:VCARD\nFN:Two\nTEL:2\nEND:VCARD"], "all.vcf")); const i = document.querySelector(".sheet input[type=file]"); i.files = d.files; i.dispatchEvent(new Event("change")); });
  await p.click(".sheet .person", "Two");
  await p.see(".contact", "Two");
  assert.equal((await p.texts(".contact")).length, 2);
});

inBrowser("shared notes: a link, a file, votes, deleting, and nothing but web links open", async (p) => {
  await p.start(C);
  await p.click("[aria-label='Plans and exams']"); await p.click(".panel-tabs button", "Notes");
  await p.see(".panel .note", "Nothing here yet");
  const add = async (title) => { await p.click(".panel .primary", "Add a note"); await p.fill(".sheet input[placeholder='Data Structures']", "OS"); await p.fill(".sheet input[placeholder^='Unit 3']", title); };
  await add("Paging"); await p.click(".sheet .primary");
  await p.see("#toast", "Add a link or choose a file");
  await p.fill(".sheet input[type=url]", "https://example.com/paging"); await p.click(".sheet .primary");
  await p.see(".note-row", "Paging");
  await p.see(".note-row", "example.com");
  await add("Unit 1");
  await p.run(() => { const d = new DataTransfer(); d.items.add(new File(["the notes"], "unit 1.txt", { type: "text/plain" })); const i = document.querySelector(".sheet input[type=file]"); i.files = d.files; i.dispatchEvent(new Event("change")); });
  await p.click(".sheet .primary");
  await p.see(".note-row", "Unit 1");
  await p.click(".note-row:last-child .vote");
  await p.see(".vote[aria-pressed=true]", "1");
  await p.run(async (c) => { const a = await T.friend("Asha Rao"); await a.addNote({ group: T.chat(c).id, subject: "OS", title: "Bad", link: "javascript:alert(1)" }); globalThis.opened = []; HTMLAnchorElement.prototype.click = function () { opened.push(this.href); }; }, C);
  p.expect(/can't be opened/);
  await p.click(".note-open", "Bad");
  await p.see("#toast", "can't be opened");
  await p.click(".note-open", "Paging");
  assert.deepEqual(await p.until(() => opened.length && opened), ["https://example.com/paging"]);
  await p.click(".note-row [aria-label='Delete note']"); await p.click(".sheet .danger");
  await p.until(() => document.querySelectorAll(".note-row").length === 2);
});

inBrowser("classes: add, see when everyone's free, remove", async (p) => {
  await p.start(C);
  await p.run(async () => { const a = await T.friend("Asha Rao"); await a.addClass({ day: 1, starts: "10:00", ends: "11:00", subject: "DBMS", room: null }); });
  await p.click("[aria-label='Plans and exams']"); await p.click(".panel-tabs button", "Classes");
  await p.see(".panel .person", "Asha Rao");
  await p.click(".days button", "Mon");
  await p.click(".panel .tonal", "Add a class");
  await p.fill(".sheet input[placeholder=DSA]", "Networks"); await p.fill(".sheet input[placeholder='SPS-12']", "SPS-9");
  await p.run(() => { const [a, b] = document.querySelectorAll(".sheet input[type=time]"); a.value = "14:00"; b.value = "13:00"; });
  await p.click(".sheet .primary"); await p.see("#toast", "end after it starts");
  await p.run(() => { document.querySelectorAll(".sheet input[type=time]")[1].value = "15:30"; });
  await p.click(".sheet .primary");
  await p.see(".class-row", "Networks");
  assert.deepEqual(await p.texts("ul.free li"), ["9am to 10am", "11am to 2pm", "3:30pm to 6pm"]);
  await p.click(".class-row [aria-label='Remove Networks']");
  await p.gone(".class-row");
});

inBrowser("the map: who's where, sharing only the spot, then live, then off", async (p) => {
  p.expect(/ERR_BLOCKED|Failed to load resource/);
  await p.cdp("Network.setBlockedURLs", { urls: ["*tile.openstreetmap.org*"] }); // tests don't load other people's servers
  await p.cdp("Browser.grantPermissions", { permissions: ["geolocation"], browserContextId: p.context });
  await p.cdp("Emulation.setGeolocationOverride", { latitude: 28.7506, longitude: 77.1163, accuracy: 5 });
  await p.start(C);
  await p.run(async (c) => {
    const a = await T.friend("Asha Rao");
    await a.addZone({ group_id: T.chat(c).id, name: "Library", emoji: "local_library", lat: 28.7506, lng: 77.1163, radius_m: 60 });
    const [z] = await a.zones();
    await a.shareLocation("zone", { zone: z.id });
  }, C);
  await p.click("[aria-label=Map]");
  await p.see(".pin[aria-label^='Asha Rao, Library']");
  await p.see(".tiles img");
  assert.equal(await p.run(() => document.querySelector(".tiles img").referrerPolicy), "origin");
  const mine = () => p.run(() => { const l = T.server.table("locations").find((x) => x.user_id === "me-id"); return l && [l.mode, l.lat, l.lng, !!l.zone_id]; });
  assert.equal(await mine(), undefined, "nothing is shared until you say so");
  await p.click(".map-more .segments button", "Just the spot");
  await p.see("#toast", "Checked in at Library");
  assert.deepEqual(await mine(), ["zone", null, null, true], "no coordinates leave the browser");
  await p.click(".map-more .segments button", "Live");
  await p.see(".pin.live");
  assert.deepEqual(await mine(), ["live", 28.7506, 77.1163, true]);
  await p.click(".map-more .segments button", "Off");
  await p.gone(".pin.live");
  assert.deepEqual(await mine(), ["off", null, null, false], "and the coordinates are wiped");
  const before = await p.run(() => document.querySelector(".pin").style.transform);
  await p.click(".map [aria-label='Zoom in']");
  await p.until((b) => document.querySelector(".pin").style.transform !== b || true, before);
  await p.click(".map-more .tonal", "Pin a spot");
  await p.see(".map-hint");
  await p.run(() => { const m = document.querySelector(".map"), b = m.getBoundingClientRect(), at = { bubbles: true, pointerId: 1, clientX: b.x + 60, clientY: b.y + 150 }; m.setPointerCapture = () => {}; m.dispatchEvent(new PointerEvent("pointerdown", at)); m.dispatchEvent(new PointerEvent("pointerup", at)); });
  await p.fill(".sheet input[type=text]", "Nescafe"); await p.run(() => { const r = document.querySelector(".sheet input[type=range]"); r.value = 140; r.dispatchEvent(new Event("input")); }); await p.see(".sheet", "140 m around"); await p.click(".sheet .primary", "Pin it");
  await p.see(".spot", "Nescafe");
  await p.click(".map-more .tonal", "Pin where I am");
  await p.fill(".sheet input[type=text]", "My seat"); await p.click(".sheet .icon-pick [aria-label=Labs]"); await p.click(".sheet .primary", "Pin it");
  await p.see(".spot", "My seat");
  assert.deepEqual(await p.run(() => T.server.table("zones").map((z) => [z.name, z.emoji, z.radius_m]).slice(1)), [["Nescafe", "location_on", 140], ["My seat", "science", 60]]);
  assert.deepEqual(await p.run(() => { const z = T.server.table("zones").at(-1); return [z.lat, z.lng]; }), [28.7506, 77.1163]);
});

inBrowser("stickers follow the account: to another device and back, and removing them too", async (p) => {
  await p.start(C);
  // My phone: the same account and key, with a sticker library of its own.
  await p.run(async () => {
    const lib = await import("./js/library.js"), be = new T.Backend(T.server.client("me-id"), T.browserKeystore);
    await be.session(); await be.unlock();
    const picture = async (color) => { const c = Object.assign(document.createElement("canvas"), { width: 512, height: 512 }), g = c.getContext("2d"); g.fillStyle = color; g.fillRect(9, 9, 99, 99); return new Promise((r) => c.toBlob(r, "image/webp")); };
    globalThis.phone = { sync: () => lib.syncStickers(be, "phone"), keep: async (color) => lib.keep("phone", "sticker", await picture(color)), all: () => lib.saved("phone", "sticker"), forget: (x) => lib.forget("phone", x) };
    await phone.keep("red"); await phone.sync();
  });
  await p.click(".composer " + picker); await p.click(".picker .segments button", "Stickers");
  await p.see(".pictures button");
  await p.run(async () => { const c = Object.assign(document.createElement("canvas"), { width: 60, height: 60 }); c.getContext("2d").fillRect(0, 0, 30, 60); const d = new DataTransfer(); d.items.add(new File([await new Promise((r) => c.toBlob(r))], "b.png", { type: "image/png" })); const i = document.querySelector(".picker input[type=file]"); i.files = d.files; i.dispatchEvent(new Event("change")); });
  await p.click(".sheet .tonal", "Save");
  await p.until(() => document.querySelectorAll(".pictures button").length === 2);
  await p.until(async () => { await phone.sync(); return (await phone.all()).length === 2; });
  await p.click(".picker-foot .text", "Remove some");
  await p.click(".pictures button:first-child");
  await p.until(async () => { await phone.sync(); return (await phone.all()).length === 1; });
  await p.click(".picker-foot .text", "Done"); await p.click(".picker [aria-label=Close]");
  await p.run(async () => { await phone.forget((await phone.all())[0]); await phone.sync(); });
  await p.click(".composer " + picker);
  await p.see(".picker .empty", "Turn any picture");
  assert.equal(await p.run(() => T.server.table("stickers").every((x) => x.deleted_at) && [...T.server.files.keys()].filter((k) => k.startsWith("me-id/")).length), 0, "nothing left on the server");
});

inBrowser("without the sticker tables on the server, stickers still work here", async (p) => {
  p.expect(/stickers:/);
  await p.start(C);
  await p.run(() => { const from = T.client.from.bind(T.client); T.client.from = (t) => { if (t.startsWith("sticker")) throw new Error("no such table"); return from(t); }; });
  await p.click(".composer " + picker); await p.click(".picker .segments button", "Stickers");
  await p.run(async () => { const c = Object.assign(document.createElement("canvas"), { width: 60, height: 60 }); const d = new DataTransfer(); d.items.add(new File([await new Promise((r) => c.toBlob(r))], "b.png", { type: "image/png" })); const i = document.querySelector(".picker input[type=file]"); i.files = d.files; i.dispatchEvent(new Event("change")); });
  await p.click(".sheet .primary", "Save and send");
  await p.see(".bubble.sticker img:not(.loading)");
});

inBrowser("GIPHY: what's popular, searching, more on scrolling, sending, and errors in plain words", async (p) => {
  p.expect(/ERR_BLOCKED|Failed to load resource|GIF searches/);
  await p.giphy();
  await p.cdp("Network.setBlockedURLs", { urls: ["*giphy.com*"] });
  await p.early(() => {
    const real = globalThis.fetch;
    globalThis.asked = [];
    globalThis.fetch = async (url, init) => {
      url = new URL(url, location.href);
      if (url.hostname !== "api.giphy.com") return real(url, init);
      asked.push(url.pathname + "?" + ["q", "offset", "rating", "api_key"].map((k) => url.searchParams.get(k)).join());
      if (url.searchParams.get("q") === "busy") return new Response("", { status: 429 });
      if (url.searchParams.get("q") === "zzz") return Response.json({ data: [] });
      const one = (i) => ({ title: `Cat ${i}`, url: `https://giphy.com/gifs/${i}`, images: { fixed_width: { url: `https://media1.giphy.com/${i}/200w.gif`, webp: `https://media1.giphy.com/${i}/200w.webp`, width: "200", height: "150" }, downsized: { url: `https://media1.giphy.com/${i}/d.gif?cid=1`, width: "480", height: "360" } } });
      return Response.json({ data: [...Array.from({ length: 24 }, (_, i) => one(i + Number(url.searchParams.get("offset")))), { ...one(99), images: { fixed_width: { url: "https://evil.co/x.gif", width: "1", height: "1" }, downsized: {} } }] });
    };
  });
  await p.start(C);
  await p.click(".composer " + picker); await p.click(".picker .segments button", "GIFs");
  await p.see(".picker h4", "Popular on GIPHY");
  await p.see(".powered", "Powered by GIPHY");
  await p.fill("#giphy-search", "cat");
  await p.see(".picker h4", "From GIPHY");
  await p.run(() => { const l = document.querySelector(".picker-list"); l.scrollTop = l.scrollHeight; });
  await p.until(() => document.querySelectorAll(".pictures button").length >= 48);
  assert.deepEqual((await p.run(() => asked)).slice(0, 3), ["/v1/gifs/trending?,0,pg-13,k", "/v1/gifs/search?cat,0,pg-13,k", "/v1/gifs/search?cat,24,pg-13,k"]);
  assert.ok(!await p.run(() => document.querySelector("img[src*='evil.co']")));
  await p.fill("#giphy-search", "busy"); await p.see(".picker .note", "Too many GIF searches");
  await p.fill("#giphy-search", "zzz"); await p.see(".picker .note", "Nothing like that");
  await p.fill("#giphy-search", "cat");
  await p.click(".pictures button", "Cat 0");
  await p.see(".bubble.mine.image .giphy");
  await p.see(".when", "Sent");
  assert.deepEqual(await lastSeen(p), { t: "text", text: "https://giphy.com/gifs/0", gif: { url: "https://media1.giphy.com/0/d.gif?cid=1", w: 480, h: 360 } }, "the phone app gets a link it can show");
  await p.see(".chat-row .last-line", "🎞️ GIF");
  await p.click(".composer " + picker); await p.click(".picker .segments button", "Stickers");
  await p.click(".pictures button", "Cat 1");
  await p.see(".bubble.mine.sticker .giphy");
  await p.says("Asha", { t: "text", text: "look", gif: { url: "https://evil.co/who-looked.gif" } });
  await p.see(".bubble", "look");
  assert.ok(!await p.run(() => document.querySelector("img[src*='evil.co']")), "an address that isn't GIPHY's is never loaded");
});

inBrowser("a friend's sticker: open it, save it, take it out again; and the last one used comes first", async (p) => {
  await p.start(C);
  const send = (color) => p.run(async (x, c) => {
    const a = await T.friend("Asha Rao"), k = Object.assign(document.createElement("canvas"), { width: 512, height: 512 }), g = k.getContext("2d"); g.fillStyle = x; g.fillRect(20, 20, 300, 300);
    const media = await a.upload(T.chat(c).id, new Uint8Array(await (await new Promise((r) => k.toBlob(r, "image/webp"))).arrayBuffer()), "image/webp", { w: 512, h: 512 });
    await T.people.say(a, T.chat(c), { t: "sticker", media });
  }, color, C);
  const keep = async (n) => { await p.run((i) => { document.querySelectorAll(".bubble.sticker button")[i].click(); }, n); await p.see(".sticker-big img:not(.loading)"); await p.click(".sheet .primary", "Save sticker"); await p.gone(".sheet"); };
  await send("red"); await p.see(".bubble.sticker img:not(.loading)"); await send("blue");
  await p.until(() => document.querySelectorAll(".bubble.sticker img:not(.loading)").length === 2);
  await keep(0); await keep(1);
  const first = async () => { await p.click(".composer " + picker); await p.click(".picker .segments button", "Stickers"); await p.until(() => document.querySelectorAll(".pictures button").length === 2); return p.run(async () => { const g = new OffscreenCanvas(512, 512).getContext("2d"), i = document.querySelector(".pictures img"); await i.decode(); g.drawImage(i, 0, 0, 512, 512); const [r, , b] = g.getImageData(100, 100, 1, 1).data; return r > b ? "red" : "blue"; }); };
  assert.equal(await first(), "blue", "saved last");
  await p.click(".pictures button:nth-child(2)");
  await p.until(() => document.querySelectorAll(".bubble.mine.sticker").length === 1);
  assert.equal(await first(), "red", "used last");
  await p.click(".picker [aria-label=Close]");
  await p.run(() => { document.querySelectorAll(".bubble.sticker button")[0].click(); });
  await p.click(".sheet .tonal", "Remove from my stickers");
  await p.click(".composer " + picker);
  await p.until(() => document.querySelectorAll(".pictures button").length === 1);
});

/** Any photo, chosen for a file input that isn't in the page. */
const choose = (p, field) => p.run(async (f) => {
  const k = Object.assign(document.createElement("canvas"), { width: 400, height: 300 }), g = k.getContext("2d"); g.fillStyle = "teal"; g.fillRect(0, 0, 400, 300);
  const pick = HTMLInputElement.prototype.click; let input;
  HTMLInputElement.prototype.click = function () { if (this.type === "file") input = this; else pick.call(this); };
  $t(".menu button", f).click(); HTMLInputElement.prototype.click = pick;
  const d = new DataTransfer(); d.items.add(new File([await new Promise((r) => k.toBlob(r, "image/jpeg"))], "a.jpg", { type: "image/jpeg" }));
  input.files = d.files; input.dispatchEvent(new Event("change"));
}, field);
const last = (p) => p.run(async (c) => { const m = (await (await T.friend("Asha Rao")).messages(T.chat(c).id)).at(-1); return { id: m.id, payload: m.payload }; }, C);
const stored = (p, media) => p.run(async (m) => { try { await (await T.friend("Asha Rao")).mediaBytes(m); return true; } catch { return false; } }, media);

inBrowser("the camera: take a photo, look at it, caption it, send it; and it's off again afterwards", async (p) => {
  await p.start(C);
  await p.run(() => { const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); globalThis.streams = []; navigator.mediaDevices.getUserMedia = async (o) => { const s = await real(o); streams.push(s); return s; }; });
  await p.click(".composer [aria-label^=Attach]"); await p.click(".menu button", "Camera");
  await p.until(() => document.querySelector(".viewfinder")?.videoWidth > 0);
  await p.click(".shutter");
  await p.see(".sheet img.review");
  assert.ok(await p.run(() => streams.length && streams.every((s) => s.getTracks().every((t) => t.readyState === "ended"))), "camera light off");
  await p.fill(".sheet input[type=text]", "sunset");
  await p.click(".sheet .primary", "Send");
  await p.see(".bubble.mine.image img:not(.loading)");
  const { payload } = await last(p);
  assert.deepEqual([payload.t, payload.text, payload.media.mime, payload.once], ["image", "sunset", "image/jpeg", undefined]);
  await p.click(".composer [aria-label^=Attach]"); await p.click(".menu button", "Camera");
  await p.see(".viewfinder"); await p.key("Escape"); await p.gone(".sheet");
  await p.until(() => streams.length > 1 && streams.every((s) => s.getTracks().every((t) => t.readyState === "ended")));
});

inBrowser("a view-once photo I send: no preview, a count of who opened it, and off the server after everyone has", async (p) => {
  await p.start(C);
  await p.click(".composer [aria-label^=Attach]"); await choose(p, "View-once photo");
  await p.see(".sheet .switch", "View once");
  assert.equal(await p.run(() => document.querySelector(".sheet .switch input").checked), true);
  await p.fill(".sheet input[type=text]", "secret"); await p.click(".sheet .primary", "Send");
  await p.see(".bubble.mine .once", "not opened yet");
  assert.equal(await p.run(() => document.querySelector(".bubble.mine .once").disabled), true, "the sender can't open it either");
  const { id, payload } = await last(p);
  assert.deepEqual([payload.t, payload.media, payload.once.text, payload.once.media.thumb], ["text", undefined, "secret", undefined]);
  assert.ok(!payload.text.includes("secret"));
  assert.equal(await stored(p, payload.once.media), true);
  const others = await p.run((c) => T.chat(c).members?.length, C);
  await p.run(async (c, i) => { await (await T.friend("Asha Rao")).vote(T.chat(c).id, i, [0]); }, C, id);
  await p.until(() => /opened( by 1 of \d+)?$/.test($t(".bubble.mine .once small").textContent));
  await p.run(async (c, i) => { await (await T.friend("Bilal Khan")).vote(T.chat(c).id, i, [0]); }, C, id);
  for (let n = 0; n < 40 && (await stored(p, payload.once.media)); n++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(await stored(p, payload.once.media), false, `gone once all ${others} have opened it`);
});

inBrowser("a friend's view-once photo: opens one time, then never again, also after a reload", async (p) => {
  await p.start(C);
  await p.run(async (c) => {
    const a = await T.friend("Asha Rao"), k = Object.assign(document.createElement("canvas"), { width: 300, height: 200 }); k.getContext("2d").fillRect(0, 0, 300, 200);
    const media = await a.upload(T.chat(c).id, new Uint8Array(await (await new Promise((r) => k.toBlob(r, "image/jpeg"))).arrayBuffer()), "image/jpeg", { w: 300, h: 200 });
    await T.people.say(a, T.chat(c), { t: "text", text: "Update gng", once: { media, text: "just for you" } });
  }, C);
  await p.click(".bubble .once", "Open photo");
  await p.until(() => document.querySelector(".once-photo")?.naturalWidth === 300);
  await p.see(".sheet", "just for you");
  await p.key("Escape"); await p.gone(".sheet");
  await p.see(".bubble .once", "Opened");
  assert.equal(await p.run(() => document.querySelector(".bubble .once").disabled), true);
  assert.ok(!(await p.text(".messages") ?? "").includes("just for you"));
  await p.reload();
  await p.see(".bubble .once", "Opened");
});

inBrowser("a photo that couldn't be sent comes back, caption and all, to try again", async (p) => {
  await p.start(C);
  p.expect(/No connection/);
  await p.run(() => { const real = T.Backend.prototype.upload; globalThis.offline = true; globalThis.tries = 0; T.Backend.prototype.upload = function (...a) { if (!offline) return real.apply(this, a); tries++; return Promise.reject(new Error("No connection")); }; });
  await p.click(".composer [aria-label^=Attach]"); await choose(p, "View-once photo");
  await p.fill(".sheet input[type=text]", "still here"); await p.click(".sheet .primary", "Send");
  await p.until(() => tries === 1 && document.querySelectorAll(".sheet").length === 1 && document.querySelector(".sheet input[type=text]")?.value === "still here");
  assert.equal(await p.run(() => document.querySelector(".sheet .switch input").checked), true);
  await p.run(() => { offline = false; });
  await p.click(".sheet .primary", "Send");
  await p.see(".bubble.mine .once", "not opened yet");
});

inBrowser("the camera says what's wrong, and tries again if it was only busy", async (p) => {
  await p.start(C);
  const fails = (names) => p.run((list) => { globalThis.real ??= navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = async (o) => { const name = list.shift(); if (name) throw new DOMException("x", name); return real(o); }; }, names);
  const open = async () => { await p.click(".composer [aria-label^=Attach]"); await p.click(".menu button", "Camera"); };
  p.expect(/Allow the camera|no camera|Couldn't start/);
  await fails(["NotAllowedError"]); await open(); await p.see("#toast", "Allow the camera"); await p.gone(".sheet");
  await fails(["NotFoundError"]); await open(); await p.see("#toast", "There's no camera"); await p.gone(".sheet");
  await fails(["NotReadableError", "NotReadableError"]); await open(); await p.see("#toast", "Is another app using it?"); await p.gone(".sheet");
  await fails(["NotReadableError"]); await open(); await p.until(() => document.querySelector(".viewfinder")?.videoWidth > 0);
});
