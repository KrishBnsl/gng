// The side panel about a chat: its people, and for a gang who may do what.
import { GANG_ICONS, iconOf, iconPick } from "./picks.js";
import { squareJpeg } from "./media.js";
import { attempt, avatar, confirmSheet, field, gangAvatar, h, icon, iconButton, menu, sheet, toast } from "./ui.js";

export async function infoPanel(app, chat) {
  const { be } = app, v = app.convs.find((x) => x.id === chat.id) ?? chat.conv, other = v.kind === "dm" && app.person(v.other_user_id);
  const [members, group] = await Promise.all([be.members(v.id), be.group(v.id)]);
  const muted = app.isMuted(v), admin = members.some((m) => m.user_id === be.me && m.role === "admin");
  const action = (i, label, run, danger) => h("button.list-item", { type: "button", class: danger ? "bad" : "", onclick: run }, icon(i), label);
  const mute = (until) => attempt(async () => { await be.mute(v.id, until); await app.refreshChats(); app.refreshPanel(); });
  const setRole = (m, role) => attempt(async () => { await be.setRole(v.id, m.user_id, role); toast(role === "admin" ? `${m.profiles.display_name} is an admin now` : `${m.profiles.display_name} isn't an admin any more`); await chat.refreshAccess(); app.refreshPanel(); });

  const person = (m) => {
    const mine = m.user_id === be.me;
    return h("div.squad", h("button.person", { type: "button", onclick: () => app.openPerson(m.user_id, m.profiles) }, avatar(m.profiles.display_name, m.profiles.avatar_url, m.user_id),
      h("span", h("strong", mine ? "You" : m.profiles.display_name), h("small", [m.role === "admin" && "Admin", m.profiles.status_text].filter(Boolean).join(" · ")))),
    admin && !mine && v.kind === "gang" && iconButton("more_vert", `Options for ${m.profiles.display_name}`, (e) => menu(e.currentTarget, [
      ["chat_bubble", "Message", () => app.message({ ...m.profiles, id: m.user_id })],
      m.role === "admin" ? ["admin_panel_settings", "Remove as admin", () => setRole(m, "member")] : ["admin_panel_settings", "Make admin", () => setRole(m, "admin")],
    ])));
  };
  /** One of the gang's two rules. Everyone sees them; admins change them. */
  const rule = (label, key, all) => {
    const now = group[`${key}_permission`] === "admins" ? "admins" : all;
    return h("div.rule", h("span", label), h("div.segments", { role: "group", ariaLabel: label }, [[all, "Everyone"], ["admins", "Only admins"]].map(([id, text]) => h("button", { type: "button", disabled: !admin, ariaPressed: String(now === id), onclick: () => attempt(async () => {
      await be.setPermissions(v.id, { [key]: id }); await chat.refreshAccess(); app.refreshPanel();
    }) }, text))));
  };
  return [
    h("div.hero", other ? h("button.face", { type: "button", ariaLabel: `About ${other.display_name}`, onclick: () => app.openPerson(other.id, other) }, app.convAvatar(v)) : app.convAvatar(v), h("h3", app.convName(v)),
      v.kind === "dm" ? h("p.muted", other?.username ? "@" + other.username : "") : v.parent_id && h("p.muted", app.gangOf(v).name)),
    v.kind === "gang" && chat.canMake && action("edit", "Edit name, photo and icon", () => editGang(app, chat, group)),
    v.kind === "channel" && !v.announcements && chat.canMake && action("edit", "Rename", () => app.channelSheet(chat, v)),
    v.kind === "gang" && action("person_add", "Invite people", () => app.inviteSheet(v)),
    muted ? action("notifications", "Unmute", () => mute(null)) : action("notifications_off", "Mute", (e) => app.muteMenu(e.currentTarget, mute)),
    v.kind === "dm" && action("verified_user", "Verify encryption", async () => {
      const code = await attempt(() => be.safetyCode(v.other_user_id));
      sheet("Safety code", () => code ? [h("p", `Compare this with ${app.convName(v)}, in person or on a call. If it matches on both sides, nobody is listening in.`), h("p.code", code)] : [h("p", "They haven't opened gng since encryption came in, so there's no code yet.")]);
    }),
    v.kind === "gang" && group && [h("h4", "Who can"), rule("Edit gang info", "edit", "members"), rule("Send messages", "message", "everyone"), !admin && h("p.note", "Only admins can change these.")],
    v.kind !== "dm" && [h("h4", members.length === 1 ? "1 member" : `${members.length} members`), members.map(person),
      v.kind === "channel" ? chat.isAdmin && !v.announcements && action("delete", "Delete channel", () => confirmSheet(`Delete #${v.name}?`, "Its messages are gone for everyone, for good.", "Delete",
        () => attempt(async () => { await be.deleteChannel(v.id); app.open(v.parent_id); await app.refreshChats(); })), true) : action("logout", "Leave gang", () => confirmSheet(`Leave ${v.name}?`, "You won't get its messages any more. You need an invite to come back.", "Leave",
        () => attempt(async () => { await be.leave(v.id); app.closeChat(); await app.refreshChats(); })), true)],
  ];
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
        chat.renderTitle(); app.refreshPanel();
      });
      save.disabled = false;
    } }, h("div.photo-pick", picture, h("button.tonal", { type: "button", onclick: () => file.click() }, "Choose a photo"), remove, file), field("Name", name), icons,
    h("p.muted", "The icon shows when there's no photo."), h("div.actions", save));
  });
}
