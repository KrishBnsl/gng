// Attendance, expenses, "I'm bored", videos, link cards and forwarding.
import assert from "node:assert/strict";
import { inBrowser } from "./driver.mjs";

const C = "Chai Club";
const panel = async (p, tab) => { await p.click("[aria-label='Plans and exams']"); if (tab) await p.click(".panel-tabs button", tab); };

inBrowser("I'm bored: says so, others see it, and it can be taken back", async (p) => {
  await p.start(C); await panel(p);
  await p.click(".panel .tonal", "I'm bored");
  await p.see("#toast", "Told 2 people"); await p.see(".panel .plan-card", "The gang knows you're bored");
  await p.run(async (c) => { await (await T.friend("Asha Rao")).imBored(T.chat(c).id); }, C);
  await p.see(".panel .person", "Asha is bored");
  await p.click(".panel .tonal", "Not any more");
  await p.see(".panel .tonal", "I'm bored");
  await p.click(".panel .person", "Asha is bored"); await p.see(".chat-head", "Asha Rao");
});

inBrowser("expenses: split one, see who owes whom, settle up, and delete", async (p) => {
  await p.start(C); await panel(p);
  await p.click(".money", "who owes whom");
  await p.click(".sheet .primary", "Add an expense");
  await p.fill(".sheet input[placeholder='Lunch at Mic Mac']", "Trip to Rohini"); await p.fill(".sheet input[placeholder='640']", "100");
  await p.see(".sheet p", "₹33.34 each");
  await p.click(".sheet form .primary", "Add");
  await p.see(".sheet .owes", "Asha owes you ₹33.33"); await p.see(".sheet .owes", "your part ₹33.34");
  await p.click(".sheet .primary", "Add an expense");
  await p.fill(".sheet input[placeholder='Lunch at Mic Mac']", "Cab"); await p.fill(".sheet input[placeholder='640']", "90");
  await p.run(() => { const s = document.querySelectorAll(".sheet"), f = s[s.length - 1]; f.querySelector("select").selectedIndex = 1; f.querySelector(".switch input").click(); });
  await p.fill(".sheet input[aria-label='Your part']", "50");
  await p.see(".sheet p", "₹40 left to share out");
  await p.click(".sheet form .primary", "Add"); await p.see("#toast", "have to add up");
  await p.fill(".sheet input[aria-label=\"Bilal Khan's part\"]", "40"); await p.click(".sheet form .primary", "Add");
  await p.see(".sheet .owes", "Cab");
  await p.see(".sheet .owes", "Bilal owes you ₹16.66"); // paid 100, my parts are 33.34 and 50
  await p.see(".sheet .owes", "Bilal owes Asha ₹56.67");
  await p.click(".sheet .tonal", "Paid"); await p.see(".sheet", "doesn't move any money"); await p.click(".sheet .danger", "Mark as paid");
  await p.gone(".sheet .owes", "owes you");
  await p.click(".sheet [aria-label='Delete Trip to Rohini']"); await p.click(".sheet .danger", "Delete");
  await p.gone(".sheet .owes", "Trip to Rohini");
  await p.key("Escape");
  await p.see(".event", "Asha Rao paid ₹90 for Cab");
});

inBrowser("attendance: mark a class, change it, add what came before, and nobody else sees it", async (p) => {
  await p.start(C);
  await panel(p, "Classes");
  await p.click(".panel .tonal", "Add a class");
  await p.fill(".sheet input[placeholder=DSA]", "DBMS");
  await p.run(() => { const [a, b] = document.querySelectorAll(".sheet input[type=time]"); a.value = "00:00"; b.value = "00:01"; });
  await p.click(".sheet .primary");
  await p.see(".marking button", "Went");
  // Side by side, not on top of each other.
  assert.deepEqual(await p.run(() => { const b = [...document.querySelectorAll(".marking button")].map((e) => e.getBoundingClientRect()); return [b.length, b.every((r, i) => r.width > 60 && r.height >= 28 && (!i || r.left >= b[i - 1].right))]; }), [3, true]);
  await p.click(".marking button", "Missed");
  await p.until(() => document.querySelector(".marking [aria-pressed=true]")?.textContent === "Missed");
  await p.click(".marking button", "Went");
  await p.until(() => document.querySelector(".marking [aria-pressed=true]")?.textContent === "Went" && document.querySelectorAll(".marking [aria-pressed=true]").length === 1);
  await p.click(".panel .tonal", "Attendance");
  await p.see(".sheet .money", "1 of 1");
  await p.click(".sheet .money", "DBMS");
  await p.run(() => { const [a, b] = document.querySelectorAll(".sheet input[type=number]"); a.value = "17"; b.value = "25"; });
  await p.click(".sheet form .primary", "Save");
  await p.see(".sheet .money", "18 of 26"); await p.see(".sheet .money", "69%"); await p.see(".sheet .money", "Go to the next 6");
  assert.equal(await p.run(async () => (await (await T.friend("Asha Rao")).db.from("attendance").select("*")).data.length), 0);
  await p.click(".sheet .text", "Start a new semester"); await p.click(".sheet .danger", "Clear attendance");
  await p.see(".sheet .money", "Nothing marked yet");
});

inBrowser("videos: play in the chat, with a frame and their length", async (p) => {
  await p.start(C);
  await p.run(async () => {
    const k = Object.assign(document.createElement("canvas"), { width: 320, height: 180 }), g = k.getContext("2d"), stream = k.captureStream(20);
    const type = "video/webm", rec = new MediaRecorder(stream, { mimeType: type }), parts = [];
    rec.ondataavailable = (e) => parts.push(e.data);
    const done = new Promise((r) => { rec.onstop = r; });
    rec.start(100);
    for (let i = 0; i < 15; i++) { g.fillStyle = `hsl(${i * 20} 80% 50%)`; g.fillRect(0, 0, 320, 180); await new Promise((r) => setTimeout(r, 40)); }
    rec.stop(); await done;
    const d = new DataTransfer(); d.items.add(new File(parts, "clip.webm", { type }));
    const input = [...document.querySelectorAll("input[type=file]")].find((i) => i.multiple); input.files = d.files; input.dispatchEvent(new Event("change"));
  });
  await p.see(".bubble.mine .video img:not(.loading)");
  const sent = await p.run(async (c) => (await (await T.friend("Asha Rao")).messages(T.chat(c).id)).at(-1).payload, C);
  assert.deepEqual([sent.t, sent.media.mime, sent.media.w, sent.media.h, sent.video.poster.mime], ["file", "video/webm", 320, 180, "image/jpeg"]);
  await p.click(".bubble.mine .video");
  await p.until(() => document.querySelector(".player")?.readyState >= 2);
  await p.key("Escape"); await p.gone(".sheet");
});

inBrowser("a link card shows where the link really goes, and vanishes if the link doesn't match", async (p) => {
  await p.start(C);
  await p.says("Asha", { t: "text", text: "look http://dtu.ac.in/notice", link: { url: "https://dtu.ac.in/notice", title: "Exam <b>dates</b>" } });
  await p.see(".link-card", "Exam <b>dates</b>");
  assert.deepEqual(await p.run(() => { const a = document.querySelector(".link-card"); return [a.href, a.rel, a.querySelector("small").textContent]; }), ["https://dtu.ac.in/notice", "noopener noreferrer", "dtu.ac.in"]);
  await p.says("Asha", { t: "text", text: "look https://good.com/a", link: { url: "https://evil.com/a", title: "Good" } });
  await p.says("Asha", { t: "text", text: "javascript", link: { url: "javascript:alert(1)", title: "Run" } });
  await p.see(".bubble", "javascript");
  assert.equal(await p.run(() => document.querySelectorAll(".link-card").length), 1);
});

inBrowser("forwarding: a photo gets its own copy in the other chat, without who it answered", async (p) => {
  await p.start(C);
  await p.run(async (c) => {
    const a = await T.friend("Asha Rao"), k = Object.assign(document.createElement("canvas"), { width: 60, height: 40 }); k.getContext("2d").fillRect(0, 0, 60, 40);
    const media = await a.upload(T.chat(c).id, new Uint8Array(await (await new Promise((r) => k.toBlob(r, "image/jpeg"))).arrayBuffer()), "image/jpeg", { w: 60, h: 40 });
    await T.people.say(a, T.chat(c), { t: "image", media, text: "notes", reply_to: 1, reply_user: a.me, reply_text: "secret" });
  }, C);
  await p.see(".bubble.image", "notes");
  await p.run(() => { [...document.querySelectorAll(".row")].at(-1).querySelector("[aria-label=More]").click(); });
  await p.click(".menu button", "Forward");
  await p.see(".targets", "Bilal Khan");
  assert.ok(!(await p.text(".targets")).includes("Announcements"), "only where I may write");
  await p.click(".targets label", "Bilal Khan"); await p.click(".sheet .primary", "Send");
  await p.see("#toast", "Sent");
  const [old, copy] = await p.run(async (c) => { const b = await T.friend("Bilal Khan"), dm = (await b.conversations()).find((x) => x.kind === "dm"); return [(await b.messages(T.chat(c).id)).at(-1).payload, (await b.messages(dm.id)).at(-1).payload]; }, C);
  assert.deepEqual([copy.t, copy.text, copy.fwd, copy.reply_to, copy.reply_text], ["image", "notes", true, undefined, undefined]);
  assert.ok(copy.media.path !== old.media.path && copy.media.key !== old.media.key && copy.media.sha256 === old.media.sha256);
  await p.click(".chat-row", "Bilal Khan");
  await p.see(".bubble.mine .forwarded", "Forwarded"); await p.see(".bubble.mine img:not(.loading)");
});
