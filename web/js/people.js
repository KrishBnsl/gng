// People: their card, your own profile, and the gang's squad with its birthdays.
import * as f from "./format.js";
import { ago, distance, howFar, mapsLink } from "./geo.js";
import { squareJpeg } from "./media.js";
import { suggest } from "./picks.js";
import { attempt, avatar, field, h, icon, iconButton, sheet } from "./ui.js";
import { viewPhoto } from "./viewer.js";

const COLLEGES = ["Delhi Technological University (DTU)", "Netaji Subhas University of Technology (NSUT)", "Indraprastha Institute of Information Technology (IIIT Delhi)",
  "Indira Gandhi Delhi Technical University for Women (IGDTUW)", "Indian Institute of Technology Delhi (IIT Delhi)", "Guru Gobind Singh Indraprastha University (GGSIPU)",
  "Maharaja Agrasen Institute of Technology (MAIT)", "Bharati Vidyapeeth's College of Engineering (BVCOE)", "University of Delhi (DU)", "Jamia Millia Islamia (JMI)", "Jawaharlal Nehru University (JNU)",
  "Shiv Nadar University", "Ashoka University", "Amity University", "Manipal Institute of Technology", "Vellore Institute of Technology (VIT)", "BITS Pilani"];

// --- someone's card ---------------------------------------------------------------------------------------

/** Photo, who they are, and ways to reach them. [p] is a profile, or as much of one as I may see. */
export function personCard(app, p) {
  const me = p.id === app.be.me, photo = p.avatar_url && /^(https|blob):/.test(p.avatar_url);
  const face = avatar(p.display_name, p.avatar_url, p.id, "huge");
  sheet("Profile", (close) => {
    const go = (i, label, run) => h("button.tonal", { type: "button", onclick: () => { close(); run(); } }, icon(i), label);
    const facts = [p.college, p.branch, p.year && `Year ${p.year}`].filter(Boolean).join(" · ");
    return [
      h("div.hero.card", photo ? h("button.face", { type: "button", ariaLabel: `Open ${p.display_name}'s photo`, onclick: () => viewPhoto(p.display_name, h("img", { src: p.avatar_url, alt: p.display_name })) }, face) : face,
        h("h3", p.display_name), p.username && h("p.muted", "@" + p.username), facts && h("p", facts), p.status_text && h("p.quoted", `“${p.status_text}”`),
        p.birthday && h("p.muted.with-icon", icon("cake"), "Birthday " + f.dateLabel(p.birthday, { day: "numeric", month: "long" }))),
      h("div.reach", app.blocked.has(p.id) ? h("p.muted", "You blocked them") : me ? go("edit", "Edit profile", () => app.openSettings())
        : [go("chat_bubble", "Message", () => app.message(p)), go("call", "Voice", () => app.callPerson(p, false)), go("videocam", "Video", () => app.callPerson(p, true))]),
      !me && h("div.actions", h("button.text", { type: "button", onclick: () => { close(); if (app.blocked.has(p.id)) app.setBlocked(p, false); else app.block(p); } }, icon("block"), app.blocked.has(p.id) ? "Unblock" : "Block")),
    ];
  });
}

// --- my profile ----------------------------------------------------------------------------------------------

export function profileForm(be, p, onSave, label) {
  let photo = p?.avatar_url ?? null;
  const name = h("input", { type: "text", name: "name", maxLength: 40, required: true, value: p?.display_name ?? "", autocomplete: "name" });
  const status = h("input", { type: "text", name: "status", maxLength: 80, value: p?.status_text ?? "", placeholder: "in the library, do not disturb" });
  const college = h("input", { type: "text", name: "college", maxLength: 80, value: p?.college ?? "", autocomplete: "off" });
  const branch = h("input", { type: "text", name: "branch", maxLength: 40, value: p?.branch ?? "", placeholder: "Software Engineering" });
  const year = h("select", { name: "year" }, h("option", { value: "" }, "Not set"), ["1st", "2nd", "3rd", "4th"].map((l, i) => h("option", { value: String(i + 1), selected: p?.year === i + 1 }, l + " year")));
  const birthday = h("input", { type: "date", name: "birthday", max: f.campusDate(), value: p?.birthday ?? "" });

  // Whether the username is free, a moment after typing.
  const verdict = h("small.verdict", { role: "status" });
  let timer, asked = 0;
  const username = h("input", { type: "text", name: "username", maxLength: 20, pattern: "[A-Za-z0-9._]{3,20}", value: p?.username ?? "", title: "3 to 20 letters, digits, dots or underscores", placeholder: "Made from your name if left empty", oninput: () => {
    clearTimeout(timer);
    const mine = ++asked, wanted = username.value.toLowerCase(), say = (text, how = "") => { verdict.textContent = text; verdict.className = "verdict " + how; };
    if (!wanted || wanted === p?.username) return say("");
    if (!/^[a-z0-9._]{3,20}$/.test(wanted)) return say("3 to 20 letters, digits, dots or underscores", "bad");
    say("Checking…");
    timer = setTimeout(() => be.usernameFree(wanted).then((free) => mine === asked && say(free ? `@${wanted} is free` : "That username is taken", free ? "good" : "bad"), () => mine === asked && say("")), 400);
  } });

  const picture = h("span"), remove = h("button.text", { type: "button", onclick: () => { form.photoBlob = photo = null; draw(); } }, "Remove");
  const draw = () => { picture.replaceChildren(avatar(name.value, photo, p?.id ?? "me", "large")); remove.hidden = !photo; };
  const file = h("input", { type: "file", accept: "image/*", hidden: true });
  const save = h("button.primary", { type: "submit" }, label);
  const form = h("form.stacked", h("div.photo-pick", picture, h("button.tonal", { type: "button", onclick: () => file.click() }, "Choose a photo"), remove, file),
    field("Name", name), field("Username", username), verdict, field("Status", status), field("College", suggest(college, "colleges", COLLEGES)),
    h("div.pair", field("Branch", branch), field("Year", year)), field("Birthday", birthday), h("p.muted", "Your gangs see your birthday, so someone can bring cake."), h("div.actions", save));
  form.photoBlob = null;
  draw();
  file.onchange = () => file.files[0] && attempt(async () => { form.photoBlob = await squareJpeg(file.files[0]); photo = URL.createObjectURL(form.photoBlob); draw(); });
  form.onsubmit = async (e) => {
    e.preventDefault();
    save.disabled = true;
    const text = (input) => input.value.trim() || null;
    await attempt(() => onSave({ display_name: name.value.trim(), status_text: text(status), college: text(college), branch: text(branch), year: Number(year.value) || null, birthday: birthday.value || null,
      ...(!photo && { avatar_url: null }), ...(username.value && { username: username.value.toLowerCase() }) }, form.photoBlob));
    save.disabled = false;
  };
  return form;
}

// --- the squad --------------------------------------------------------------------------------------------------

const DAY_COLORS = ["#ff5a7a", "#ffc93c", "#3ddc97", "#4d9fff", "#b388ff", "#ff8f3c"];
/** Paper falling over the page for a few seconds. */
export function confetti() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const canvas = h("canvas.confetti", { width: innerWidth, height: innerHeight, ariaHidden: "true" }), g = canvas.getContext("2d");
  const bits = Array.from({ length: 140 }, (_, i) => ({ x: Math.random() * innerWidth, y: -Math.random() * innerHeight * 0.6 - 10, fall: 2 + Math.random() * 3, sway: Math.random() * 6, spin: Math.random() * 6, size: 5 + Math.random() * 6, color: DAY_COLORS[i % DAY_COLORS.length] }));
  document.body.append(canvas);
  const start = performance.now();
  const step = (now) => {
    const t = (now - start) / 1000;
    if (t > 5) return canvas.remove();
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.globalAlpha = Math.min(1, 5 - t);
    for (const b of bits) {
      g.save();
      g.translate(b.x + Math.sin(t * 2 + b.sway) * 18, b.y + b.fall * t * 60);
      g.rotate(b.spin + t * 3);
      g.fillStyle = b.color;
      g.fillRect(-b.size / 2, (-b.size / 2) * Math.abs(Math.cos(t * 4 + b.spin)), b.size, b.size * Math.abs(Math.cos(t * 4 + b.spin)));
      g.restore();
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** Where I am, but only if this site may already ask: looking at the squad shouldn't bring up a question. */
async function quietlyHere() {
  if ((await navigator.permissions?.query({ name: "geolocation" }).catch(() => null))?.state !== "granted") return null;
  return new Promise((ok) => navigator.geolocation.getCurrentPosition(({ coords }) => ok({ lat: coords.latitude, lng: coords.longitude }), () => ok(null), { maximumAge: 60_000, timeout: 5000 }));
}

let celebrated = false; // once per visit is enough
export async function squadPanel(app, chat) {
  const { be } = app, members = chat.members, profiles = members.map((m) => ({ ...m.profiles, id: m.user_id }));
  const [presence, slots] = await Promise.all([be.presence(chat.gangId), be.classes(members.map((m) => m.user_id))]);
  const place = new Map(presence.map((r) => [r.user_id, r])), now = f.campusNow(), live = (r) => r?.lat != null && r.lng != null;
  const here = presence.some((r) => live(r) && r.user_id !== be.me) ? await quietlyHere() : null;
  const where = (r) => {
    if (!r) return "Not sharing";
    const at = Date.parse(r.updated_at), old = Date.now() - at > 45 * 60_000, spot = r.zone_name;
    return old ? `Last seen ${spot ? "at " + spot : "around"} · ${ago(at)}` : `${spot ? "At " + spot : live(r) ? "On the move" : "Not at a pinned spot"} · ${live(r) ? "live" : ago(at)}`;
  };
  const soon = f.birthdays(profiles), today = soon.filter((b) => b.days === 0);
  if (today.length && !celebrated) { celebrated = true; confetti(); }
  const order = [...members].sort((a, b) => (a.user_id === be.me) - (b.user_id === be.me) || live(place.get(b.user_id)) - live(place.get(a.user_id)) || place.has(b.user_id) - place.has(a.user_id));
  return [
    today.map(({ person: p, turning }) => h("article.birthday", icon("cake_fill"), h("span", h("strong", p.id === be.me ? `You turn ${turning} today` : `${p.display_name} turns ${turning} today`), h("small", p.id === be.me ? "Happy birthday!" : "Go wish them.")),
      p.id !== be.me && h("button.primary", { type: "button", onclick: () => app.message(p) }, "Message"))),
    h("h4", members.length === 1 ? "Just you so far" : `${members.length} in the squad`),
    order.map((m) => {
      const r = place.get(m.user_id), mine = m.user_id === be.me, own = slots.filter((s) => s.user_id === m.user_id), far = here && live(r) && !mine && howFar(distance(here, r));
      const at = f.classStatus(own, now), lesson = !own.length ? null : at.now ? `In ${at.now.subject} until ${f.hhmm(at.now.ends)}` : at.next ? `Free until ${f.hhmm(at.next.starts)}` : "No more classes today";
      return h("div.squad", h("button.person", { type: "button", onclick: () => app.openPerson(m.user_id, m.profiles) }, avatar(chat.name(m.user_id), m.profiles.avatar_url, m.user_id),
        h("span", h("strong", mine ? "You" : m.profiles.display_name), h("small", { class: live(r) ? "free" : "" }, where(r) + (far ? ` · ${far}` : "")), lesson && h("small", { class: at.now ? "busy" : "free" }, lesson), m.profiles.status_text && h("small", `“${m.profiles.status_text}”`))),
      live(r) && !mine && h("a.icon-button", { href: mapsLink(r), target: "_blank", rel: "noopener noreferrer", ariaLabel: `Find ${m.profiles.display_name} in Maps`, title: "Find in Maps" }, icon("near_me")),
      !mine && iconButton("chat_bubble", `Message ${m.profiles.display_name}`, () => app.message({ ...m.profiles, id: m.user_id })));
    }),
    soon.some((b) => b.days) && [h("h4", "Birthdays coming up"), soon.filter((b) => b.days).map(({ person: p, next, days, turning }) => h("button.person", { type: "button", onclick: () => app.openPerson(p.id, p) }, avatar(p.display_name, p.avatar_url, p.id),
      h("span", h("strong", p.id === be.me ? "You" : p.display_name), h("small", `${f.inDays(days)}, ${f.dateLabel(next)} · turns ${turning}`))))],
  ];
}
