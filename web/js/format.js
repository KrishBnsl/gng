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
  if (["locked", "deleted", "sticker"].includes(p.t) || p.gif) return "";
  if (p.contact) return p.contact.name;
  if (p.t === "file") return p.voice ? "" : p.media?.name ?? "";
  return p.text ?? "";
}

/** One line for previews, notifications and quotes. */
export function preview(p) {
  switch (p.t) {
    case "image": return (p.media?.mime === "image/gif" ? "🎞️ GIF" : "📷 Photo") + (p.text ? " · " + p.text : "");
    case "file": return p.contact ? "👤 " + p.contact.name : p.voice ? `🎤 Voice message (${clock(p.voice.ms)})` : "📎 " + (p.media?.name ?? "File");
    case "sticker": return "Sticker";
    case "locked": return "🔒 Message (waiting to unlock)";
    case "deleted": return "This message was deleted";
    default: return p.gif ? (p.gif.sticker ? "Sticker" : "🎞️ GIF") : p.poll ? "📊 " + p.poll.question : p.text ?? "";
  }
}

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
  return { day: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday) + 1, time: `${p.hour}:${p.minute}` };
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
