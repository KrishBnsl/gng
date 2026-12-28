// What the phone app has too: gang settings, people, lunch, the squad, exam notes.
import assert from "node:assert/strict";
import { inBrowser } from "./driver.mjs";

const C = "Chai Club";
const profile = (p, name, change) => p.run((n, c) => { Object.assign(T.find(n), c); }, name, change);
const gangId = (p) => p.run((c) => T.chat(c).id, C);
const choose = (p, sel, name = "me.png", w = 900, h = 300) => p.run(async (s, n, a, b) => {
  const c = Object.assign(document.createElement("canvas"), { width: a, height: b }), d = new DataTransfer();
  c.getContext("2d").fillRect(0, 0, a, b);
  d.items.add(new File([await new Promise((r) => c.toBlob(r))], n, { type: "image/png" }));
  const i = document.querySelector(s); i.files = d.files; i.dispatchEvent(new Event("change"));
}, sel, name, w, h);
const close = (p) => p.click(".sheet [aria-label=Close]");
/** Made an admin before opening the gang. */
const asAdmin = async (p) => { await p.start(); await p.run((c) => { T.server.table("group_members").find((m) => m.group_id === T.chat(c).id && m.user_id === "me-id").role = "admin"; }, C); await p.open(C); await p.click(".chat-title"); await p.see(".about.shown"); await p.still(); };
const gang = (p) => p.run((c) => { const g = T.chat(c) ?? T.server.table("groups").find((x) => x.kind === "gang"); return { name: g.name, emoji: g.emoji, photo: g.photo_url, edit: g.edit_permission, message: g.message_permission }; }, C);

inBrowser("a gang's name, icon and photo", async (p) => {
  await p.start(C); await p.click(".chat-title"); await p.see(".about.shown"); await p.still();
  await p.click(".about-button[aria-label^='Edit gang']");
  await p.fill(".sheet [name=gang]", "Maggi Club"); await p.click(".sheet .icon-pick [aria-label=Fire]");
  await choose(p, ".sheet input[type=file]"); await p.see(".sheet .avatar img");
  await p.click(".sheet .primary", "Save");
  await p.see(".chat-title", "Maggi Club"); await p.see(".chat-title .avatar img"); await p.see(".chat-row .avatar img");
  const g = await gang(p);
  assert.deepEqual([g.name, g.emoji], ["Maggi Club", "local_fire_department"]);
  assert.deepEqual(await p.run(async (u) => { const b = await createImageBitmap(await (await fetch(u)).blob()); return [b.width, b.height]; }, g.photo), [300, 300]);
  await p.click(".about-button[aria-label^='Edit gang']"); await p.click(".sheet .photo-pick button", "Remove"); await p.click(".sheet .primary", "Save");
  await p.gone(".chat-title .avatar img");
  assert.equal((await gang(p)).photo, null);
});

inBrowser("who may do what: only admins change it, and it takes effect right away", async (p) => {
  await p.start(C); await p.click(".chat-title"); await p.see(".about.shown"); await p.still();
  await p.see(".about-rules", "Only admins can change these");
  assert.ok(await p.run(() => [...document.querySelectorAll(".rule button")].every((b) => b.disabled)));
  await p.gone(".about [aria-label^='Options for']");
  await p.type("half a thou", ".composer textarea");
  await p.run(async (c) => { await (await T.friend("Asha Rao")).setPermissions(T.chat(c).id, { edit: "admins", message: "admins" }); }, C);
  await p.gone(".composer textarea"); await p.gone(".about-button[aria-label^='Edit gang']");
  await p.run(async (c) => { await (await T.friend("Asha Rao")).setPermissions(T.chat(c).id, { message: "everyone" }); }, C);
  await p.see(".composer textarea");
  await p.run(async (c) => { await (await T.friend("Asha Rao")).setRole(T.chat(c).id, "me-id", "admin"); }, C);
  await p.click(".chat-title"); await p.until(() => !document.querySelector(".about").offsetHeight); await p.click(".chat-title"); await p.see(".about-rules .segments button:enabled"); await p.still();
  await p.click(".rule button", "Only admins"); // the last one: sending messages
  await p.until(() => [...document.querySelectorAll(".rule [aria-pressed=true]")].every((b) => b.textContent === "Only admins"));
  assert.deepEqual([(await gang(p)).edit, (await gang(p)).message], ["admins", "admins"]);
  await p.see(".composer textarea");
});

inBrowser("making and removing admins", async (p) => {
  p.expect(/at least one admin/);
  await asAdmin(p);
  const role = (n) => p.run((c, who) => T.server.table("group_members").find((m) => m.group_id === T.chat(c).id && m.user_id === T.find(who).id).role, C, n);
  await p.click("[aria-label='Options for Bilal Khan']"); await p.click(".menu button", "Make admin");
  await p.see(".about-person", "BilalAdmin"); assert.equal(await role("Bilal"), "admin");
  await p.click("[aria-label='Options for Bilal Khan']"); await p.click(".menu button", "Remove as admin");
  await p.gone(".about-person", "BilalAdmin"); assert.equal(await role("Bilal"), "member");
});

inBrowser("someone's card: who they are, their photo up close, messaging and calling", async (p) => {
  await p.start();
  await profile(p, "Asha", { status_text: "in the library", college: "DTU", branch: "Design", year: 3, birthday: "2005-03-04" });
  await p.run(async () => { const c = Object.assign(document.createElement("canvas"), { width: 300, height: 300 }); T.find("Asha").avatar_url = URL.createObjectURL(await new Promise((r) => c.toBlob(r))); await T.says("Asha", "hello", "Chai Club"); });
  await p.open(C);
  await p.click(".row .face");
  for (const line of ["Asha Rao", "@asha", "DTU · Design · Year 3", "“in the library”", "Birthday"]) await p.see(".sheet .card", line);
  assert.match(await p.text(".card .with-icon"), /4 March|March 4/);
  await p.click(".card .face"); await p.see(".sheet.wide img");
  const scale = () => p.run(() => new DOMMatrix(getComputedStyle(document.querySelector(".zoom img")).transform).a);
  await p.click("[aria-label='Zoom in']"); await p.click("[aria-label='Zoom in']");
  assert.equal(await scale(), 2.25);
  for (let i = 0; i < 3; i++) await p.click("[aria-label='Zoom out']");
  assert.equal(await scale(), 1, "never smaller than the window");
  await p.run(() => { document.querySelector(".zoom").dispatchEvent(new MouseEvent("dblclick", { clientX: 600, clientY: 400 })); });
  assert.equal(await scale(), 2.5);
  await p.click(".sheet.wide [aria-label=Close]"); await p.gone(".sheet.wide");
  await p.click(".reach button", "Voice");
  await p.see(".chat-title", "Asha Rao"); await p.see(".call header", "Calling");
  assert.deepEqual(await p.run(() => T.server.table("calls").map((c) => [c.video, c.group_id === T.chat("Asha").id])), [[false, true]]);
  await p.click(".call [aria-label='Hang up']");
});

inBrowser("my profile: college, branch, year, birthday, removing the photo, and whether a username is free", async (p) => {
  await p.start(); await p.click(".my-button");
  await p.fill(".sheet [name=username]", "asha"); await p.see(".verdict.bad", "taken");
  await p.fill(".sheet [name=username]", "a!"); await p.see(".verdict.bad", "3 to 20");
  await p.fill(".sheet [name=username]", "Mina.k"); await p.see(".verdict.good", "@mina.k is free");
  await p.fill(".sheet [name=college]", "DTU"); await p.fill(".sheet [name=branch]", "Software");
  await p.run(() => { document.querySelector(".sheet [name=year]").value = "2"; document.querySelector(".sheet [name=birthday]").value = "2006-02-03"; });
  await choose(p, ".sheet input[type=file]"); await p.see(".sheet .avatar img");
  await p.click(".sheet .primary", "Save profile"); await p.see("#toast", "Saved");
  const mine = () => p.run(() => { const x = T.server.table("profiles").find((q) => q.id === "me-id"); return [x.username, x.college, x.branch, x.year, x.birthday, !!x.avatar_url]; });
  assert.deepEqual(await mine(), ["mina.k", "DTU", "Software", 2, "2006-02-03", true]);
  await close(p); await p.click(".my-button");
  assert.deepEqual(await p.run(() => ["college", "branch", "year", "birthday"].map((n) => document.querySelector(`.sheet [name=${n}]`).value)), ["DTU", "Software", "2", "2006-02-03"]);
  await p.click(".photo-pick button", "Remove");
  await p.run(() => { document.querySelector(".sheet [name=branch]").value = ""; document.querySelector(".sheet [name=year]").value = ""; });
  await p.click(".sheet .primary", "Save profile");
  await p.until(() => !T.server.table("profiles").find((q) => q.id === "me-id").avatar_url);
  assert.deepEqual(await mine(), ["mina.k", "DTU", null, null, "2006-02-03", false]);
});

inBrowser("today's lunch: what everyone had, one each, and when we're all free", async (p) => {
  await p.start();
  await p.run(async () => {
    const { campusNow } = await import("./js/format.js"), a = await T.friend("Asha Rao"), day = campusNow().day;
    await a.logLunch({ dish: "Rajma chawal", place: "Mic Mac", icon: "set_meal" });
    await a.addClass({ day, starts: "11:00", ends: "13:00", subject: "DBMS", room: null });
    T.server.write("lunch_logs", { user_id: T.find("Bilal").id, day: "2020-01-01", dish: "Old maggi", emoji: "🍛" });
    await T.people.person(T.server, "Stranger").then((s) => s.logLunch({ dish: "Not yours", place: null, icon: "coffee" }));
  });
  await p.open(C); await p.tool("Plans and exams");
  await p.see(".free-lunch", "1pm to 4pm");
  await p.see(".lunch", "Rajma chawalAsha Rao · Mic Mac");
  await p.gone(".lunch", "Old maggi"); await p.gone(".lunch", "Not yours");
  await p.click(".panel .tonal", "What I ate");
  await p.fill(".sheet [name=dish]", "Maggi"); await p.click(".sheet .icon-pick [aria-label=Noodles]"); await p.click(".sheet .primary");
  await p.see(".lunch", "MaggiYou");
  await p.click(".panel .tonal", "Change my lunch"); await p.fill(".sheet [name=dish]", "Two Maggis"); await p.click(".sheet .primary");
  await p.see(".lunch", "Two MaggisYou");
  assert.deepEqual(await p.run(() => T.server.table("lunch_logs").filter((l) => l.user_id === "me-id").map((l) => [l.dish, l.place, l.emoji])), [["Two Maggis", null, "ramen_dining"]]);
});

inBrowser("the squad: where everyone is, classes, birthdays with confetti", async (p) => {
  await p.cdp("Browser.grantPermissions", { permissions: ["geolocation"], browserContextId: p.context });
  await p.cdp("Emulation.setGeolocationOverride", { latitude: 28.7506, longitude: 77.1163, accuracy: 5 });
  await p.start();
  await p.run(async (c) => {
    const f = await import("./js/format.js"), day = (n) => f.campusDate(new Date(Date.now() + n * 86400_000)).slice(5).replace("02-29", "02-28");
    T.find("Asha").birthday = `2005-${day(0)}`; Object.assign(T.find("Bilal"), { birthday: `2006-${day(5)}`, status_text: "asleep" });
    const a = await T.friend("Asha Rao");
    await a.shareLocation("live", { lat: 28.7516, lng: 77.1163, until: new Date(Date.now() + 1e6).toISOString() });
  }, C);
  await p.open(C); await p.tool("Plans and exams"); await p.click(".panel-tabs button", "Squad");
  await p.see(".birthday", "Asha Rao turns"); await p.see(".birthday", "Go wish them");
  assert.ok(await p.run(() => !!document.querySelector("canvas.confetti")));
  await p.see(".squad", "On the move · live · 110 m away"); await p.see(".squad", "Bilal KhanNot sharing“asleep”"); await p.see(".squad", "You");
  await p.see(".panel .person", "In 5 days");
  assert.equal(await p.run(() => document.querySelector("a[aria-label='Find Asha Rao in Maps']").href), "https://www.google.com/maps/search/?api=1&query=28.7516,77.1163");
  await p.click(".squad [aria-label='Message Bilal Khan']"); await p.see(".chat-title", "Bilal Khan");
});

inBrowser("notes for an exam: added to it, counted, and shown on their own", async (p) => {
  await p.start();
  await p.run(async (c) => {
    const { campusDate } = await import("./js/format.js"), a = await T.friend("Asha Rao"), g = T.chat(c).id;
    await a.addExam({ group_id: g, subject: "Networks", kind: "quiz", exam_date: campusDate(new Date(Date.now() + 5 * 86400_000)) });
    await a.addNote({ group: g, subject: "DBMS", title: "Normal forms", link: "https://example.com/nf" });
  }, C);
  await p.open(C); await p.tool("Plans and exams"); await p.click(".panel-tabs button", "Notes");
  await p.see(".exam.near", "In 5 daysNetworksQuiz"); await p.see(".exam", "0 notes");
  await p.click(".exam"); await p.see(".panel .note", "No notes for this exam yet"); await p.gone(".note-row");
  await p.click(".panel .primary", "Add a note");
  assert.equal(await p.run(() => document.querySelector(".sheet input[placeholder='Data Structures']").value), "Networks");
  await p.fill(".sheet input[placeholder^='Unit 3']", "OSI layers"); await p.fill(".sheet input[type=url]", "https://example.com/osi"); await p.click(".sheet .primary");
  await p.see(".note-row", "OSI layers"); await p.see(".exam", "1 note"); await p.gone(".note-row", "Normal forms");
  await p.click(".showing button", "Show all"); await p.see(".note-row", "Normal forms"); await p.see(".note-row", "OSI layers");
});

inBrowser("a plan can be changed: answers stay, the chat hears about a new time, and only its maker may", async (p) => {
  await p.start();
  const id = await p.run(async (g) => {
    const a = await T.friend("Asha Rao"), at = new Date(); at.setDate(at.getDate() + 1); at.setHours(13, 0, 0, 0);
    await a.addPlan({ group_id: g, kind: "outing", title: "Asha's trip", place: null, starts_at: at.toISOString() });
    T.server.write("plans", { group_id: g, kind: "lunch", title: "Lunch together?", place: "Mic Mac", note: "bring cash", starts_at: at.toISOString() }, "me-id");
    const mine = T.server.table("plans").find((x) => x.created_by === "me-id");
    await a.rsvp(mine, "in");
    return mine.id;
  }, await gangId(p));
  await p.open(C); await p.tool("Plans and exams");
  await p.see(".plan", "1 going: Asha");
  assert.equal(await p.run(() => document.querySelectorAll(".plan [aria-label='Change plan']").length), 1, "not Asha's");
  const g = await gangId(p), change = () => p.click(".plan [aria-label='Change plan']"), messages = () => p.run((g) => T.server.table("messages").filter((m) => m.group_id === g && m.user_id === "me-id" && m.kind === "text").length, g);
  const before = await messages();
  // Another title: nobody has to be told.
  await change(); await p.see(".sheet h2", "Change plan"); await p.fill(".sheet [name=title]", "Big lunch"); await p.click(".sheet .primary"); await p.see(".plan", "Big lunch");
  assert.equal(await messages(), before);
  await change(); await p.run(() => { const e = $t(".sheet [name=when]"); e.value = e.value.slice(0, 11) + "14:30"; }); await p.fill(".sheet [name=place]", "Nescafe"); await p.fill(".sheet [name=note]", ""); await p.click(".sheet .primary");
  await p.see(".plan", "Nescafe"); await p.see(".plan", "1 going: Asha");
  await p.see(".messages", "Changed plan: Big lunch");
  const now = await p.run((id) => { const x = T.server.table("plans").find((r) => r.id === id); return [x.title, x.place, x.note, new Date(x.starts_at).getHours(), new Date(x.starts_at).getMinutes()]; }, id);
  assert.deepEqual(now, ["Big lunch", "Nescafe", null, 14, 30]);
});

inBrowser("your own exams can be deleted, after asking", async (p) => {
  await p.start();
  await p.run(async (g) => {
    const { campusDate } = await import("./js/format.js"), exam_date = campusDate(new Date(Date.now() + 5 * 86400_000)), a = await T.friend("Asha Rao");
    await a.addExam({ group_id: g, subject: "Networks", kind: "quiz", exam_date });
    T.server.write("exams", { group_id: g, subject: "Wrong one", kind: "quiz", exam_date }, "me-id");
  }, await gangId(p));
  await p.open(C); await p.tool("Plans and exams");
  await p.see(".exam", "Networks"); await p.gone("[aria-label='Delete Networks']");
  await p.click("[aria-label='Delete Wrong one']"); await p.see(".sheet", "It disappears for everyone"); await p.click(".sheet button", "Delete");
  await p.gone(".exam", "Wrong one"); await p.see(".exam", "Networks");
  assert.deepEqual(await p.run(() => T.server.table("exams").map((x) => x.subject)), ["Networks"]);
});
