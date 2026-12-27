// Classes, the map and contacts: the same answers as the phone app's core module.
import assert from "node:assert/strict";
import test from "node:test";
import { EMOJI } from "../js/emoji.js";
import * as f from "../js/format.js";
import * as geo from "../js/geo.js";
import { howFar } from "../js/geo.js";
import { isGiphy } from "../js/giphy.js";
import { syncPlan } from "../js/library.js";
import { gangOf } from "./people.mjs";

const slot = (day, starts, ends, subject = "OS") => ({ day, starts: starts + ":00", ends: ends + ":00", subject });

test("who's in class, and who's free until when", () => {
  const slots = [slot(1, "11:00", "12:00", "CN"), slot(1, "09:00", "10:00"), slot(2, "09:00", "10:00")];
  assert.equal(f.classStatus(slots, { day: 1, time: "09:00" }).now.subject, "OS");
  assert.deepEqual([f.classStatus(slots, { day: 1, time: "10:00" }).now, f.classStatus(slots, { day: 1, time: "10:00" }).next.subject], [null, "CN"], "a class has ended at its end");
  assert.deepEqual(f.classStatus(slots, { day: 1, time: "12:30" }), { now: null, next: null });
});
test("the time at college, not where the browser is", () => {
  assert.deepEqual(f.campusNow(new Date("2026-01-04T20:00:00Z")), { day: 1, time: "01:30", date: "2026-01-05" });
});
test("when everyone's free: overlaps, gaps under half an hour, and the day's edges", () => {
  const slots = [slot(1, "08:00", "09:30"), slot(1, "10:00", "12:00"), slot(1, "11:00", "11:30"), slot(1, "12:20", "13:00"), slot(1, "17:00", "19:00"), slot(2, "09:00", "18:00")];
  assert.deepEqual(f.freeTogether(slots, 1), [["09:30", "10:00"], ["13:00", "17:00"]]);
  assert.deepEqual(f.freeTogether([], 1), [["09:00", "18:00"]]);
  assert.deepEqual(f.freeTogether(slots, 2), []);
  assert.deepEqual(["00:05", "09:00:00", "12:30", "17:00"].map(f.hhmm), ["12:05am", "9am", "12:30pm", "5pm"]);
});

const at = (lat, lng) => ({ lat, lng });
test("the spot you're in: the smallest, then the closest", () => {
  const campus = { name: "campus", ...geo.CAMPUS, radius_m: 700 }, a = { name: "a", ...at(28.7501, 77.117), radius_m: 60 }, b = { name: "b", ...at(28.7499, 77.117), radius_m: 60 };
  assert.equal(geo.spotAt(geo.CAMPUS, [campus, a, b]).name, "b");
  assert.equal(geo.spotAt(at(28.753, 77.117), [campus, a, b]).name, "campus");
  assert.equal(geo.spotAt(at(28.6, 77.2), [campus, a, b]), null);
  assert.ok(Math.abs(geo.distance(at(0, 0), at(0, 1)) - 111_195) < 10);
});
test("someone sharing only their spot is never drawn where they are", () => {
  const now = Date.parse("2026-01-05T10:00:00Z"), row = { user_id: "a", zone_name: "Library", zone_lat: 1, zone_lng: 2, lat: null, lng: null, updated_at: "2026-01-05T09:00:00Z" };
  assert.deepEqual(geo.pins([row], now), [{ userId: "a", lat: 1, lng: 2, live: false, spot: "Library", ago: "1h ago", stale: true }]);
  assert.deepEqual(geo.pins([{ ...row, lat: 3, lng: 4 }], now).map((p) => [p.lat, p.live]), [[3, true]]);
  assert.equal(geo.pins([{ ...row, updated_at: "2026-01-05T03:00:00Z" }, { ...row, zone_lat: null }], now).length, 0, "old, or nowhere");
});
test("people in one place stand around it", () => {
  const p = (userId, lat) => ({ userId, lat, lng: 1 }), out = geo.fanOut([p("a", 1), p("b", 1), p("c", 1), p("d", 2)]);
  assert.deepEqual(out.get("d").map(Math.abs), [0, 0]);
  const [a, b] = [out.get("a"), out.get("b")];
  assert.ok(Math.abs(Math.hypot(a[0] - b[0], a[1] - b[1]) - 0.85) < 1e-9);
});

test("contacts: there and back, with awkward names", () => {
  const c = { name: "Rao; Asha, \\ Jr", phones: ["+91 98765 43210"], emails: ["a@x.co"] };
  assert.deepEqual(f.readVcards(f.vcard(c)), [c]);
  assert.ok(!f.vcard({ name: "x\nTEL:1" }).includes("\nTEL:1"), "a name can't add lines");
});
test("contacts from other phones: several, folded, quoted-printable, grouped, or empty", () => {
  const file = ["BEGIN:VCARD", "VERSION:2.1", "N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:;=E0=A4=86=E0=A4=B6=E0=A4=BE;;;", "TEL;CELL;PREF:123", "END:VCARD", "begin:vcard", "FN:Long", " name", "item1.TEL;type=pref:456", "TEL:456", "end:vcard", "BEGIN:VCARD", "VERSION:3.0", "END:VCARD"].join("\r\n");
  assert.deepEqual(f.readVcards(file), [{ name: "आशा", phones: ["123"], emails: [] }, { name: "Longname", phones: ["456"], emails: [] }]);
  assert.deepEqual(f.readVcards("hello"), []);
});
test("only emojis: shown large", () => {
  for (const t of ["😂", "😂😂😂", "❤️", "👍🏽", "👩‍💻 🎉", "🇮🇳"]) assert.ok(f.onlyEmoji(t), t);
  for (const t of ["", "1", "#", "ok 😂", "😂😂😂😂", "©"]) assert.ok(!f.onlyEmoji(t), t);
});
test("the emoji list: no repeats, every one named", () => {
  const all = EMOJI.flatMap(([, list]) => list);
  assert.ok(all.length > 600);
  assert.equal(new Set(all.map(([e]) => e)).size, all.length);
  for (const [e, words] of all) assert.ok(/\p{Extended_Pictographic}/u.test(e) && /^[a-z]/.test(words) , e + words);
});
test("previews of the new kinds", () => {
  assert.equal(f.preview({ t: "file", media: { name: "Asha.vcf" }, contact: { name: "Asha" } }), "👤 Asha");
  assert.equal(f.preview({ t: "image", media: { mime: "image/gif" } }), "🎞️ GIF");
  assert.equal(f.searchText({ t: "file", contact: { name: "Asha" }, media: {} }), "Asha");
});

test("syncing stickers: both ways, removing, and whichever happened last (the same cases as core/StickerMergeTest.kt)", () => {
  const plan = (local, remote, removed = []) => syncPlan(new Map(Object.entries(local)), remote.map(([id, at]) => ({ id, deleted_at: at ? new Date(at).toISOString() : null })), new Set(removed));
  assert.deepEqual(plan({ mine: 1, both: 1 }, [["both"], ["theirs"]]), { upload: ["mine"], download: ["theirs"], drop: [], remove: [] });
  assert.deepEqual(plan({ old: 5, again: 15 }, [["old", 10], ["again", 10], ["never had", 10]]), { upload: ["again"], download: [], drop: ["old"], remove: [] });
  assert.deepEqual(plan({}, [["x"], ["y", 10]], ["x", "y", "z"]), { upload: [], download: [], drop: [], remove: ["x"] });
});
test("stickers on the server: encrypted, unrecognisable, one key per account, and a new phone starts over", async () => {
  const { server, people: [a, b] } = await gangOf("a", "b"), key = await a.stickerKey(), name = "0123456789abcdef01234567";
  assert.equal(await a.stickerId(Uint8Array.from({ length: 32 }, (_, i) => i), name), "fb6ce2d3bcf1faa568d0e32c0b4c3454", "the phone app makes the same id");
  const id = await a.stickerId(key, name);
  assert.notEqual(id, await b.stickerId(await b.stickerKey(), name), "the same sticker, a different id for each person");
  await a.putSticker(key, id, new TextEncoder().encode("RIFF sticker"));
  assert.ok(!(await server.files.get(`${a.me}/${id}`).text()).includes("RIFF"));
  assert.equal(new TextDecoder().decode(await a.getSticker(key, id)), "RIFF sticker");
  assert.equal((await b.stickerRows()).length, 0);
  a.stickers = null;
  assert.deepEqual(await a.stickerKey(), key, "the same key again after a reload");
  a.stickers = null;
  server.table("sticker_keys").find((k) => k.user_id === a.me).key_id = "the old phone";
  assert.notDeepEqual(await a.stickerKey(), key);
  assert.equal((await a.stickerRows()).length, 0);
});
test("only GIPHY's own addresses are ever shown as GIFs", () => {
  for (const u of ["https://media2.giphy.com/media/v1.a/giphy.gif?cid=1", "https://i.giphy.com/a.webp"]) assert.ok(isGiphy(u), u);
  for (const u of ["http://media.giphy.com/a.gif", "https://evil.co/media.giphy.com/a.gif", "https://media.giphy.com.evil.co/a.gif", "https://media.giphy.com@evil.co/a.gif", "https://evil.co\\media.giphy.com/", "javascript:1", null]) assert.ok(!isGiphy(u), u);
});

// --- birthdays, exams, reminders and distances: the phone's rules (core/*.kt) ---

test("birthdays: soonest first, two months ahead, 29 February on the 28th", () => {
  const b = (list, today) => f.birthdays(list.map(([id, birthday]) => ({ id, birthday })), today).map((x) => [x.person.id, x.next, x.days, x.turning]);
  assert.deepEqual(b([["a", "2005-03-10"], ["b", "2006-03-01"], ["c", null], ["d", "2005-06-01"]], "2026-03-01"), [["b", "2026-03-01", 0, 20], ["a", "2026-03-10", 9, 21]]);
  assert.deepEqual(b([["a", "2005-01-02"]], "2026-12-30"), [["a", "2027-01-02", 3, 22]], "into the new year");
  assert.deepEqual(b([["a", "2004-02-29"]], "2026-02-27"), [["a", "2026-02-28", 1, 22]]);
  assert.deepEqual(b([["a", "2004-02-29"]], "2028-02-28"), [["a", "2028-02-29", 1, 24]]);
  assert.deepEqual(b([["a", "2004-02-29"]], "2027-03-01"), [], "next year's is too far off");
});
test("how soon, and how worried to be", () => {
  assert.deepEqual([-1, 0, 1, 5].map(f.inDays), ["Done", "Today", "Tomorrow", "In 5 days"]);
  assert.deepEqual([-1, 0, 2, 3, 7, 8, 14, 15].map(f.urgency), ["done", "soon", "soon", "near", "near", "upcoming", "upcoming", "relaxed"]);
  assert.equal(f.daysUntil("2026-03-01", "2026-02-27"), 2);
  assert.equal(f.campusDate(new Date("2026-01-01T19:00:00Z")), "2026-01-02", "it's already tomorrow at college");
});
test("reminders: half an hour before what you're in on, and the evening before an exam", () => {
  const plan = (at, answer, created_at = "2026-01-01T00:00:00Z") => ({ id: "p", group_id: "g", kind: "lunch", title: "Rajma", place: "Mic Mac", starts_at: at, created_at, rsvps: [{ user_id: "me", answer }] });
  const due = (plans, exams, now) => f.reminders({ plans, exams }, "me", new Date(now)).map((r) => [r.group, r.title, r.text]);
  assert.deepEqual(due([plan("2026-01-05T07:30:00Z", "in")], [], "2026-01-05T07:10:30Z"), [["g", "Lunch in 20 min", "Rajma at Mic Mac"]]);
  assert.deepEqual(due([plan("2026-01-05T07:30:00Z", "in")], [], "2026-01-05T06:50:00Z"), [], "too early");
  assert.deepEqual(due([plan("2026-01-05T07:30:00Z", "in")], [], "2026-01-05T07:30:00Z"), [], "already started");
  assert.deepEqual(due([plan("2026-01-05T07:30:00Z", "maybe")], [], "2026-01-05T07:10:00Z"), []);
  assert.deepEqual(due([plan("2026-01-05T07:30:00Z", "in", "2026-01-05T07:05:00Z")], [], "2026-01-05T07:10:00Z"), [], "only just announced");
  const exam = { id: "x", group_id: "g", kind: "midterm", subject: "OS", exam_date: "2026-01-06", created_at: "2026-01-01T00:00:00Z" };
  assert.deepEqual(due([], [exam], "2026-01-05T13:40:00Z"), [["g", "Midterm tomorrow", "OS"]]); // 7:10 pm at college
  for (const now of ["2026-01-05T13:20:00Z", "2026-01-05T16:40:00Z", "2026-01-04T13:40:00Z"]) assert.deepEqual(due([], [exam], now), [], now);
  assert.deepEqual(due([], [{ ...exam, created_at: "2026-01-05T13:35:00Z" }], "2026-01-05T13:40:00Z"), []);
});
test("distances, like the phone says them", () => {
  assert.deepEqual([10, 128, 999, 1540].map(howFar), ["right here", "120 m away", "990 m away", "1.5 km away"]);
});
test("a plan's usual time, tomorrow if that's gone", async () => {
  const { usualTime } = await import("../js/plans.js"), at = (kind, h, m = 0) => { const now = new Date(2026, 0, 5, h, m), t = usualTime(kind, now); return [t.getDate(), t.getHours(), t.getMinutes()]; };
  assert.deepEqual([at("lunch", 9), at("lunch", 13), at("snacks", 15), at("study", 23, 20), at("outing", 10, 59)], [[5, 13, 0], [6, 13, 0], [5, 17, 30], [6, 0, 0], [5, 11, 0]]);
});
