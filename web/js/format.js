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
  if (["locked", "deleted", "sticker"].includes(p.t)) return "";
  if (p.t === "file") return p.voice ? "" : p.media?.name ?? "";
  return p.text ?? "";
}

/** One line for previews, notifications and quotes. */
export function preview(p) {
  switch (p.t) {
    case "image": return "📷 Photo" + (p.text ? " · " + p.text : "");
    case "file": return p.voice ? `🎤 Voice message (${clock(p.voice.ms)})` : "📎 " + (p.media?.name ?? "File");
    case "sticker": return "Sticker";
    case "locked": return "🔒 Message (waiting to unlock)";
    case "deleted": return "This message was deleted";
    default: return p.poll ? "📊 " + p.poll.question : p.text ?? "";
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
