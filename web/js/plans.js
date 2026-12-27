// The side panel's plans: quick suggestions, today's lunch, and exams.
import * as f from "./format.js";
import { FOOD_ICONS, iconOf, iconPick, suggest } from "./picks.js";
import { boredCard, expensesCard } from "./everyday.js";
import { attempt, avatar, confirmSheet, field, h, icon, iconButton, sheet } from "./ui.js";

const KINDS = { lunch: ["Lunch", "restaurant"], snacks: ["Snacks", "bakery_dining"], outing: ["Outing", "directions_car"], study: ["Study", "menu_book"], other: ["Other", "auto_awesome"] };
const TITLES = { lunch: "Lunch together?", snacks: "Evening snacks", study: "Group study" };
const EXAM_KINDS = { midterm: "Midsem", endterm: "Endsem", quiz: "Quiz", lab: "Lab", other: "Other" };
const PLACES = ["Mic Mac", "Nescafe", "Hostel mess", "Main canteen", "Rohini", "Outside"];

export async function plansPanel(app, chat) {
  const { be } = app, ids = chat.members.map((m) => m.user_id);
  const [plans, exams, slots, lunches, bored, money] = await Promise.all([be.plans(chat.gangId), be.exams(chat.gangId), be.classes(ids), be.lunchToday(), boredCard(app, chat), expensesCard(app, chat)]);
  const answers = [["in", "I'm in"], ["maybe", "Maybe"], ["out", "Can't"]];
  const free = f.freeTogether(slots, f.campusNow().day, "11:30", "16:00"), ate = lunches.filter((l) => ids.includes(l.user_id)), mine = ate.find((l) => l.user_id === be.me);
  return [
    h("div.kinds", { role: "group", ariaLabel: "New plan" }, Object.entries(KINDS).map(([kind, [label, i]]) => h("button", { type: "button", onclick: () => newPlan(app, chat, kind) }, icon(i), label))),
    slots.length > 0 && h("div.free-lunch", icon("schedule"), h("span", h("strong", "Free for lunch today"), h("small", free.length ? free.map(([a, b]) => `${f.hhmm(a)} to ${f.hhmm(b)}`).join(", ") : "Nobody's free at the same time today."))),
    bored, money,
    !plans.length && h("p.note", "Nothing coming up. Suggest lunch?"),
    plans.map((p) => {
      const at = new Date(p.starts_at), answer = p.rsvps.find((r) => r.user_id === be.me)?.answer;
      const going = p.rsvps.filter((r) => r.answer === "in").map((r) => chat.name(r.user_id).split(" ")[0]);
      return h("article.plan", h("div", icon((KINDS[p.kind] ?? KINDS.other)[1]), h("span", h("strong", p.title), h("small", "by " + chat.name(p.created_by))),
        p.created_by === be.me && iconButton("edit", "Change plan", () => newPlan(app, chat, p.kind, p)),
        p.created_by === be.me && iconButton("delete", "Delete plan", () => confirmSheet("Delete this plan?", "It disappears for everyone.", "Delete", () => attempt(async () => { await be.deletePlan(p.id); app.refreshPanel(); })))),
      h("p", `${f.day(at)}, ${f.time(at)}`, p.place && " · " + p.place), p.note && h("p.muted", p.note),
      h("div.segments", { role: "group", ariaLabel: "Are you coming?" }, answers.map(([a, label]) => h("button", { type: "button", ariaPressed: String(answer === a), onclick: () => attempt(async () => { await be.rsvp(p, a); app.refreshPanel(); }) }, label))),
      h("small", going.length ? `${going.length} going: ${going.join(", ")}` : "Nobody's in yet"));
    }),
    h("h4", "Today's lunch"),
    ate.map((l) => h("div.person.lunch", avatar(chat.name(l.user_id), chat.member(l.user_id)?.profiles.avatar_url, l.user_id), h("span", h("strong", l.dish), h("small", [chat.name(l.user_id), l.place].filter(Boolean).join(" · "))), icon(iconOf(FOOD_ICONS, l.emoji)))),
    !ate.length && h("p.note", "Nobody's posted lunch yet."),
    h("div.actions.start", h("button.tonal", { type: "button", onclick: () => logLunch(app, mine) }, mine ? "Change my lunch" : "What I ate")),
    h("h4", "Exams"),
    exams.map((x) => (x.created_by !== be.me ? examCard(x) : h("div.own-exam", examCard(x), iconButton("delete", `Delete ${x.subject}`, () => confirmSheet(`Delete ${x.subject}?`, "It disappears for everyone, and nobody is reminded of it. Its notes stay.", "Delete",
      () => attempt(async () => { await be.deleteExam(x.id); app.refreshPanel(); })))))),
    !exams.length && h("p.note", "No exams added."),
    h("div.actions.start", h("button.tonal", { type: "button", onclick: () => newExam(app, chat) }, "Add exam")),
  ];
}

/** With [onclick] it's something to pick; [more] is a line about it. */
export function examCard(x, { more, picked, onclick } = {}) {
  const days = f.daysUntil(x.exam_date);
  return h(onclick ? "button.exam" : "article.exam", { class: f.urgency(days), ...(onclick && { type: "button", ariaPressed: String(!!picked), onclick }) }, h("strong", f.inDays(days)), h("span", x.subject),
    h("small", [EXAM_KINDS[x.kind], f.dateLabel(x.exam_date, { weekday: "short", day: "numeric", month: "short" }), more].filter(Boolean).join(" · ")));
}

const localValue = (d) => new Date(d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
/** Lunch at one and snacks at half past five, today or else tomorrow; anything else in the next hour. */
export function usualTime(kind, now = new Date()) {
  const at = new Date(now);
  if (kind === "lunch") at.setHours(13, 0, 0, 0); else if (kind === "snacks") at.setHours(17, 30, 0, 0); else at.setHours(at.getHours() + 1, 0, 0, 0);
  if (at <= now) at.setDate(at.getDate() + 1);
  return at;
}
/** What to tell the chat when a plan is changed, or null if everyone still ends up in the right place at the right time. */
export function planMoved(old, to) {
  const at = new Date(to.starts_at);
  if (+at === +new Date(old.starts_at) && to.place === old.place) return null;
  return `📅 Changed plan: ${to.title}, ${at.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}, ${f.time(at)}${to.place ? ` at ${to.place}` : ""}`;
}
/** Makes a plan, or changes [old]. */
function newPlan(app, chat, kind, old) {
  sheet(old ? "Change plan" : kind === "other" ? "New plan" : `New ${KINDS[kind][0].toLowerCase()} plan`, (close) => {
    const title = h("input", { type: "text", name: "title", maxLength: 80, required: true, value: old?.title ?? TITLES[kind] ?? "", placeholder: "What's the plan?" });
    const place = h("input", { type: "text", name: "place", maxLength: 80, value: old ? old.place ?? "" : kind === "lunch" ? PLACES[0] : "", placeholder: "Mic Mac", autocomplete: "off" });
    const when = h("input", { type: "datetime-local", name: "when", required: true, value: localValue(old ? new Date(old.starts_at) : usualTime(kind)) });
    const note = h("input", { type: "text", name: "note", maxLength: 280, value: old?.note ?? "" });
    return h("form.stacked", { onsubmit: (e) => {
      e.preventDefault();
      attempt(async () => {
        const plan = { title: title.value.trim(), place: place.value.trim() || null, note: note.value.trim() || null, starts_at: new Date(when.value).toISOString() };
        if (old) await app.be.updatePlan(old.id, plan); else await app.be.addPlan({ group_id: chat.gangId, kind, ...plan });
        close(); app.refreshPanel();
        const news = old && planMoved(old, plan);
        // The plan is changed either way: where only admins may write, nobody hears about it in the chat.
        if (news) await app.be.send(app.be.draft(chat.gangId, { t: "text", text: news })).catch((e) => console.warn(e.message));
      });
    } }, field("What", title), field("When", when), field("Where", suggest(place, "places", PLACES)), field("Note", note), h("div.actions", h("button.primary", { type: "submit" }, old ? "Save" : "Send it to the gang")));
  });
}
function logLunch(app, old) {
  sheet("What's on the plate?", (close) => {
    const dish = h("input", { type: "text", name: "dish", maxLength: 60, required: true, value: old?.dish ?? "", placeholder: "Rajma chawal" });
    const place = h("input", { type: "text", name: "place", maxLength: 60, value: old?.place ?? "", placeholder: "Mic Mac", autocomplete: "off" });
    const icons = iconPick(FOOD_ICONS, iconOf(FOOD_ICONS, old?.emoji));
    return h("form.stacked", { onsubmit: (e) => {
      e.preventDefault();
      attempt(async () => { await app.be.logLunch({ dish: dish.value.trim(), place: place.value.trim(), icon: icons.value }); close(); app.refreshPanel(); });
    } }, field("Dish", dish), field("Where", suggest(place, "places", PLACES)), icons, h("p.muted", "All your gangs see it, today only."), h("div.actions", h("button.primary", { type: "submit" }, "Post it")));
  });
}
export function newExam(app, chat) {
  sheet("Add exam", (close) => {
    const subject = h("input", { type: "text", maxLength: 60, required: true, placeholder: "Operating Systems" });
    const kind = h("select", Object.entries(EXAM_KINDS).map(([v, l]) => h("option", { value: v }, l)));
    const date = h("input", { type: "date", required: true, min: f.campusDate() });
    return h("form.stacked", { onsubmit: (e) => {
      e.preventDefault();
      attempt(async () => { await app.be.addExam({ group_id: chat.gangId, subject: subject.value.trim(), kind: kind.value, exam_date: date.value }); close(); app.refreshPanel(); });
    } }, field("Subject", subject), field("Kind", kind), field("Date", date), h("div.actions", h("button.primary", { type: "submit" }, "Add exam")));
  });
}
