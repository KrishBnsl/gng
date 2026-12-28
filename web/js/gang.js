// What the top of a chat pulls down to: who you're talking to, or the gang, its people and who may do what.
import * as f from "./format.js";
import { GANG_ICONS, iconOf, iconPick } from "./picks.js";
import { squareJpeg } from "./media.js";
import { attempt, avatar, confirmSheet, field, gangAvatar, h, iconButton, menu, sheet, toast } from "./ui.js";

/** The bar above says the name, and the status or how many are here. */
export function aboutChat(chat) {
  const { app, be, members, group } = chat, v = app.convs.find((x) => x.id === chat.id) ?? chat.conv;
  const muted = app.isMuted(v), admin = members.some((m) => m.user_id === be.me && m.role === "admin");
  const action = (i, label, run) => iconButton(i, label, run, "about-button");
  const setRole = (m, role) => attempt(async () => { await be.setRole(v.id, m.user_id, role); toast(role === "admin" ? `${m.profiles.display_name} is an admin now` : `${m.profiles.display_name} isn't an admin any more`); await chat.refreshAccess(); });
  const remove = (m) => {
    const first = m.profiles.display_name.split(" ")[0];
    confirmSheet(`Remove ${first}?`, `${first} can't read or write here any more. After 24 hours they can ask to come back with the invite code, and an admin decides.`, "Remove", () => attempt(async () => { await be.removeMember(v.id, m.user_id); await chat.refreshAccess(); }));
  };
  const answer = (p, accept) => attempt(async () => { await be.answerRejoin(v.id, p.user_id, accept); await chat.refreshAccess(); });
  const mute = muted ? action("notifications", "Unmute", () => app.setMute(v, null)) : action("notifications_off", "Mute", (e) => app.muteMenu(e.currentTarget, (until) => app.setMute(v, until)));
  if (v.kind === "dm") {
    const p = { ...app.person(v.other_user_id), ...chat.member(v.other_user_id)?.profiles, id: v.other_user_id };
    const facts = [p.college, p.branch, p.year && `Year ${p.year}`].filter(Boolean).join(" · ");
    return [app.convAvatar(v), h("div.about-text", p.username && p.status_text && h("span", "@" + p.username), facts && h("span", facts),
      p.birthday && h("span", "Birthday " + f.dateLabel(p.birthday, { day: "numeric", month: "long" }))),
    h("div.about-buttons", p.display_name && action("badge", "Full profile", () => app.openPerson(p.id, p)), mute, p.display_name && (chat.isBlocked ? action("block", "Unblock", () => app.setBlocked(p, false)) : action("block", "Block", () => app.block(p))), action("verified_user", "Verify encryption", async () => {
      const code = await attempt(() => be.safetyCode(v.other_user_id));
      sheet("Safety code", () => code ? [h("p", `Compare this with ${app.convName(v)}, in person or on a call. If it matches on both sides, nobody is listening in.`), h("p.code", code)] : [h("p", "They haven't opened gng since encryption came in, so there's no code yet.")]);
    }))];
  }
  const person = (m) => {
    const mine = m.user_id === be.me, name = m.profiles.display_name, card = () => app.openPerson(m.user_id, chat.member(m.user_id)?.profiles), options = admin && !mine && v.kind === "gang";
    return h("button.about-person", { type: "button", ariaLabel: options ? `Options for ${name}` : `About ${mine ? "you" : name}`, onclick: (e) => options ? menu(e.currentTarget, [["badge", "Profile", card], ["chat_bubble", "Message", () => app.message({ ...m.profiles, id: m.user_id })],
      m.role === "admin" ? ["admin_panel_settings", "Remove as admin", () => setRole(m, "member")] : ["admin_panel_settings", "Make admin", () => setRole(m, "admin")],
      ["person_remove", "Remove from gang", () => remove(m)]]) : card() },
    avatar(name, m.profiles.avatar_url, m.user_id), h("strong", mine ? "You" : name.split(" ")[0]), m.role === "admin" && h("small", "Admin"));
  };
  /** One of the gang's two rules. Everyone sees them; admins change them. */
  const rule = (label, key, all) => {
    const now = group[`${key}_permission`] === "admins" ? "admins" : all;
    return h("div.rule", h("span", label), h("div.segments", { role: "group", ariaLabel: label }, [[all, "Everyone"], ["admins", "Only admins"]].map(([id, text]) => h("button", { type: "button", disabled: !admin, ariaPressed: String(now === id), onclick: () => attempt(async () => {
      await be.setPermissions(v.id, { [key]: id }); await chat.refreshAccess();
    }) }, text))));
  };
  const channel = v.kind === "channel";
  return [chat.requests?.length > 0 && h("div.about-requests", chat.requests.map((p) => h("div.answer-row", avatar(p.display_name, p.avatar_url, p.user_id), h("span", h("strong", p.display_name), h("small", "Wants to come back")),
    h("button.text", { type: "button", onclick: () => answer(p, false) }, "No"), h("button.tonal", { type: "button", onclick: () => answer(p, true) }, "Let in")))),
  h("div.about-people", members.map(person)),
    h("div.about-buttons", !channel && action("person_add", "Invite people", () => app.inviteSheet(v)), mute,
      !channel && chat.canMake && group && action("edit", "Edit gang", () => editGang(app, chat, chat.group)), channel && !v.announcements && chat.canMake && action("edit", "Rename", () => app.channelSheet(chat, v)),
      channel ? chat.isAdmin && !v.announcements && action("delete", "Delete channel", () => confirmSheet(`Delete #${v.name}?`, "Its messages are gone for everyone, for good.", "Delete",
        () => attempt(async () => { await be.deleteChannel(v.id); app.open(v.parent_id); await app.refreshChats(); }))) : action("logout", "Leave gang", () => confirmSheet(`Leave ${v.name}?`, "You won't get its messages any more. You need an invite to come back.", "Leave",
        () => attempt(async () => { await be.leave(v.id); app.closeChat(); await app.refreshChats(); })))),
    !channel && group && h("div.about-rules", rule("Who can edit gang info", "edit", "members"), rule("Who can send messages", "message", "everyone"), !admin && h("p", "Only admins can change these."))];
}

function editGang(app, chat, group) {
  sheet("Edit gang", (close) => {
    let blob = null, url = group.photo_url;
    const name = h("input", { type: "text", name: "gang", maxLength: 40, required: true, value: group.name }), icons = iconPick(GANG_ICONS, iconOf(GANG_ICONS, group.emoji));
    const picture = h("span"), remove = h("button.text", { type: "button", onclick: () => { blob = url = null; draw(); } }, "Remove");
    const draw = () => { picture.replaceChildren(gangAvatar({ ...group, photo_url: url, emoji: icons.value }, "large")); remove.hidden = !url; };
    const file = h("input", { type: "file", accept: "image/*", hidden: true, onchange: () => file.files[0] && attempt(async () => { blob = await squareJpeg(file.files[0]); url = URL.createObjectURL(blob); draw(); }) });
    const save = h("button.primary", { type: "submit" }, "Save");
    icons.addEventListener("click", draw);
    draw();
    return h("form.stacked", { onsubmit: async (e) => {
      e.preventDefault();
      save.disabled = true;
      await attempt(async () => {
        const g = await app.be.updateGang(group.id, { name: name.value.trim(), icon: icons.value, photo: blob, noPhoto: !url });
        Object.assign(chat.conv, { name: g.name, emoji: g.emoji, photo_url: g.photo_url });
        close();
        await app.refreshChats();
        chat.renderTitle();
      });
      save.disabled = false;
    } }, h("div.photo-pick", picture, h("button.tonal", { type: "button", onclick: () => file.click() }, "Choose a photo"), remove, file), field("Name", name), icons,
    h("p.muted", "The icon shows when there's no photo."), h("div.actions", save));
  });
}
