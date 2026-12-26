import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as f from "../js/format.js";

const kotlin = (name) => readFileSync(new URL(`../../core/src/main/kotlin/com/gng/core/${name}.kt`, import.meta.url), "utf8");

test("votes are always the same length, and read back", () => {
  for (const picks of [[], [0], [0, 9], [3, 4, 5]]) {
    assert.equal(f.encodeVote(picks).length, 10);
    assert.deepEqual(f.decodeVote(f.encodeVote(picks)), picks);
  }
  assert.deepEqual(f.decodeVote("junk1" + "1".repeat(50)), [4, 5, 6, 7, 8, 9], "nothing past the last option");
});
test("tapping an option", () => {
  assert.deepEqual(f.toggleVote([0], 2, false), [2]);
  assert.deepEqual(f.toggleVote([2], 0, true), [0, 2]);
  assert.deepEqual(f.toggleVote([0, 2], 2, true), [0]);
  assert.deepEqual(f.toggleVote([1], 1, false), []);
});
test("poll drafts drop blanks and repeats, and need two options", () => {
  assert.deepEqual(f.pollDraft(" Lunch? ", ["A", " ", "a", "B"]), { question: "Lunch?", options: ["A", "B"] });
  assert.equal(f.pollDraft("Lunch?", ["A", "a"]), null);
  assert.equal(f.pollDraft(" ", ["A", "B"]), null);
  assert.equal(f.pollDraft("q".repeat(300), ["x".repeat(99), "B"]).question.length, 200);
  assert.equal(f.pollText({ question: "Lunch?", options: ["A", "B"] }), "📊 Lunch?\n• A\n• B");
});
test("poll limits are the app's", () => {
  const limit = (name) => Number(new RegExp(name + " = (\\d+)").exec(kotlin("Polls"))[1]);
  const long = f.pollDraft("q".repeat(999), Array.from({ length: 30 }, (_, i) => i + "x".repeat(999)));
  assert.deepEqual([long.question.length, long.options[0].length, long.options.length], [limit("MAX_QUESTION"), limit("MAX_OPTION"), limit("MAX_OPTIONS")]);
});
test("waveforms: 40 bars, loudest at the top, quiet stays quiet", () => {
  assert.equal(f.encodeWave([]), "");
  assert.match(f.encodeWave([0.1, 0.9]), /^[0-9a-v]{40}$/);
  assert.equal(Math.max(...f.decodeWave(f.encodeWave([0.1, 0.9]))), 1);
  assert.ok(Math.max(...f.decodeWave(f.encodeWave(Array(90).fill(0.0001)))) < 0.1);
  assert.deepEqual(f.decodeWave(""), Array(40).fill(0));
});
test("clock and sizes", () => {
  assert.deepEqual([0, 7900, 60_000, 754_000, -5].map(f.clock), ["0:00", "0:07", "1:00", "12:34", "0:00"]);
  assert.deepEqual([0, 1024, 900_000, 3 * 1024 * 1024].map(f.size), ["1 KB", "1 KB", "879 KB", "3.0 MB"]);
});
test("search ignores case and accents, wants every word, keeps Hindi vowels", () => {
  assert.ok(f.matches(f.searchWords("cafe"), "Nescafé"));
  assert.ok(f.matches(f.searchWords("LAB  os"), "the os lab"));
  assert.ok(!f.matches(f.searchWords("os exam"), "the os lab"));
  assert.ok(!f.matches(f.searchWords("खाना"), "खुनी"));
  assert.ok(!f.matches(f.searchWords("  "), "anything"));
  assert.ok(!f.matches(["x"], undefined));
});
test("what search looks at", () => {
  assert.equal(f.searchText({ t: "text", text: "hi" }), "hi");
  assert.equal(f.searchText({ t: "file", media: { name: "notes.pdf" } }), "notes.pdf");
  assert.equal(f.searchText({ t: "image", text: "caption" }), "caption");
  for (const p of [{ t: "deleted" }, { t: "locked" }, { t: "sticker" }, { t: "file", voice: {} }]) assert.equal(f.searchText(p), "");
});
test("one-line previews", () => {
  const cases = [
    [{ t: "text", text: "hi" }, "hi"], [{ t: "text", text: "…", poll: { question: "Lunch?" } }, "📊 Lunch?"], [{ t: "image" }, "📷 Photo"],
    [{ t: "image", text: "us" }, "📷 Photo · us"], [{ t: "file", media: { name: "a.pdf" } }, "📎 a.pdf"], [{ t: "file" }, "📎 File"],
    [{ t: "file", voice: { ms: 65_000 } }, "🎤 Voice message (1:05)"], [{ t: "sticker" }, "Sticker"], [{ t: "deleted" }, "This message was deleted"],
    [{ t: "locked" }, "🔒 Message (waiting to unlock)"], [{ t: "event", text: "Riya joined" }, "Riya joined"], [{ t: "from-the-future" }, ""],
  ];
  for (const [payload, line] of cases) assert.equal(f.preview(payload), line);
});
test("days", () => {
  const now = new Date(), ago = (d) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - d, 12);
  assert.equal(f.day(now), "Today");
  assert.equal(f.day(ago(1)), "Yesterday");
  assert.ok(!f.day(ago(3)).includes("day,"));
  assert.match(f.day(ago(800)), /20\d\d/);
  assert.equal(f.shortWhen(now), f.time(now));
  assert.equal(f.shortWhen(ago(1)), "Yesterday");
});
test("invite codes, from links or typed", () => {
  for (const s of ["https://krishbnsl.github.io/gng/join/?c=k7p2qx", "https://x.co/?a=1&join=K7P2QX", "gng://join/K7P2QX", " k7p 2qx ", "GNG:K7P2QX", "K7P-2QX"]) assert.equal(f.inviteCode(s), "K7P2QX", s);
  for (const s of ["", "K7P2Q", "K7P2QXX", "https://example.com/abcdef", "gng://link/K7P2QX"]) assert.equal(f.inviteCode(s), null, s);
});

test("attendance advice is exactly right, whatever the numbers", () => {
  assert.equal(f.attendance(24, 30).advice, "You can skip 2 classes");
  assert.equal(f.attendance(3, 4).advice, "Don't miss the next one");
  assert.equal(f.attendance(8, 12).advice, "Go to the next 4 to get back to 75%");
  assert.equal(f.attendance(3, 4, 100).advice, "Can't get back to 100%");
  const ok = (went, total, t) => went * 100 >= t * total;
  for (const t of [60, 75, 85]) for (let total = 1; total <= 40; total++) for (let went = 0; went <= total; went++) {
    const c = f.attendance(went, total, t);
    if (c.onTrack) assert.ok(ok(went, total + c.canSkip, t) && !ok(went, total + c.canSkip + 1, t), `${went}/${total} ${t}`);
    else assert.ok(ok(went + c.mustAttend, total + c.mustAttend, t) && !ok(went + c.mustAttend - 1, total + c.mustAttend - 1, t), `${went}/${total} ${t}`);
  }
});

test("attendance by subject, however it's written", () => {
  const list = f.attendanceBySubject([{ subject: "DSA" }], [{ subject: "dsa ", status: "went" }, { subject: "DSA", status: "missed" }, { subject: "DSA", status: "cancelled" }], [{ subject: "Dsa", went_before: 8, total_before: 10, target: 80 }]);
  assert.deepEqual(list.map(({ subject, went, total, target }) => [subject, went, total, target]), [["DSA", 9, 12, 80]]);
});

test("expenses: splitting, balances, settling and amounts match the phone's", () => {
  assert.deepEqual(f.split(10000, ["a", "b", "c"]), { a: 3334, b: 3333, c: 3333 });
  const cost = (paid_by, amount, shares) => ({ paid_by, amount, expense_shares: Object.entries(shares).map(([user_id, n]) => ({ user_id, amount: n })) });
  const costs = [cost("aman", 60000, { aman: 20000, riya: 20000, dev: 20000 }), cost("riya", 9000, { riya: 3000, dev: 6000 })];
  assert.deepEqual(f.settle(f.balances(costs)), [{ from: "dev", to: "aman", amount: 26000 }, { from: "riya", to: "aman", amount: 14000 }]);
  assert.equal(f.balances([...costs, cost("dev", 26000, { aman: 26000 }), cost("riya", 14000, { aman: 14000 })]).size, 0);
  assert.deepEqual(["640", "640.5", "₹1,240.50", "0.05", "0", "", "abc", "1.234", "-5"].map(f.parseRupees), [64000, 64050, 124050, 5, null, null, null, null, null]);
  assert.deepEqual([64000, 64050, 5, -2000].map(f.rupees), ["₹640", "₹640.50", "₹0.05", "₹20"]);
});

test("finds the first link exactly as the phone does", () => {
  const pattern = /val LINK = Regex\("""\(\?i\)(.*)"""\)/.exec(kotlin("LinkPreviews"))[1];
  assert.ok(f.firstLink.toString().replaceAll("\\/", "/").includes(pattern), "the same pattern");
  assert.equal(f.firstLink("see http://dtu.ac.in/notice, ok"), "https://dtu.ac.in/notice");
  assert.equal(f.firstLink("(www.youtube.com/watch?v=1)"), "https://www.youtube.com/watch?v=1");
  assert.equal(f.firstLink("nothing"), null);
});
test("recovery codes, however they're typed, by the phone's rules", () => {
  const code = "0123456789ABCDEFGHJKMNPQR";
  for (const typed of [code, "01234-56789-ABCDE-FGHJK-MNPQR", " o1234 56789 abcde fghjk mnpqr ", "Ol234-56789-ABCDE-FGHJK-MNPQR"]) assert.equal(f.recoveryCode(typed), code, typed);
  for (const typed of ["", code.slice(1), code + "A", code.replace("A", "U")]) assert.equal(f.recoveryCode(typed), null, typed);
  assert.match(kotlin("RecoveryCodes"), /"0123456789ABCDEFGHJKMNPQRSTVWXYZ"/);
});
test("today's class: when it is, and which one to mark", () => {
  const s = (starts, ends, day = 1) => ({ day, starts: starts + ":00", ends: ends + ":00", subject: "OS" });
  assert.deepEqual(["09:30", "08:40", "08:00", "08:59"].map((at) => f.whenLabel(s("09:00", "10:00"), at)), ["Now, until 10am", "In 20 min", "At 9am", "In 1 min"]);
  const slots = [s("11:00", "12:00"), s("09:00", "10:00"), s("08:00", "09:00", 2)], now = { day: 1, time: "11:30", date: "2026-01-05" };
  assert.equal(f.toMark(slots, [], now), slots[1]);
  const went = { day: "2026-01-05", starts: "09:00:00", subject: "os", status: "went" };
  assert.equal(f.toMark(slots, [went], now), slots[0]);
  assert.equal(f.toMark(slots, [went], { ...now, time: "10:30" }), undefined);
});
