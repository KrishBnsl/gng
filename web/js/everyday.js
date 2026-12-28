// The side panel's "I'm bored", shared expenses and attendance. The phone's side is Expenses.kt, PlansTab.kt and Attendance.kt.
import * as f from "./format.js";
import { attempt, avatar, busyButton, confirmSheet, field, h, icon, iconButton, sheet, toast } from "./ui.js";

const first = (chat, id, me) => (id === me ? "You" : chat.name(id).split(" ")[0]);

// --- I'm bored ---

/** Tells whoever isn't in class. */
export async function tellBored(app, gang) {
  const { asked, free_until } = await app.be.imBored(gang), till = f.time(new Date(free_until));
  toast(asked === 0 ? `Everyone's in class right now. They'll see it here until ${till}.` : asked === 1 ? "Told the 1 person who's free." : `Told ${asked} people who are free.`);
}

/** Nothing on a server that doesn't know about it yet. */
export async function boredCard(app, chat) {
  const list = await app.be.boredNow(chat.gangId).catch(() => null);
  if (!list) return [];
  const me = app.be.me, mine = list.find((b) => b.user_id === me), until = (b) => "Free until " + f.time(new Date(b.free_until));
  return [h("article.plan-card", h("div", icon("sentiment_satisfied"), h("span", h("strong", mine ? "The gang knows you're bored" : "Nothing to do?"), h("small", mine ? until(mine) : "Tells everyone who isn't in class")),
    mine ? h("button.tonal", { type: "button", onclick: () => attempt(async () => { await app.be.stopBored(chat.gangId); app.refreshPanel(); }) }, "Not any more")
      : busyButton("button.tonal", "I'm bored", async () => { await tellBored(app, chat.gangId); app.refreshPanel(); })),
  list.filter((b) => b.user_id !== me && chat.member(b.user_id)).map((b) => h("button.person", { type: "button", title: "Message", onclick: () => app.message(chat.member(b.user_id).profiles) }, avatar(chat.name(b.user_id), chat.member(b.user_id).profiles.avatar_url, b.user_id), h("span", h("strong", `${first(chat, b.user_id)} is bored`), h("small", until(b))))))];
}

// --- expenses ---

export async function expensesCard(app, chat) {
  const list = await app.be.expenses(chat.gangId).catch(() => null);
  if (!list) return [];
  const mine = f.balances(list).get(app.be.me) ?? 0;
  return [h("button.plan-card.money", { type: "button", onclick: () => attempt(() => expensesSheet(app, chat)) }, h("div", icon("receipt_long"), h("span", h("strong", "Split expenses"),
    h("small", { class: mine < 0 ? "bad" : "" }, !list.length ? "Lunch, cabs, trips: who owes whom" : mine > 0 ? `You're owed ${f.rupees(mine)}` : mine < 0 ? `You owe ${f.rupees(mine)}` : "You're all square")), icon("chevron_right")))];
}

export async function expensesSheet(app, chat) {
  const body = h("div.stacked"), me = app.be.me, gone = new Map(), who = (id) => (gone.has(id) ? gone.get(id).split(" ")[0] : first(chat, id, me));
  const changed = async () => { await draw(); app.refreshPanel(); };
  const draw = async () => {
    const [list, past] = await Promise.all([app.be.expenses(chat.gangId), app.be.pastExpensePeople(chat.gangId)]), owed = f.settle(f.balances(list));
    gone.clear(); past.forEach((p) => gone.set(p.id, p.display_name));
    const left = (t) => [t.from, t.to].filter((id) => gone.has(id));
    const line = (t) => (t.from === me ? `You owe ${who(t.to)} ${f.rupees(t.amount)}` : t.to === me ? `${who(t.from)} owes you ${f.rupees(t.amount)}` : `${who(t.from)} owes ${who(t.to)} ${f.rupees(t.amount)}`);
    const paid = (t) => confirmSheet(t.from === me ? `You paid ${who(t.to)} ${f.rupees(t.amount)}?` : t.to === me ? `${who(t.from)} paid you ${f.rupees(t.amount)}?` : `${who(t.from)} paid ${who(t.to)} ${f.rupees(t.amount)}?`, "gng doesn't move any money. This only marks it as settled, and tells the gang.", "Mark as paid",
      () => attempt(async () => { await app.be.addExpense(chat.gangId, { title: "Settled up", amount: t.amount, paidBy: t.from, shares: { [t.to]: t.amount }, payment: true }); await changed(); }));
    body.replaceChildren(...[
      h("div.actions.start", h("button.primary", { type: "button", onclick: () => addExpense(app, chat, changed) }, "Add an expense")),
      h("h4", "Settle up"),
      !owed.length && h("p.note", list.length ? "Everyone's square." : "Add the first one: who paid, and who it was for."),
      ...owed.sort((a, b) => [b.from, b.to].includes(me) - [a.from, a.to].includes(me)).map((t) => h("div.owes", h("span", line(t), left(t).length > 0 && h("small", left(t).map(who).join(" and ") + " left")), ([t.from, t.to].includes(me) || left(t).length === 2) && h("button.tonal", { type: "button", onclick: () => paid(t) }, "Paid"))),
      list.length > 0 && h("h4", "Everything so far"),
      ...list.map((e) => {
        const part = e.expense_shares.find((s) => s.user_id === me)?.amount, to = e.expense_shares[0]?.user_id;
        return h("div.owes", h("span", h("strong", e.kind === "payment" ? `${who(e.paid_by)} paid ${to === me ? "you" : who(to)} back` : e.title),
          h("small", [e.kind !== "payment" && `${who(e.paid_by)} paid`, e.kind !== "payment" && (part ? `your part ${f.rupees(part)}` : "not you"), f.shortWhen(new Date(e.created_at))].filter(Boolean).join(" · "))),
        h("b", f.rupees(e.amount)), e.created_by === me ? iconButton("delete", `Delete ${e.title}`, () => confirmSheet(`Delete ${e.title}, ${f.rupees(e.amount)}?`, "Everyone's balances change back.", "Delete", () => attempt(async () => { await app.be.deleteExpense(e.id); await changed(); }))) : h("span.gap"));
      }),
    ].filter(Boolean));
  };
  await draw();
  sheet("Split expenses", () => body);
}

function addExpense(app, chat, done) {
  const me = app.be.me, people = [...chat.members].sort((a, b) => (b.user_id === me) - (a.user_id === me) || chat.name(a.user_id).localeCompare(chat.name(b.user_id)));
  sheet("Add an expense", (close) => {
    const title = h("input", { type: "text", maxLength: 80, required: true, placeholder: "Lunch at Mic Mac" }), amount = h("input", { type: "text", inputMode: "decimal", maxLength: 12, required: true, placeholder: "640" });
    const payer = h("select", people.map((p) => h("option", { value: p.user_id }, first(chat, p.user_id, me))));
    const each = h("p.muted"), equally = h("input", { type: "checkbox", checked: true });
    const rows = people.map((p) => ({ id: p.user_id, on: h("input", { type: "checkbox", checked: true, ariaLabel: p.user_id === me ? "You share it" : `${chat.name(p.user_id)} shares it` }), part: h("input", { type: "text", inputMode: "decimal", maxLength: 12, ariaLabel: p.user_id === me ? "Your part" : `${chat.name(p.user_id)}'s part`, placeholder: "0", hidden: true }) }));
    /** Null until it adds up. */
    const shares = () => {
      const all = f.parseRupees(amount.value);
      if (!all) return null;
      if (equally.checked) { const on = rows.filter((r) => r.on.checked).map((r) => r.id); return on.length && all >= on.length ? f.split(all, on) : null; }
      const set = rows.filter((r) => r.part.value.trim() && r.part.value.trim() !== "0").map((r) => [r.id, f.parseRupees(r.part.value)]);
      return set.length && set.every(([, v]) => v) && set.reduce((sum, [, v]) => sum + v, 0) === all ? Object.fromEntries(set) : null;
    };
    const update = () => {
      const s = shares(), all = f.parseRupees(amount.value);
      rows.forEach((r) => { r.on.hidden = !equally.checked; r.part.hidden = equally.checked; });
      if (equally.checked) each.textContent = s ? `${f.rupees(Math.max(...Object.values(s)))} each` : "";
      else { const left = (all ?? 0) - rows.reduce((sum, r) => sum + (f.parseRupees(r.part.value) ?? 0), 0); each.textContent = !all || !left ? "" : left > 0 ? `${f.rupees(left)} left to share out` : `${f.rupees(left)} too much`; }
    };
    const form = h("form.stacked", { oninput: update, onsubmit: (e) => {
      e.preventDefault();
      const s = shares();
      if (!s) return toast(f.parseRupees(amount.value) ? "The parts have to add up to the total" : "That isn't an amount");
      attempt(async () => { await app.be.addExpense(chat.gangId, { title: title.value.trim(), amount: f.parseRupees(amount.value), paidBy: payer.value, shares: s }); close(); await done(); });
    } }, field("What for?", title), h("div.pair", field("How much? (₹)", amount), field("Who paid?", payer)),
    h("label.switch", h("span", h("strong", "Split equally")), equally),
    rows.map((r, i) => h("label.owes", h("span", first(chat, people[i].user_id, me)), r.on, r.part)), each, h("div.actions", h("button.primary", { type: "submit" }, "Add")));
    return form;
  });
}

// --- attendance: only mine ---

const LABELS = { went: "Went", missed: "Missed", cancelled: "Cancelled" };
/** Went, Missed or Cancelled for one of today's (or an earlier) class. */
export function markButtons(app, slot, date, marks) {
  const now = f.markOf(marks, slot, date)?.status;
  return h("div.segments.marking", { role: "group", ariaLabel: `${slot.subject}, ${f.hhmm(slot.starts)}` }, Object.entries(LABELS).map(([status, label]) => h("button", {
    type: "button", ariaPressed: String(now === status), onclick: () => attempt(async () => { await app.be.markClass(slot, date, now === status ? null : status, f.markOf(marks, slot, date)); app.refreshPanel(); }),
  }, label)));
}

export async function attendanceSheet(app, slots) {
  const body = h("div.stacked");
  const draw = async () => {
    const [marks, subjects] = await Promise.all([app.be.attendance(), app.be.attendanceSubjects()]), list = f.attendanceBySubject(slots, marks, subjects);
    body.replaceChildren(...[
      h("p.muted", "Only you can see this. Choose a subject to add what you'd attended before."),
      !list.length && h("p.note", "Add your classes first. Then mark each one Went or Missed."),
      ...list.map((s) => {
        const c = f.attendance(s.went, s.total, s.target), low = s.total > 0 && !c.onTrack;
        return h("button.plan-card.money", { type: "button", class: low ? "soon" : "", onclick: () => edit(s) }, h("div", h("span", h("strong", s.subject), h("small", c.advice)), h("b", c.percent == null ? "–" : c.percent + "%")),
          h("i.bar", h("i", { style: { width: (c.percent ?? 0) + "%" } })), s.total > 0 && h("small", `${s.went} of ${s.total}`));
      }),
      list.length > 0 && h("div.actions.start", h("button.text", { type: "button", onclick: () => confirmSheet("Start a new semester?", "All your attendance goes back to zero, and it can't be undone. Your classes stay.", "Clear attendance", () => attempt(async () => { await app.be.clearAttendance(); await draw(); app.refreshPanel(); })) }, "Start a new semester")),
    ].filter(Boolean));
  };
  const edit = (s) => sheet(s.subject, (close) => {
    const number = (value) => h("input", { type: "number", min: 0, max: 500, value: value || "" }), went = number(s.settings.went_before), total = number(s.settings.total_before);
    const target = h("select", [50, 60, 65, 70, 75, 80, 85, 90, 100].map((t) => h("option", { value: String(t), selected: t === s.target }, t + "%")));
    return h("form.stacked", { onsubmit: (e) => {
      e.preventDefault();
      if (Number(went.value) > Number(total.value)) return toast("You can't have attended more classes than there were");
      attempt(async () => { await app.be.setAttendanceSubject({ subject: s.settings.subject, went_before: Number(went.value), total_before: Number(total.value), target: Number(target.value) }); close(); await draw(); });
    } }, h("p.muted", "Before you started marking here"), h("div.pair", field("Attended", went), field("Out of", total)), field("You need", target), h("div.actions", h("button.primary", { type: "submit" }, "Save")));
  });
  await draw();
  sheet("Attendance", () => body);
}

/** On top of the chat list on days with classes: what's next, and one tap to say you went. Null when there's nothing to say. */
export function todayCard(app, { slots, marks }, done) {
  const now = f.campusNow(), { now: here, next } = f.classStatus(slots, now), current = here ?? next, unmarked = marks && f.toMark(slots, marks, now);
  if (!current && !unmarked) return null;
  const mark = (status) => attempt(async () => { await app.be.markClass(unmarked, now.date, status); await done(); });
  return h("section.today", { ariaLabel: "Today" },
    current && h("div", icon("school"), h("span", h("strong", [current.subject, current.room].filter(Boolean).join(" · ")), h("small", f.whenLabel(current, now.time)))),
    unmarked && h("div", h("span", `Went to ${unmarked.subject} at ${f.hhmm(unmarked.starts)}?`), h("button.primary", { type: "button", onclick: () => mark("went") }, "Yes"), h("button.tonal", { type: "button", onclick: () => mark("missed") }, "No")));
}
