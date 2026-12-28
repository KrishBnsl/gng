// Small pure helpers shared with the phone app's behaviour (core/Polls.kt, core/Waveform.kt, core/TextSearch.kt).

export const MAX_OPTIONS = 10;

/** One 0 or 1 per possible option, always the same length so the ciphertext size says nothing. */
export const encodeVote = (picks) => Array.from({ length: MAX_OPTIONS }, (_, i) => (picks.includes(i) ? "1" : "0")).join("");
export const decodeVote = (vote) => [...vote.slice(0, MAX_OPTIONS)].flatMap((c, i) => (c === "1" ? [i] : []));
export function toggleVote(picks, option, multiple) {
  if (picks.includes(option)) return picks.filter((p) => p !== option);
  return multiple ? [...picks, option].sort((a, b) => a - b) : [option];
}
export function pollDraft(question, options) {
  const q = question.trim().slice(0, 200);
  const seen = new Set();
  const o = options.map((x) => x.trim().slice(0, 80)).filter((x) => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase())).slice(0, MAX_OPTIONS);
  return q && o.length >= 2 ? { question: q, options: o } : null;
}
export const pollText = (p) => "📊 " + p.question + p.options.map((o) => "\n• " + o).join("");

/** Loudness samples (0 to 1) as 40 base-32 bars. */
export function encodeWave(samples, bars = 40) {
  if (!samples.length) return "";
  const top = Math.max(...samples, 0.046);
  return Array.from({ length: bars }, (_, i) => {
    const from = Math.floor((i * samples.length) / bars);
    const to = Math.max(from + 1, Math.floor(((i + 1) * samples.length) / bars));
    return Math.round(Math.sqrt(Math.max(...samples.slice(from, to)) / top) * 31).toString(32);
  }).join("");
}
export const decodeWave = (wave) => (wave ? [...wave].map((c) => (parseInt(c, 32) || 0) / 31) : Array(40).fill(0));
export function clock(ms) {
  const s = Math.floor(Math.max(0, ms) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const fold = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]+/g, "").toLowerCase();
export const searchWords = (q) => fold(q).split(/\s+/).filter(Boolean);
export const matches = (words, s) => { const f = fold(s ?? ""); return words.length > 0 && words.every((w) => f.includes(w)); };
export function searchText(p) {
  if (["locked", "deleted", "sticker"].includes(p.t) || p.gif || p.once) return "";
  if (p.contact) return p.contact.name;
  if (p.t === "file") return p.voice || p.video ? "" : p.media?.name ?? "";
  return p.text ?? "";
}

/** For someone who was removed from a gang: when they can ask to come back. The server decides; this says the same. */
export function rejoin({ removed_at, asked_at }, now = Date.now()) {
  if (asked_at) return { canAsk: false, note: "You've asked to come back. An admin still has to say yes." };
  const left = Date.parse(removed_at) + 24 * 3600_000 - now, hours = Math.ceil(left / 3600_000);
  if (left <= 0) return { canAsk: true, note: "You can ask to come back. An admin decides." };
  return { canAsk: false, note: `You can ask to come back in ${hours > 1 ? `${hours} hours` : `${Math.ceil(left / 60_000)} min`}.` };
}

/** One line for previews, notifications and quotes. */
export function preview(p) {
  switch (p.t) {
    case "image": return (p.media?.mime === "image/gif" ? "🎞️ GIF" : "📷 Photo") + (p.text ? " · " + p.text : "");
    case "file": return p.contact ? "👤 " + p.contact.name : p.voice ? `🎤 Voice message (${clock(p.voice.ms)})` : p.video ? `🎥 Video (${clock(p.video.ms)})` : "📎 " + (p.media?.name ?? "File");
    case "sticker": return "Sticker";
    case "locked": return "🔒 Message (waiting to unlock)";
    case "deleted": return "This message was deleted";
    default: return p.once ? "📷 View-once photo" : p.gif ? (p.gif.sticker ? "Sticker" : "🎞️ GIF") : p.poll ? "📊 " + p.poll.question : p.text ?? "";
  }
}

/** "Asha", "Asha and Bilal", "Asha, Bilal and Chirag". */
export const listed = (names) => (names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + " and " + names.at(-1));

const sameDay = (a, b) => a.toDateString() === b.toDateString();
export const time = (d) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export function day(d) {
  const now = new Date();
  if (sameDay(d, now)) return "Today";
  if (sameDay(d, new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", ...(d.getFullYear() !== now.getFullYear() && { year: "numeric" }) });
}
export const shortWhen = (d) => (sameDay(d, new Date()) ? time(d) : day(d).replace(/^\w+, /, ""));
export const size = (n) => (n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + " KB" : (n / 1024 / 1024).toFixed(1) + " MB");
/** The six characters of an invite code in a link, or typed by hand; null if there isn't one. */
export function inviteCode(input) {
  const s = input.trim();
  const raw = /[?&](?:c|join)=([A-Za-z0-9-]+)/.exec(s)?.[1] ?? /^gng:\/\/join\/([A-Za-z0-9-]+)/i.exec(s)?.[1] ?? (s.includes("://") ? "" : s);
  const code = raw.toUpperCase().replace(/^GNG:/, "").replace(/[^A-Z0-9]/g, "");
  return code.length === 6 ? code : null;
}

/** One to three emojis and nothing else: shown large. */
export const onlyEmoji = (t) => /^(?:\p{RI}\p{RI}|(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F)(?:\uFE0F|\p{EMod})?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{EMod}?)*)(?:\s?(?:\p{RI}\p{RI}|(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F)(?:\uFE0F|\p{EMod})?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{EMod}?)*)){0,2}$/u.test(t);

// --- contacts, as the vCard files every phone can open ---------------------------------------------------

const vEscape = (s) => s.replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n");
const vPlain = (s) => s.replace(/\\n/gi, " ").replace(/\\([\\;,])/g, "$1").trim();
export const vcard = ({ name, phones = [], emails = [] }) => ["BEGIN:VCARD", "VERSION:3.0", `N:;${vEscape(name)};;;`, `FN:${vEscape(name)}`,
  ...phones.map((p) => `TEL;TYPE=CELL:${vEscape(p)}`), ...emails.map((e) => `EMAIL:${vEscape(e)}`), "END:VCARD", ""].join("\r\n");
/** The people in a .vcf file. */
export function readVcards(text) {
  return text.replace(/=\r?\n(?==)/g, "").replace(/\r?\n[ \t]/g, "").split(/BEGIN:VCARD/i).slice(1).map((card) => {
    const all = (key) => [...card.matchAll(new RegExp(`^(?:item\\d+\\.)?${key}((?:;[^:\\r\\n]*)?):(.+)$`, "gim"))].map(([, how, v]) => {
      v = v.trim();
      if (!/QUOTED-PRINTABLE/i.test(how)) return vPlain(v);
      try { return vPlain(decodeURIComponent(v.replace(/%/g, "%25").replace(/=([0-9A-F]{2})/gi, "%$1"))); } catch { return vPlain(v); }
    }).filter(Boolean);
    const phones = [...new Set(all("TEL"))].slice(0, 5), emails = [...new Set(all("EMAIL"))].slice(0, 5);
    const name = all("FN")[0] || (all("N")[0] ?? "").split(";").slice(0, 2).reverse().join(" ").trim() || phones[0] || emails[0];
    return name && { name: name.slice(0, 80), phones, emails };
  }).filter(Boolean);
}

// --- classes (core/Timetable.kt); times are "HH:MM", days 1 (Monday) to 7 -------------------------------------

/** The day and time at college, wherever this browser is. */
export function campusNow(at = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at).map((x) => [x.type, x.value]));
  return { day: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday) + 1, time: `${p.hour}:${p.minute}`, date: at.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) };
}
export function classStatus(slots, { day, time: at }) {
  const today = slots.filter((s) => s.day === day).sort((a, b) => (a.starts < b.starts ? -1 : 1));
  return { now: today.find((s) => s.starts.slice(0, 5) <= at && at < s.ends.slice(0, 5)) ?? null, next: today.find((s) => s.starts.slice(0, 5) > at) ?? null };
}
const minutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** When nobody has a class on [day], in stretches of at least half an hour. */
export function freeTogether(slots, day, from = "09:00", to = "18:00") {
  const out = [];
  let at = from;
  for (const s of slots.filter((x) => x.day === day && x.ends.slice(0, 5) > from && x.starts.slice(0, 5) < to).sort((a, b) => (a.starts < b.starts ? -1 : 1))) {
    if (s.starts.slice(0, 5) > at) out.push([at, s.starts.slice(0, 5)]);
    if (s.ends.slice(0, 5) > at) at = s.ends.slice(0, 5);
  }
  if (to > at) out.push([at, to]);
  return out.filter(([a, b]) => minutes(b) - minutes(a) >= 30);
}
export function hhmm(t) {
  const h = Number(t.slice(0, 2)), m = t.slice(3, 5);
  return `${h % 12 || 12}${m === "00" ? "" : ":" + m}${h < 12 ? "am" : "pm"}`;
}

// --- days at college, as "YYYY-MM-DD" -------------------------------------------------------------------------

export const campusDate = (at = new Date()) => at.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const DAY = 86400_000;
export const daysUntil = (date, today = campusDate()) => Math.round((Date.parse(date) - Date.parse(today)) / DAY);
/** A stored date (no time, no zone) for people: "4 Mar". */
export const dateLabel = (date, options = { day: "numeric", month: "short" }) => new Date(date + "T00:00Z").toLocaleDateString([], { timeZone: "UTC", ...options });

/** Birthdays in the next two months, soonest first (core/Birthdays.kt). 29 February is kept on the 28th in other years. */
export function birthdays(people, today = campusDate()) {
  const thisYear = Number(today.slice(0, 4)), leap = (y) => new Date(Date.UTC(y, 1, 29)).getUTCMonth() === 1;
  const on = (birthday, y) => `${y}-${birthday.slice(5) === "02-29" && !leap(y) ? "02-28" : birthday.slice(5)}`;
  return people.filter((p) => /^\d{4}-\d\d-\d\d$/.test(p.birthday ?? "")).map((p) => {
    const next = on(p.birthday, thisYear) >= today ? on(p.birthday, thisYear) : on(p.birthday, thisYear + 1);
    return { person: p, next, days: daysUntil(next, today), turning: Number(next.slice(0, 4)) - Number(p.birthday.slice(0, 4)) };
  }).filter((b) => b.days <= 60).sort((a, b) => a.days - b.days);
}
export const inDays = (n) => (n < 0 ? "Done" : n === 0 ? "Today" : n === 1 ? "Tomorrow" : `In ${n} days`);
/** How worried to be about an exam (core/Exams.kt). */
export const urgency = (days) => (days < 0 ? "done" : days <= 2 ? "soon" : days <= 7 ? "near" : days <= 14 ? "upcoming" : "relaxed");

// --- reminders, worded like the phone's (core/Reminders.kt) ----------------------------------------------------

const PLAN_NAMES = { lunch: "Lunch", snacks: "Snacks", outing: "Outing", study: "Study session" }, EXAM_NAMES = { midterm: "Midterm", endterm: "Endterm", quiz: "Quiz", lab: "Lab exam" };
/** For plans [me] is in on, half an hour before, and exams the evening before: [{group, id, title, text}].
 * As on the server (migration 0014), not for what was only just added: that was announced already. */
export function reminders({ plans, exams }, me, now = new Date()) {
  const soon = plans.map((p) => [p, Date.parse(p.starts_at) - now]).filter(([p, ms]) => ms > 0 && ms <= 30 * 60_000 && Date.parse(p.created_at) <= Date.parse(p.starts_at) - 30 * 60_000 && p.rsvps.some((r) => r.user_id === me && r.answer === "in"))
    .map(([p, ms]) => ({ group: p.group_id, id: `plan:${p.id}:${p.starts_at}`, title: `${PLAN_NAMES[p.kind] ?? "Plan"} in ${Math.ceil(ms / 60_000)} min`, text: p.title + (p.place ? ` at ${p.place}` : "") }));
  const at = campusNow(now).time, evening = at >= "19:00" && at < "22:00", today = campusDate(now), seven = Date.parse(today + "T19:00+05:30");
  return [...soon, ...(evening ? exams.filter((x) => daysUntil(x.exam_date, today) === 1 && Date.parse(x.created_at) < seven).map((x) => ({ group: x.group_id, id: `exam:${x.id}:${x.exam_date}`, title: `${EXAM_NAMES[x.kind] ?? "Exam"} tomorrow`, text: x.subject })) : [])];
}

// --- view-once photos (ChatModels.kt): each person can open one once; opening it is recorded like a vote for option 0 ---

export const ONCE_TEXT = "📷 View-once photo. Update gng to open it.";
const ONCE_MS = 14 * 86400_000;
/** "ready", "opened" or "expired"; for one I sent, how many opened it. [members] and [opened] are user ids. */
export function onceState(m, me, members, opened, now = Date.now()) {
  const others = members.filter((id) => id !== m.userId);
  if (m.userId === me) return { opened: others.filter((id) => opened.has(id)).length, of: others.length };
  return opened.has(me) ? "opened" : now - m.at > ONCE_MS ? "expired" : "ready";
}
/** Whether the file can go from the server: everyone has opened it, or nobody can any more. */
export function onceDone(m, members, opened, now = Date.now()) {
  const others = members.filter((id) => id !== m.userId);
  return (others.length > 0 && others.every((id) => opened.has(id))) || now - m.at > ONCE_MS;
}

// --- attendance (core/Attendance.kt, data/Everyday.kt) ---

export function attendance(went, total, target = 75) {
  const onTrack = went * 100 >= target * total, canSkip = Math.max(0, Math.floor((went * 100) / target) - total), short = target * total - went * 100;
  const mustAttend = onTrack ? 0 : target === 100 ? null : Math.ceil(short / (100 - target));
  const advice = total === 0 ? "Nothing marked yet"
    : !onTrack ? (mustAttend === null ? `Can't get back to ${target}%` : mustAttend === 1 ? `Go to the next one to get back to ${target}%` : `Go to the next ${mustAttend} to get back to ${target}%`)
    : canSkip === 0 ? "Don't miss the next one" : canSkip === 1 ? "You can skip 1 class" : `You can skip ${canSkip} classes`;
  return { percent: total === 0 ? null : Math.floor((went * 100) / total), onTrack, canSkip, mustAttend, advice };
}
const subjectKey = (s) => s.trim().toLowerCase();
export const markOf = (marks, slot, date) => marks.find((m) => m.day === date && m.starts.slice(0, 5) === slot.starts.slice(0, 5) && subjectKey(m.subject) === subjectKey(slot.subject));
/** Per subject, however it's capitalised: what's marked, on top of what was attended before. */
export function attendanceBySubject(slots, marks, subjects) {
  const names = new Map();
  for (const x of [...slots, ...subjects, ...marks]) if (!names.has(subjectKey(x.subject))) names.set(subjectKey(x.subject), x.subject);
  return [...names].map(([key, subject]) => {
    const settings = subjects.find((s) => subjectKey(s.subject) === key) ?? { subject, went_before: 0, total_before: 0, target: 75 };
    const count = (status) => marks.filter((m) => subjectKey(m.subject) === key && m.status === status).length;
    return { subject, settings, target: settings.target, went: settings.went_before + count("went"), total: settings.total_before + count("went") + count("missed") };
  }).sort((a, b) => a.subject.localeCompare(b.subject));
}

// --- shared expenses, in paise (core/Expenses.kt) ---

/** Equal parts that add up exactly: the odd paise go to the first few. */
export function split(amount, people) {
  const each = Math.floor(amount / people.length), odd = amount % people.length;
  return Object.fromEntries(people.map((who, i) => [who, each + (i < odd ? 1 : 0)]));
}
/** Map of who is owed (positive) or owes (negative). */
export function balances(expenses) {
  const out = new Map(), add = (who, n) => out.set(who, (out.get(who) ?? 0) + n);
  for (const e of expenses) { add(e.paid_by, e.amount); for (const s of e.expense_shares) add(s.user_id, -s.amount); }
  return new Map([...out].filter(([, n]) => n !== 0));
}
/** Few payments that settle everything: whoever owes most pays whoever is owed most, and so on. */
export function settle(balance) {
  const order = (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1), out = [];
  let owed = [...balance].filter(([, n]) => n > 0).sort(order), owes = [...balance].filter(([, n]) => n < 0).map(([who, n]) => [who, -n]).sort(order);
  while (owed.length && owes.length) {
    const [[to, credit], ...o] = owed, [[from, debt], ...d] = owes, amount = Math.min(credit, debt);
    out.push({ from, to, amount });
    owed = [...o, [to, credit - amount]].filter(([, n]) => n > 0).sort(order);
    owes = [...d, [from, debt - amount]].filter(([, n]) => n > 0).sort(order);
  }
  return out;
}
/** "640", "640.5" or "₹1,240.50" in paise; null if it isn't an amount. */
export function parseRupees(text) {
  const m = /^(\d{1,7})(?:\.(\d{0,2}))?$/.exec(text.trim().replace(/^₹/, "").replaceAll(",", "").trim()), n = m && Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return n >= 1 && n <= 100_000_000 ? n : null;
}
export const rupees = (paise) => { const p = Math.abs(paise); return "₹" + Math.floor(p / 100) + (p % 100 ? "." + String(p % 100).padStart(2, "0") : ""); };

/** The first link in a message, as the phone finds it (core/LinkPreviews.kt). */
export function firstLink(text) {
  const link = /\b(https?:\/\/|www\.)[^\s<>"]+[^\s<>".,;:!?)\]]/i.exec(text ?? "")?.[0];
  return link ? (/^https:\/\//i.test(link) ? link : /^http:\/\//i.test(link) ? "https://" + link.slice(7) : "https://" + link) : null;
}

/** Whether a message can go to another chat: not view-once photos, and nothing this browser couldn't read. */
export const canForward = (m) => m.id > 0 && m.kind === "text" && !m.payload.once && ["text", "legacy", "image", "file", "sticker"].includes(m.payload.t);

// --- recovery codes (core/RecoveryCodes.kt) ---------------------------------------------------------------------

/** However it was typed: small letters, spaces, O for 0. Null if it can't be a code. */
export function recoveryCode(input) {
  const clean = input.toUpperCase().replace(/[^\p{L}\p{N}]/gu, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return /^[0-9A-HJKMNP-TV-Z]{25}$/.test(clean) ? clean : null;
}

// --- today's classes (core/Today.kt) ------------------------------------------------------------------------------

/** "Now, until 11am", "In 20 min", "At 2pm". */
export function whenLabel(slot, at) {
  const start = slot.starts.slice(0, 5), end = slot.ends.slice(0, 5);
  if (start <= at && at < end) return `Now, until ${hhmm(end)}`;
  const n = minutes(start) - minutes(at);
  return n >= 1 && n <= 45 ? `In ${n} min` : `At ${hhmm(start)}`;
}
/** Who's free right now, of people with classes today; nobody once the day's classes are over, or everyone would be. */
export function freeNow(slots, now) {
  const at = now.time, on = slots.filter((s) => s.day === now.day), by = Map.groupBy(on, (s) => s.user_id);
  if (!on.some((s) => s.ends.slice(0, 5) > at)) return [];
  return [...by].filter(([, all]) => !all.some((s) => s.starts.slice(0, 5) <= at && at < s.ends.slice(0, 5))).map(([id]) => id);
}
/** How long someone who's free stays free. */
export function freeUntil(slots, now) {
  const next = slots.filter((s) => s.day === now.day && s.starts.slice(0, 5) > now.time).map((s) => s.starts).sort()[0];
  return next ? `Until ${hhmm(next)}` : "No more classes today";
}
/** The first class today that has started and isn't marked yet. */
export const toMark = (slots, marks, now) => slots.filter((s) => s.day === now.day && s.starts.slice(0, 5) <= now.time).sort((a, b) => (a.starts < b.starts ? -1 : 1)).find((s) => !markOf(marks, s, now.date));
