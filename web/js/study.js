// The side panel's shared notes and classes.
import { attendanceSheet, markButtons } from "./everyday.js";
import * as f from "./format.js";
import { examCard, newExam } from "./plans.js";
import { attempt, avatar, busyButton, confirmSheet, field, h, icon, iconButton, sheet, toast } from "./ui.js";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const webLink = (u) => { try { return /^https?:$/.test(new URL(u).protocol) ? new URL(u).href : null; } catch { return null; } };

// --- notes ---------------------------------------------------------------------------------------------

let picked = null; // the exam whose notes are showing, kept while the panel redraws
export async function notesPanel(app, chat) {
  const [everything, exams] = await Promise.all([app.be.notes(chat.gangId), app.be.exams(chat.gangId)]), me = app.be.me;
  const exam = exams.find((x) => x.id === picked), notes = exam ? everything.filter((n) => n.exam_id === exam.id) : everything;
  const subjects = Map.groupBy ? Map.groupBy(notes, (n) => n.subject) : notes.reduce((m, n) => m.set(n.subject, [...(m.get(n.subject) ?? []), n]), new Map());
  const open = (n) => attempt(async () => {
    const url = await app.be.noteUrl(n);
    if (!webLink(url) && !url.startsWith("blob:")) throw new Error("That link can't be opened");
    h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }).click();
  });
  const row = (n) => {
    const voted = n.votes.includes(me);
    return h("div.note-row", h("button.note-open", { type: "button", onclick: () => open(n) }, icon(n.link_url ? "link" : "description"),
      h("span", h("strong", n.title), h("small", `${chat.name(n.uploaded_by)} · ${n.link_url ? new URL(webLink(n.link_url) ?? "https://link").hostname.replace(/^www\./, "") : f.shortWhen(new Date(n.created_at))}`))),
    n.uploaded_by === me && iconButton("delete", "Delete note", () => confirmSheet("Delete this note?", "It disappears for everyone.", "Delete", () => attempt(async () => { await app.be.deleteNote(n); app.refreshPanel(); }))),
    h("button.vote", { type: "button", ariaPressed: String(voted), ariaLabel: `Helpful, ${n.votes.length}`, title: "Helpful", onclick: () => attempt(async () => { await app.be.voteNote(n, !voted); app.refreshPanel(); }) },
      icon(voted ? "thumb_up_fill" : "thumb_up"), String(n.votes.length)));
  };
  const count = (x) => { const n = everything.filter((y) => y.exam_id === x.id).length; return n === 1 ? "1 note" : `${n} notes`; };
  return [
    h("div.actions.start", h("button.primary", { type: "button", onclick: () => addNote(app, chat, exams, exam) }, "Add a note"), h("button.tonal", { type: "button", onclick: () => newExam(app, chat) }, "Add exam")),
    exams.length > 0 && h("div.exams", exams.map((x) => examCard(x, { more: count(x), picked: x === exam, onclick: () => { picked = x === exam ? null : x.id; app.refreshPanel(); } }))),
    exam && h("p.showing", `Notes for ${exam.subject}`, h("button.text", { type: "button", onclick: () => { picked = null; app.refreshPanel(); } }, "Show all")),
    !notes.length && h("p.note", exam ? "No notes for this exam yet. Be the hero." : "Nothing here yet. Add notes, past papers or a link worth keeping."),
    [...subjects].map(([subject, list]) => [h("h4", subject), list.sort((a, b) => b.votes.length - a.votes.length).map(row)]),
  ];
}
function addNote(app, chat, exams, exam) {
  sheet("Add a note", (close) => {
    const subject = h("input", { type: "text", maxLength: 60, required: true, placeholder: "Data Structures", value: exam?.subject ?? "" });
    const forExam = h("select", { name: "exam", onchange: () => { subject.value ||= exams.find((x) => x.id === forExam.value)?.subject ?? ""; } }, h("option", { value: "" }, "General"), exams.map((x) => h("option", { value: x.id, selected: x === exam }, `${x.subject}, ${f.dateLabel(x.exam_date)}`)));
    const title = h("input", { type: "text", maxLength: 100, required: true, placeholder: "Unit 3 handwritten notes" });
    const link = h("input", { type: "url", maxLength: 2000, placeholder: "Drive, YouTube or any link" });
    const chosen = h("span.muted", "No file chosen");
    const file = h("input", { type: "file", hidden: true, onchange: () => { chosen.textContent = file.files[0]?.name ?? "No file chosen"; if (file.files[0] && !title.value) title.value = file.files[0].name.replace(/\.\w+$/, "").slice(0, 100); } });
    const save = h("button.primary", { type: "submit" }, "Add it");
    return h("form.stacked", { onsubmit: async (e) => {
      e.preventDefault();
      const url = link.value.trim() && webLink(link.value.trim());
      if (!file.files[0] && !url) return toast("Add a link or choose a file");
      save.disabled = true;
      await attempt(async () => {
        await app.be.addNote({ group: chat.gangId, subject: subject.value.trim(), title: title.value.trim(), exam: forExam.value || null, ...(file.files[0] ? { file: file.files[0] } : { link: url }) });
        close(); app.refreshPanel();
      });
      save.disabled = false;
    } }, exams.length > 0 && field("For", forExam), field("Subject", subject), field("Title", title), field("Link", link),
    h("div.photo-pick", h("button.tonal", { type: "button", onclick: () => file.click() }, "Or choose a file"), chosen, file),
    h("p.muted", "Everyone in this chat can open it. Unlike messages, notes aren't end-to-end encrypted."), h("div.actions", save));
  });
}

// --- classes ---------------------------------------------------------------------------------------------

let day = null; // the one being looked at, kept while the panel redraws
export async function classesPanel(app, chat) {
  const me = app.be.me, [slots, marks] = await Promise.all([app.be.classes(chat.members.map((m) => m.user_id)), app.be.attendance().catch(() => null)]), now = f.campusNow();
  day ??= Math.min(now.day, 6);
  const of = (id) => slots.filter((s) => s.user_id === id), people = chat.members.filter((m) => of(m.user_id).length);
  const status = (id) => {
    const s = f.classStatus(of(id), now);
    return s.now ? [`In ${s.now.subject}${s.now.room ? ", " + s.now.room : ""} until ${f.hhmm(s.now.ends)}`, "busy"] : [s.next ? `Free until ${f.hhmm(s.next.starts)}` : "No more classes today", "free"];
  };
  const free = f.freeTogether(slots, day), mine = of(me).filter((s) => s.day === day).sort((a, b) => (a.starts < b.starts ? -1 : 1));
  // This week's date for the chosen day; what hasn't started yet can't be marked.
  const date = new Date(Date.parse(now.date) + (day - now.day) * 86400_000).toISOString().slice(0, 10), started = (s) => day < now.day || (day === now.day && s.starts.slice(0, 5) <= now.time);
  const without = chat.members.length - people.length;
  return [
    h("h4", "Right now"),
    people.map((m) => { const [text, how] = status(m.user_id); return h("div.person", avatar(chat.name(m.user_id), m.profiles.avatar_url, m.user_id), h("span", h("strong", chat.name(m.user_id)), h("small", { class: how }, text))); }),
    without > 0 && h("p.note", people.length ? `${without} ${without === 1 ? "person hasn't" : "people haven't"} added their classes` : "Nobody has added their classes yet. Start with yours below."),
    h("div.segments.days", { role: "group", ariaLabel: "Day" }, DAYS.slice(0, 6).map((d, i) => h("button", { type: "button", ariaPressed: String(day === i + 1), ariaLabel: d, onclick: () => { day = i + 1; app.refreshPanel(); } }, d.slice(0, 3)))),
    people.length > 1 && [h("h4", `Everyone's free on ${DAYS[day - 1]}`), free.length ? h("ul.free", free.map(([a, b]) => h("li", `${f.hhmm(a)} to ${f.hhmm(b)}`))) : h("p.note", "No gap of half an hour between 9am and 6pm")],
    h("h4", `Your classes on ${DAYS[day - 1]}`),
    mine.map((s) => [h("div.class-row", h("time", f.hhmm(s.starts), h("small", f.hhmm(s.ends))), h("span", h("strong", s.subject), s.room && h("small", s.room)),
      iconButton("close", `Remove ${s.subject}`, () => attempt(async () => { await app.be.removeClass(s.id); app.refreshPanel(); }))), marks && started(s) && markButtons(app, s, date, marks)]),
    !mine.length && h("p.note", "None"),
    h("div.actions.start", h("button.tonal", { type: "button", onclick: () => addClass(app) }, "Add a class"), marks && h("button.tonal", { type: "button", onclick: () => attempt(() => attendanceSheet(app, of(me))) }, "Attendance")),
  ];
}
function addClass(app) {
  sheet("Add a class", (close) => {
    const subject = h("input", { type: "text", maxLength: 40, required: true, placeholder: "DSA" }), room = h("input", { type: "text", maxLength: 20, placeholder: "SPS-12" });
    const on = h("select", DAYS.slice(0, 6).map((d, i) => h("option", { value: String(i + 1), selected: day === i + 1 }, d)));
    const from = h("input", { type: "time", required: true, value: "09:00" }), to = h("input", { type: "time", required: true, value: "10:00" });
    return h("form.stacked", { onsubmit: (e) => {
      e.preventDefault();
      if (to.value <= from.value) return toast("It has to end after it starts");
      attempt(async () => { await app.be.addClass({ day: Number(on.value), starts: from.value, ends: to.value, subject: subject.value.trim(), room: room.value.trim() || null }); day = Number(on.value); close(); app.refreshPanel(); });
    } }, field("Subject", subject), field("Day", on), h("div.pair", field("From", from), field("To", to)), field("Room", room),
    h("p.muted", "All your gangs see your classes, so they can find a time that works."), h("div.actions", h("button.primary", { type: "submit" }, "Add class")));
  });
}
