// The app around the chat: signing in, linking, the chat list, the side panel and settings.
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./config.js";
import { Backend } from "./backend.js";
import { Calls } from "./calls.js";
import { browserKeystore } from "./keystore.js";
import { Chat } from "./chat.js";
import * as f from "./format.js";
import * as library from "./library.js";
import { squareJpeg } from "./media.js";
import { attempt, avatar, busyButton, confirmSheet, field, friendly, gangAvatar, h, icon, iconButton, keepChildren, mark, menu, sheet, toast } from "./ui.js";

const DOWNLOAD = "https://github.com/KrishBnsl/gng/releases/latest";
const INVITE_BASE = "https://krishbnsl.github.io/gng/join/?c=";
const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const root = document.getElementById("app");
const params = new URLSearchParams(location.search);
let invite = f.inviteCode(params.get("join") ?? "");

const saved = JSON.parse(localStorage.getItem("gng:settings") ?? "{}");
const settings = { theme: "auto", receipts: true, notify: false, ...saved };
function saveSettings(change) {
  Object.assign(settings, change);
  localStorage.setItem("gng:settings", JSON.stringify(settings));
  applyTheme();
}
function applyTheme() {
  if (settings.theme === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = settings.theme;
}
applyTheme();

/** Drawn only when linking or inviting, so its library is only loaded then. */
async function qr(text) {
  const { default: qrcode } = await import("../vendor/qrcode.mjs");
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  const n = code.getModuleCount(), scale = 6, quiet = 4;
  const canvas = h("canvas.qr", { width: (n + quiet * 2) * scale, height: (n + quiet * 2) * scale, role: "img", ariaLabel: "QR code" });
  const g = canvas.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = "#14161d";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (code.isDark(y, x)) g.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
  return canvas;
}

// --- before you're in ---------------------------------------------------------------------------------

const landing = root.querySelector(".welcome"), freshLanding = landing.cloneNode(true);
function welcome(be) {
  // The one from index.html the first time, keeping what's been typed; a new one after logging out.
  const intro = landing.isConnected ? landing : freshLanding.cloneNode(true);
  const form = intro.querySelector("form");
  const [title, submit, swap, error] = ["h2", ".primary", ".swap", ".error"].map((s) => form.querySelector(s));
  let creating = false;
  const show = () => {
    title.textContent = creating ? "Create your account" : invite ? "Log in to join the gang" : "Log in";
    submit.textContent = creating ? "Create account" : "Log in";
    swap.textContent = creating ? "I already have an account" : "Create an account";
    form.password.autocomplete = creating ? "new-password" : "current-password";
    error.textContent = "";
  };
  swap.onclick = () => { creating = !creating; show(); };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!be) { error.textContent = "Chats aren't connected on this copy of the site yet. You can still try the demo."; return; }
    submit.disabled = true;
    error.textContent = "";
    try {
      const email = form.email.value.trim();
      if (creating && !await be.signUp(email, form.password.value)) {
        creating = false;
        show();
        error.textContent = "Check your email to confirm your account, then log in.";
      } else {
        if (!creating) await be.signIn(email, form.password.value);
        await enter(be);
      }
    } catch (x) {
      error.textContent = friendly(x);
    } finally {
      submit.disabled = false;
    }
  };
  for (const b of intro.querySelectorAll(".demo")) b.onclick = () => { b.disabled = true; attempt(demo).finally(() => { b.disabled = false; }); };
  show();
  for (const b of intro.querySelectorAll("button")) b.disabled = false; // they do something from here on
  root.className = "";
  document.documentElement.classList.remove("returning");
  if (!intro.isConnected) root.replaceChildren(intro);
}

const gate = (...children) => { root.className = "gate"; root.replaceChildren(h("main", h("div.brand", mark(), "gng"), ...children)); };

function profileForm(p, onSave, label) {
  let photo = p?.avatar_url ?? null;
  const name = h("input", { type: "text", name: "name", maxLength: 40, required: true, value: p?.display_name ?? "", autocomplete: "name" });
  const username = h("input", { type: "text", name: "username", maxLength: 20, pattern: "[A-Za-z0-9._]{3,20}", value: p?.username ?? "", title: "3 to 20 letters, digits, dots or underscores", placeholder: "Made from your name if left empty" });
  const status = h("input", { type: "text", name: "status", maxLength: 80, value: p?.status_text ?? "", placeholder: "in the library, do not disturb" });
  const picture = h("span");
  const draw = () => picture.replaceChildren(avatar(name.value, photo, p?.id ?? "me", "large"));
  const file = h("input", { type: "file", accept: "image/*", hidden: true });
  draw();
  const save = h("button.primary", { type: "submit" }, label);
  const form = h("form.stacked", h("div.photo-pick", picture, h("button.tonal", { type: "button", onclick: () => file.click() }, "Choose a photo"), file),
    field("Name", name), field("Username", username), field("Status", status), h("div.actions", save));
  form.photoBlob = null;
  file.onchange = () => attempt(async () => { form.photoBlob = await squareJpeg(file.files[0]); photo = URL.createObjectURL(form.photoBlob); draw(); });
  form.onsubmit = async (e) => {
    e.preventDefault();
    save.disabled = true;
    await attempt(() => onSave({ display_name: name.value.trim(), status_text: status.value.trim() || null, ...(username.value && { username: username.value.toLowerCase() }) }, form.photoBlob));
    save.disabled = false;
  };
  return form;
}
async function saveProfile(be, change, photo) {
  if (photo) change.avatar_url = await be.uploadAvatar(photo);
  await be.saveProfile(change);
}

/** Signed in: whatever is still missing (a profile, this browser's key), then the app. */
async function enter(be) {
  const profile = await be.myProfile();
  if (!profile) {
    return gate(h("h1", "What should your friends call you?"), profileForm(null, async (p, photo) => {
      // The profile has to exist before a photo can belong to it.
      await be.saveProfile(p);
      if (photo) await be.saveProfile({ ...p, avatar_url: await be.uploadAvatar(photo) });
      await enter(be);
    }, "Continue"));
  }
  if (!globalThis.isSecureContext || !await supportsKeys()) {
    return gate(h("h1", "This browser is too old for encrypted chats"), h("p", "Update it, or use a current Chrome, Edge, Firefox or Safari."));
  }
  if (!await be.unlock()) return linkScreen(be);
  await new App(be, profile).start();
}
const supportsKeys = () => crypto.subtle.generateKey({ name: "X25519" }, false, ["deriveBits"]).then(() => true, () => false);

async function linkScreen(be) {
  const code = h("div.qr-box", h("p.muted", "Making a code…"));
  let stopped = false;
  const me = await be.myProfile().catch(() => null);
  gate(h("h1", "Link this browser with your phone"),
    h("p", "Your chats are encrypted with a key that only your phone has. Scan this with gng to use it here too."),
    // A phone on another account would hand over that account's key, and this screen would wait forever.
    me && h("p", "You're logged in here as ", h("strong", me.display_name + (me.username ? ` (@${me.username})` : "")), ". Your phone has to be on the same account."),
    code,
    h("ol", h("li", "Open gng on your phone"), h("li", "Go to Settings, then Link a browser"), h("li", "Scan this code and confirm")),
    h("p.muted", "Only do this on a computer you trust: it can read and send your messages until you log out. No Link a browser in Settings? ",
      h("a", { href: DOWNLOAD, target: "_blank", rel: "noopener" }, "Update gng"), " first."),
    h("div.actions", h("button.text", { type: "button", onclick: async () => { stopped = true; await be.signOut(); welcome(be); } }, "Log out")));
  while (!stopped) {
    try {
      const link = await be.startLink();
      code.replaceChildren(await qr(link.code));
      // A fresh code every few minutes; the server forgets old ones too.
      for (const until = Date.now() + 5 * 60_000; !stopped && Date.now() < until;) {
        await new Promise((r) => setTimeout(r, 2000));
        if (!document.hidden && await be.finishLink(link)) { stopped = true; return enter(be); }
      }
    } catch (e) {
      console.error(e);
      toast(friendly(e));
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

async function demo() {
  const { startDemo } = await import("./demo.js");
  const be = await startDemo();
  invite = null;
  await new App(be, await be.myProfile(), true).start();
}

// --- the app -----------------------------------------------------------------------------------------------

class App {
  constructor(be, profile, isDemo = false) {
    Object.assign(this, { be, profile, isDemo, settings });
    this.convs = [];
    this.channelOrder = new Map();
    this.people = new Map([[profile.id, profile]]);
    this.last = new Map(); // conversation -> its newest message, decrypted
    this.chat = null;
    this.panel = null;
    this.calls = new Calls(be);
    this.libraryId = isDemo ? "demo" : be.me; // whose stickers and GIFs
    this.stopped = new AbortController(); // ends every listener below: linking again starts a new App
  }

  async start() {
    this.search = h("input", { type: "search", id: "search", placeholder: "Search chats and people", ariaLabel: "Search chats and people", oninput: () => this.onSearch(), onkeydown: (e) => {
      if (e.key === "Escape") { this.endSearch(); this.search.blur(); }
      if (e.key === "Enter" && this.searching) this.chatList.querySelector(".chat-row")?.click();
    } });
    this.chatList = h("nav.chat-list", { ariaLabel: "Chats" }, Array.from({ length: 5 }, () => h("i.ghost")));
    this.offline = h("div.offline", { role: "status", hidden: true }, icon("wifi_off"), "Reconnecting…");
    this.main = h("div.main");
    this.side = h("aside.panel", { hidden: true });
    this.meButton = h("button.my-button", { type: "button", title: "Settings", onclick: () => this.openSettings() });
    this.drawMe();
    root.className = "app";
    root.replaceChildren(h("div.sidebar", h("header", h("div.brand", mark(), "gng"), h("span.grow"),
      iconButton("add_comment", "New chat", (e) => menu(e.currentTarget, [
        ["person_search", "Message someone", () => this.findPeople()], ["group_add", "Start a gang", () => this.newGang()], ["key", "Join with a code", () => this.joinSheet()],
      ]))), h("label.search", icon("search"), this.search, h("kbd", { ariaHidden: "true" }, MAC ? "⌘K" : "Ctrl K")), this.offline, this.chatList,
    this.isDemo && h("div.demo-bar", h("span", "This is a demo with made-up friends."), h("button.primary", { type: "button", onclick: () => location.reload() }, "Leave demo")), this.meButton), this.main, this.side);
    this.emptyMain();
    this.closePanel();
    this.calls.addEventListener("change", () => this.onCall(), { signal: this.stopped.signal });
    this.listen();
    this.be.start();
    await this.refreshChats();
    addEventListener("hashchange", () => this.route(), { signal: this.stopped.signal });
    this.route();
    this.calls.load().catch((e) => console.warn("calls:", e.message));
    // Still sharing live from before a reload.
    if (localStorage.getItem(`gng:live:${this.be.me}`)) this.loadMap().then(() => this.sharing.resume(), () => {});
    if (!this.isDemo) attempt(() => this.be.shareHistory());
    if (invite) { const code = invite; invite = null; history.replaceState(null, "", location.pathname + location.hash); this.previewGang(code); }
  }

  drawMe() {
    const { display_name: name, username, avatar_url: photo, id } = this.profile;
    this.meButton.ariaLabel = `${name}, settings`;
    this.meButton.replaceChildren(avatar(name, photo, id, "small"), h("span", h("b", name), username && h("small", "@" + username)), icon("settings"));
  }
  emptyMain() { this.main.replaceChildren(h("div.empty", mark(), h("h2", "Pick a chat"), h("p", "Or start one: message someone, or get a gang together."))); }
  person(id) { return this.people.get(id); }
  convName(v) { return v.kind === "dm" ? this.person(v.other_user_id)?.display_name ?? "Someone" : v.kind === "channel" && !v.announcements ? "#" + v.name : v.name; }
  /** For outside the gang's own screen, where "#lunch" alone doesn't say whose. */
  fullName(v) { const gang = this.gangOf(v); return gang === v ? this.convName(v) : `${gang.name} · ${this.convName(v)}`; }
  gangOf(v) { return (v.parent_id && this.convs.find((x) => x.id === v.parent_id)) || v; }
  /** In the order they were made, wherever the talking is. */
  channelsOf(id) { const at = (x) => this.channelOrder.get(x.id) ?? Infinity; return this.convs.filter((x) => x.parent_id === id).sort((a, b) => at(a) - at(b)); }
  convAvatar(v) {
    if (v.kind === "channel") return h("span.avatar.gang.channel-face", { ariaHidden: "true" }, v.announcements ? icon("campaign") : "#");
    const p = v.kind === "dm" && this.person(v.other_user_id);
    return v.kind === "dm" ? avatar(p?.display_name ?? "?", p?.avatar_url, v.other_user_id ?? v.id) : gangAvatar(v);
  }

  // --- the chat list ---------------------------------------------------------------------------------------------

  async refreshChats() {
    const [convs, people] = await Promise.all([this.be.conversations(), this.be.people()]);
    people.forEach((p) => this.people.set(p.id, p));
    this.convs = convs;
    this.channelOrder = new Map(convs.filter((v) => v.parent_id).map((v, i) => [v.id, i]));
    // In a message request only the public card is visible, through the member list.
    await Promise.all(convs.filter((v) => v.kind === "dm" && !this.people.has(v.other_user_id)).map(async (v) => {
      for (const m of await this.be.members(v.id).catch(() => [])) if (!this.people.has(m.user_id)) this.people.set(m.user_id, m.profiles);
    }));
    this.drawChats();
    // The open channel was deleted: back to its gang.
    const open = this.chat?.conv;
    if (open?.parent_id && !convs.some((v) => v.id === open.id)) {
      if (convs.some((v) => v.id === open.parent_id)) this.open(open.parent_id); else this.closeChat();
    }
    const stale = convs.filter((v) => v.last_message_id && this.last.get(v.id)?.id !== v.last_message_id).map((v) => v.last_message_id);
    for (const m of await this.be.messagesById(stale).catch(() => [])) this.last.set(m.groupId, m);
    this.drawChats();
  }
  refreshSoon() { clearTimeout(this.soon); this.soon = setTimeout(() => this.refreshChats().catch((e) => console.warn(e.message)), 400); }

  lastLine(v) {
    const m = this.last.get(v.id);
    if (!m) return v.last_message_body ?? "";
    if (m.kind !== "text") return m.payload.text;
    const who = m.userId === this.be.me ? "You: " : v.kind === "dm" ? "" : (this.person(m.userId)?.display_name.split(" ")[0] ?? "Someone") + ": ";
    return who + f.preview(m.payload);
  }
  isMuted(v) { return v.muted_until && new Date(v.muted_until) > new Date(); }

  drawChats() {
    if (this.searching) return;
    // A gang's row stands for its channels too: whatever is newest in any of them, and everything unread.
    const newest = new Map(this.convs.filter((v) => !v.parent_id).map((v) => [v, [v, ...this.channelsOf(v.id).filter((c) => c.last_message_id)].reduce((a, b) => (Date.parse(b.last_message_at) > Date.parse(a.last_message_at) ? b : a))]));
    const row = (v) => {
      const all = [v, ...this.channelsOf(v.id)], last = newest.get(v), count = (list) => list.reduce((n, c) => n + c.unread_count, 0);
      const loud = count(all.filter((c) => !this.isMuted(c))), unread = loud || count(all);
      const open = all.some((c) => c.id === this.chat?.id), muted = this.isMuted(v), when = last.last_message_at ? f.shortWhen(new Date(last.last_message_at)) : "";
      const line = (last === v ? "" : this.convName(last) + " · ") + this.lastLine(last), tagged = all.some((c) => c.unread_mentions > 0), face = this.person(v.other_user_id)?.avatar_url ?? v.photo_url;
      return { key: v.id, sig: JSON.stringify([open, this.convName(v), muted, when, line, tagged, loud, unread, face, v.emoji]), build: () => h("a.chat-row", { href: "#c=" + v.id, class: open ? "open" : "" }, this.convAvatar(v),
        h("span.chat-text", h("span", h("strong", this.convName(v)), muted && icon("notifications_off", "Muted"), h("time", when)),
          h("span", h("span.last-line", line), tagged && h("b.badge", "@"), unread > 0 && h("b.badge", { class: loud ? "" : "quiet" }, unread > 99 ? "99+" : String(unread))))) };
    };
    const title = (text) => ({ key: text, sig: "", build: () => h("h2", text) });
    const asked = (v) => v.kind === "dm" && v.dm_status === "pending" && v.requested_by !== this.be.me;
    const top = [...newest.keys()].sort((a, b) => Date.parse(newest.get(b).last_message_at) - Date.parse(newest.get(a).last_message_at));
    const requests = top.filter(asked), chats = top.filter((v) => !asked(v));
    keepChildren(this.chatList, [...(requests.length ? [title("Message requests"), ...requests.map(row), title("Chats")] : []), ...chats.map(row),
      ...(this.convs.length ? [] : [{ key: "empty", sig: "", build: () => h("div.empty", h("p", "No chats yet. Start a gang, or join one with a code from a friend."),
        h("button.primary", { type: "button", onclick: () => this.newGang() }, "Start a gang"), h("button.tonal", { type: "button", onclick: () => this.joinSheet() }, "Join with a code")) }])]);
    const unread = this.convs.filter((v) => !this.isMuted(v)).reduce((n, v) => n + v.unread_count, 0);
    document.title = (unread ? `(${unread}) ` : "") + "gng";
    this.chat?.renderChannels();
  }
  clearUnread(id) {
    const v = this.convs.find((x) => x.id === id);
    if (v && (v.unread_count || v.unread_mentions)) { v.unread_count = v.unread_mentions = 0; this.drawChats(); }
  }

  onSearch() {
    const q = this.search.value.trim();
    this.searching = q.length > 0;
    clearTimeout(this.searchTimer);
    if (!q) return this.drawChats();
    const words = f.searchWords(q);
    const chats = this.convs.filter((v) => f.matches(words, this.convName(v)));
    const chatRows = chats.map((v) => h("a.chat-row", { href: "#c=" + v.id, onclick: () => this.endSearch() }, this.convAvatar(v), h("span.chat-text", h("strong", this.convName(v)), v.parent_id && h("span.last-line", this.gangOf(v).name))));
    const draw = (people) => this.chatList.replaceChildren(...(chatRows.length ? [h("h2", "Chats"), ...chatRows] : []), ...(people.length ? [h("h2", "People on gng"), ...people] : []),
      ...(chatRows.length || people.length ? [] : [h("p.note", "Nobody found")]));
    draw([]);
    this.searchTimer = setTimeout(async () => {
      if (q.length < 2) return;
      const found = await attempt(() => this.be.searchPeople(q));
      if (this.search.value.trim() === q && found) draw(found.map((p) => this.personRow(p, () => this.endSearch())));
    }, 300);
  }
  endSearch() { this.search.value = ""; this.searching = false; this.drawChats(); }
  personRow(p, before) {
    return h("button.chat-row", { type: "button", onclick: () => { before?.(); this.message(p); } }, avatar(p.display_name, p.avatar_url, p.id),
      h("span.chat-text", h("strong", p.display_name), h("span.last-line", [p.username && "@" + p.username, p.college].filter(Boolean).join(" · "))));
  }

  // --- opening chats ---------------------------------------------------------------------------------------------------

  route() {
    const id = /^#c=([\w-]+)$/.exec(location.hash)?.[1];
    if (!id) return this.closeChat(true);
    if (this.chat?.id === id) return;
    const v = this.convs.find((x) => x.id === id);
    if (!v) return this.closeChat();
    this.chat?.close();
    const chat = this.chat = new Chat(this, v);
    this.main.replaceChildren(chat.el);
    root.classList.add("chatting");
    this.drawChats();
    if (this.panel) this.togglePanel(this.panel, true);
    attempt(() => chat.open());
  }
  open(id) { location.hash = "c=" + id; }
  closeChat(routed) {
    if (!routed) return history.replaceState(null, "", location.pathname + location.search), this.closeChat(true);
    this.chat?.close();
    this.chat = null;
    this.closePanel();
    root.classList.remove("chatting");
    this.emptyMain();
    this.drawChats();
  }
  async message(p) {
    await attempt(async () => {
      const g = await this.be.openDm(p.id);
      if (!this.people.has(p.id)) this.people.set(p.id, p);
      await this.refreshChats();
      this.open(g.id);
    });
  }
  async afterRequest(id, accepted) {
    await this.refreshChats();
    this.closeChat();
    if (accepted) this.open(id);
  }

  // --- stickers on all my devices ---

  /** Quietly: stickers here work without it, also on a server that doesn't have the tables yet. */
  syncStickers() { return library.syncStickers(this.be, this.libraryId).catch((e) => { console.warn("stickers:", e.message); return false; }); }

  // --- calls ---

  /** The call screen is only loaded once there's a call. */
  async onCall() {
    this.chat?.renderCall();
    if (!this.calls.current || this.callScreen) return;
    this.callScreen = import("./call-view.js").then(({ callView }) => { this.closeCallScreen = this.stopped.signal.aborted ? null : callView(this, this.calls); });
    await attempt(() => this.callScreen);
  }
  call(v, video) { return this.calls.start(v.id, this.fullName(v), video); }
  onCallRow(row) {
    const v = this.convs.find((x) => x.id === row.group_id);
    const rings = v && !this.isMuted(v) && !(v.kind === "dm" && v.dm_status === "pending");
    const before = this.calls.current;
    this.calls.onRow(row, rings && { title: this.fullName(v), caller: this.person(row.started_by)?.display_name ?? "Someone", dm: v.kind === "dm", face: () => this.convAvatar(v) });
    if (this.calls.current && this.calls.current !== before) this.notifyCall(v, row);
  }
  notifyCall(v, row) {
    if (!settings.notify || this.isDemo || !document.hidden || !globalThis.Notification || Notification.permission !== "granted") return;
    const n = new Notification(this.fullName(v), { body: `${row.video ? "Video" : "Voice"} call`, tag: "call", icon: "icon.svg", requireInteraction: true });
    n.onclick = () => { focus(); n.close(); };
    this.calls.addEventListener("change", () => this.calls.current?.phase === "ringing" || n.close(), { signal: this.stopped.signal });
  }

  // --- live updates ---------------------------------------------------------------------------------------------------------

  listen() {
    const on = (type, fn) => this.be.addEventListener(type, (e) => Promise.resolve(fn(e.detail)).catch((x) => console.warn(type, x.message)), { signal: this.stopped.signal });
    on("message", async (row) => {
      const m = await this.be.decrypt(row);
      this.last.set(m.groupId, m);
      const v = this.convs.find((x) => x.id === m.groupId);
      if (this.chat?.id === m.groupId) this.chat.onMessage(m);
      if (!v) return this.refreshSoon();
      const seen = this.chat?.id === m.groupId && !document.hidden && this.chat.atBottom();
      if (m.userId !== this.be.me && !seen) { v.unread_count++; if (row.mentions?.includes(this.be.me)) v.unread_mentions++; }
      v.last_message_id = m.id;
      v.last_message_at = row.created_at;
      this.convs = [v, ...this.convs.filter((x) => x !== v)];
      this.drawChats();
      this.notify(v, m, row);
      if (m.kind === "system") this.refreshSoon();
    });
    on("changed", async (row) => {
      const m = await this.be.decrypt(row);
      if (this.last.get(m.groupId)?.id === m.id) { this.last.set(m.groupId, m); this.drawChats(); }
      if (this.chat?.id === m.groupId) this.chat.onChanged(m);
    });
    const here = (row) => this.chat?.id === row.group_id && this.chat;
    on("reaction", async (row) => { const c = here(row); if (c) c.setSmall(c.reactions, row.message_id, row.user_id, await this.be.openReaction(row)); });
    on("vote", async (row) => {
      const c = here(row);
      // My own echo while I'm still tapping would undo the newer tap.
      if (c && !(row.user_id === this.be.me && c.voting)) c.setSmall(c.votes, row.message_id, row.user_id, await this.be.openVote(row));
    });
    on("receipt", (row) => { here(row)?.onReceipt(row); if (row.user_id === this.be.me && !here(row)) this.refreshSoon(); });
    on("pin", (row) => here(row)?.refreshPins());
    on("group", () => this.refreshSoon());
    on("plan", (row) => { if (this.chat?.gangId === row.group_id && this.panel === "plans") this.refreshPanel(); });
    on("note", (row) => { if (this.chat?.gangId === row.group_id && this.panel === "notes") this.refreshPanel(); });
    on("call", (row) => this.onCallRow(row));
    // A key we were missing may have arrived: try the locked messages again.
    on("keys", (row) => {
      if (row.recipient_id !== this.be.me) return;
      clearTimeout(this.keyTimer);
      this.keyTimer = setTimeout(() => { this.last.clear(); this.refreshSoon(); this.chat?.refresh().catch(() => {}); }, 500);
    });
    on("unlinked", () => this.relink());
    let connected = true;
    on("status", ({ name, status }) => {
      if (name !== "chat") return;
      const now = status === "SUBSCRIBED";
      this.offline.hidden = now;
      if (now && !connected) this.catchUp();
      connected = now;
    });
    this.onVisible = () => { if (!document.hidden) { this.catchUp(); this.chat?.markSeen(); } };
    document.addEventListener("visibilitychange", this.onVisible, { signal: this.stopped.signal });
    addEventListener("online", this.onVisible, { signal: this.stopped.signal });
    addEventListener("keydown", (e) => {
      if (e.key.toLowerCase() !== "k" || !(MAC ? e.metaKey : e.ctrlKey) || document.querySelector("dialog[open]") || !this.search.checkVisibility()) return;
      e.preventDefault();
      this.search.select();
    }, { signal: this.stopped.signal });
  }
  /** After being away: anything realtime may have missed, and whether this browser is still linked. */
  async catchUp() {
    if (Date.now() - (this.caughtUp ?? 0) < 5000) return;
    this.caughtUp = Date.now();
    try {
      if (!await this.be.stillLinked()) return this.relink();
      await Promise.all([this.refreshChats(), this.chat?.refresh()]);
      if (!this.isDemo) await this.be.shareHistory();
    } catch (e) {
      console.warn(e.message);
    }
  }
  async relink() {
    if (this.relinking) return;
    this.relinking = true;
    this.stop();
    toast("You're using gng on another phone now. Link this browser again.");
    await linkScreen(this.be);
  }
  stop() {
    this.calls.stop();
    this.closeCallScreen?.();
    this.sharing?.pause();
    this.closePanel();
    this.chat?.close();
    this.chat = null;
    this.be.stop();
    this.stopped.abort();
    clearTimeout(this.soon);
    clearTimeout(this.keyTimer);
    location.hash = "";
  }

  notify(v, m, row) {
    if (!settings.notify || this.isDemo || !document.hidden || m.userId === this.be.me || !globalThis.Notification || Notification.permission !== "granted") return;
    if (this.isMuted(v) && !row.mentions?.includes(this.be.me)) return;
    const n = new Notification(this.fullName(v), { body: this.lastLine(v), tag: v.id, icon: "icon.svg" });
    n.onclick = () => { focus(); this.open(v.id); n.close(); };
  }
  onSent(m) {
    this.last.set(m.groupId, m);
    const v = this.convs.find((x) => x.id === m.groupId);
    if (v) { v.last_message_id = m.id; v.last_message_at = m.at.toISOString(); this.convs = [v, ...this.convs.filter((x) => x !== v)]; this.drawChats(); }
  }

  // --- the side panel: chat info, plans -------------------------------------------------------------------------------------------

  togglePanel(which = "info", keepOpen) {
    if (!this.chat || (this.panel === which && !keepOpen)) return this.closePanel();
    this.map?.close();
    this.map = null;
    this.panel = which;
    this.side.hidden = false;
    root.classList.add("with-panel");
    root.classList.toggle("with-map", which === "map");
    const tabs = which !== "info" && h("div.segments.panel-tabs", { role: "group", ariaLabel: "Show" }, [["plans", "Plans"], ["notes", "Notes"], ["classes", "Classes"], ["map", "Map"]].map(([id, label]) => h("button", { type: "button", ariaPressed: String(id === which), onclick: () => this.togglePanel(id, true) }, label)));
    this.side.replaceChildren(h("header", h("h2", { info: "Chat info", plans: "Plans and exams", notes: "Shared notes", classes: "Classes", map: "Campus map" }[which]), iconButton("close", "Close", () => this.closePanel())),
      ...(tabs ? [tabs] : []), this.panelBody = h("div.panel-body", h("p.note", "Loading…")));
    this.refreshPanel();
  }
  closePanel() { this.map?.close(); this.map = this.panel = null; this.side.hidden = true; root.classList.remove("with-panel", "with-map"); }
  async loadMap() {
    const map = await import("./map.js");
    this.sharing ??= new map.Sharing(this.be);
    return map;
  }
  async refreshPanel() {
    if (!this.panel || !this.chat) return;
    const { chat, panel, panelBody } = this;
    if (panel === "map") {
      if (this.map) return this.map.refresh();
      const map = await attempt(() => this.loadMap());
      if (map && this.panelBody === panelBody && this.panel && !this.map) { this.map = map.mapPanel(this, chat); panelBody.replaceChildren(this.map.el); }
      return;
    }
    const body = await attempt(async () => (panel === "plans" ? this.plansPanel(chat) : panel === "info" ? this.infoPanel(chat) : (await import("./study.js"))[panel === "notes" ? "notesPanel" : "classesPanel"](this, chat)));
    if (body && this.chat === chat && this.panelBody === panelBody) panelBody.replaceChildren(...body.flat(3).filter(Boolean));
  }

  async infoPanel(chat) {
    const v = this.convs.find((x) => x.id === chat.id) ?? chat.conv;
    const members = await this.be.members(v.id);
    const muted = this.isMuted(v);
    const action = (i, label, run, danger) => h("button.list-item", { type: "button", class: danger ? "bad" : "", onclick: run }, icon(i), label);
    const mute = (until) => attempt(async () => { await this.be.mute(v.id, until); await this.refreshChats(); this.refreshPanel(); });
    const hours = (n) => new Date(Date.now() + n * 3600_000).toISOString();
    return [
      h("div.hero", this.convAvatar(v), h("h3", this.convName(v)), v.kind === "dm" ? h("p.muted", this.person(v.other_user_id)?.username ? "@" + this.person(v.other_user_id).username : "") : v.parent_id && h("p.muted", this.gangOf(v).name)),
      v.kind === "channel" && !v.announcements && chat.canMake && action("edit", "Rename", () => this.channelSheet(chat, v)),
      v.kind === "gang" && action("person_add", "Invite people", () => this.inviteSheet(v)),
      muted ? action("notifications", "Unmute", () => mute(null))
        : h("button.list-item", { type: "button", onclick: (e) => menu(e.currentTarget, [["schedule", "For 8 hours", () => mute(hours(8))], ["today", "For a week", () => mute(hours(168))], ["notifications_off", "Until I turn it back on", () => mute(hours(24 * 3650))]]) }, icon("notifications_off"), "Mute"),
      v.kind === "dm" && action("verified_user", "Verify encryption", async () => {
        const code = await attempt(() => this.be.safetyCode(v.other_user_id));
        sheet("Safety code", () => code ? [h("p", `Compare this with ${this.convName(v)}, in person or on a call. If it matches on both sides, nobody is listening in.`), h("p.code", code)] : [h("p", "They haven't opened gng since encryption came in, so there's no code yet.")]);
      }),
      v.kind !== "dm" && [h("h4", members.length === 1 ? "1 member" : `${members.length} members`), members.map((m) => {
        const mine = m.user_id === this.be.me;
        return h("button.person", { type: "button", disabled: mine, onclick: () => this.message(m.profiles) }, avatar(m.profiles.display_name, m.profiles.avatar_url, m.user_id),
          h("span", h("strong", mine ? "You" : m.profiles.display_name), h("small", [m.role === "admin" && "Admin", m.profiles.status_text].filter(Boolean).join(" · "))));
      }), v.kind === "channel" ? chat.isAdmin && !v.announcements && action("delete", "Delete channel", () => confirmSheet(`Delete #${v.name}?`, "Its messages are gone for everyone, for good.", "Delete",
        () => attempt(async () => { await this.be.deleteChannel(v.id); this.open(v.parent_id); await this.refreshChats(); })), true) : action("logout", "Leave gang", () => confirmSheet(`Leave ${v.name}?`, "You won't get its messages any more. You need an invite to come back.", "Leave",
        () => attempt(async () => { await this.be.leave(v.id); this.closeChat(); await this.refreshChats(); })), true)],
    ];
  }

  async plansPanel(chat) {
    const everyday = await import("./everyday.js");
    const [plans, exams, bored, money] = await Promise.all([this.be.plans(chat.gangId), this.be.exams(chat.gangId), everyday.boredCard(this, chat), everyday.expensesCard(this, chat)]);
    const icons = { lunch: "restaurant", snacks: "bakery_dining", outing: "directions_car", study: "menu_book", other: "event" };
    const answers = [["in", "I'm in"], ["maybe", "Maybe"], ["out", "Can't"]];
    const today = new Date(); today.setHours(0, 0, 0, 0);
    return [
      h("div.actions.start", h("button.primary", { type: "button", onclick: () => this.newPlan(chat) }, "New plan"), h("button.tonal", { type: "button", onclick: () => this.newExam(chat) }, "Add exam")),
      ...bored, ...money,
      !plans.length && !exams.length && h("p.note", "Nothing coming up. Suggest lunch?"),
      plans.map((p) => {
        const at = new Date(p.starts_at), mine = p.rsvps.find((r) => r.user_id === this.be.me)?.answer;
        const going = p.rsvps.filter((r) => r.answer === "in").map((r) => chat.name(r.user_id).split(" ")[0]);
        return h("article.plan", h("div", icon(icons[p.kind] ?? "event"), h("span", h("strong", p.title), h("small", "by " + chat.name(p.created_by))),
          p.created_by === this.be.me && iconButton("delete", "Delete plan", () => confirmSheet("Delete this plan?", "It disappears for everyone.", "Delete", () => attempt(async () => { await this.be.deletePlan(p.id); this.refreshPanel(); })))),
        h("p", `${f.day(at)}, ${f.time(at)}`, p.place && " · " + p.place), p.note && h("p.muted", p.note),
        h("div.segments", { role: "group", ariaLabel: "Are you coming?" }, answers.map(([a, label]) => h("button", { type: "button", ariaPressed: String(mine === a), onclick: () => attempt(async () => { await this.be.rsvp(p, a); this.refreshPanel(); }) }, label))),
        h("small", going.length ? "Going: " + going.join(", ") : "Nobody's in yet"));
      }),
      exams.length > 0 && h("h4", "Exams"),
      exams.map((x) => {
        const date = new Date(x.exam_date + "T00:00"), days = Math.round((date - today) / 86400_000);
        return h("article.exam", { class: days <= 2 ? "soon" : "" }, h("strong", days < 0 ? "Yesterday" : days === 0 ? "Today" : days === 1 ? "Tomorrow" : `In ${days} days`), h("span", x.subject), h("small", f.day(date)));
      }),
    ];
  }
  newPlan(chat) {
    sheet("New plan", (close) => {
      const at = new Date(Date.now() + 3600_000); at.setMinutes(0, 0, 0);
      const local = new Date(at - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
      const kind = h("select", { name: "kind" }, [["lunch", "Lunch"], ["snacks", "Snacks"], ["outing", "Outing"], ["study", "Study"], ["other", "Something else"]].map(([v, l]) => h("option", { value: v }, l)));
      const title = h("input", { type: "text", maxLength: 80, required: true, placeholder: "Lunch together?" });
      const place = h("input", { type: "text", maxLength: 80, placeholder: "Mic Mac" });
      const when = h("input", { type: "datetime-local", required: true, value: local });
      const note = h("input", { type: "text", maxLength: 280 });
      return h("form.stacked", { onsubmit: (e) => {
        e.preventDefault();
        attempt(async () => {
          await this.be.addPlan({ group_id: chat.gangId, kind: kind.value, title: title.value.trim(), place: place.value.trim() || null, note: note.value.trim() || null, starts_at: new Date(when.value).toISOString() });
          close(); this.refreshPanel();
        });
      } }, field("What", title), field("Kind", kind), field("When", when), field("Where", place), field("Note", note), h("div.actions", h("button.primary", { type: "submit" }, "Send it to the gang")));
    });
  }
  newExam(chat) {
    sheet("Add exam", (close) => {
      const subject = h("input", { type: "text", maxLength: 60, required: true, placeholder: "Operating Systems" });
      const kind = h("select", [["midterm", "Midsem"], ["endterm", "Endsem"], ["quiz", "Quiz"], ["lab", "Lab"], ["other", "Other"]].map(([v, l]) => h("option", { value: v }, l)));
      const date = h("input", { type: "date", required: true });
      return h("form.stacked", { onsubmit: (e) => {
        e.preventDefault();
        attempt(async () => { await this.be.addExam({ group_id: chat.gangId, subject: subject.value.trim(), kind: kind.value, exam_date: date.value }); close(); this.refreshPanel(); });
      } }, field("Subject", subject), field("Kind", kind), field("Date", date), h("div.actions", h("button.primary", { type: "submit" }, "Add exam")));
    });
  }

  // --- channels ---

  /** Makes a channel in [chat]'s gang, or renames [channel]. */
  channelSheet(chat, channel) {
    sheet(channel ? "Rename channel" : "New channel", (close) => {
      const name = h("input", { type: "text", maxLength: 30, required: true, placeholder: "lunch", autocomplete: "off", value: channel?.name ?? "" });
      const adminsOnly = h("input", { type: "checkbox" });
      return h("form.stacked", { onsubmit: (e) => {
        e.preventDefault();
        attempt(async () => {
          const made = channel ? await this.be.renameChannel(channel.id, name.value.trim()) : await this.be.createChannel(chat.gangId, name.value, adminsOnly.checked);
          close();
          await this.refreshChats();
          if (channel) { Object.assign(chat.conv, { name: made.name }); chat.renderTitle(); this.refreshPanel(); } else this.open(made.id);
        });
      } }, field("Name", name), !channel && chat.isAdmin && h("label.switch", h("span", h("strong", "Only admins can post"), h("small", "Everyone in the gang can read it")), adminsOnly),
      !channel && h("p.muted", "Everyone in the gang is in it. They can mute it."), h("div.actions", h("button.primary", { type: "submit" }, channel ? "Save" : "Make channel")));
    });
  }

  // --- starting chats ---------------------------------------------------------------------------------------------------------------------

  findPeople() {
    sheet("Message someone", (close) => {
      const results = h("div.results");
      const show = (list, empty) => results.replaceChildren(...(list.length ? list.map((p) => this.personRow(p, close)) : [h("p.note", empty)]));
      let timer;
      const input = h("input", { type: "search", placeholder: "Name or @username", ariaLabel: "Name or username", oninput: () => {
        clearTimeout(timer);
        const q = input.value.trim();
        if (q.length < 2) return show(mates, "Type a name to find anyone on gng.");
        timer = setTimeout(async () => { const list = await attempt(() => this.be.searchPeople(q)); if (list && input.value.trim() === q) show(list, "Nobody found"); }, 250);
      } });
      const mates = [...this.people.values()].filter((p) => p.id !== this.be.me).sort((a, b) => a.display_name.localeCompare(b.display_name));
      show(mates, "Type a name to find anyone on gng.");
      return [input, results];
    });
  }
  newGang() {
    sheet("Start a gang", (close) => {
      const name = h("input", { type: "text", maxLength: 40, required: true, placeholder: "Hostel H4 Maggi Club" });
      const names = ["groups", "restaurant", "coffee", "local_pizza", "school", "computer", "sports_cricket", "sports_esports", "music_note", "rocket_launch", "celebration", "bolt"];
      let chosen = names[0];
      const icons = h("div.icon-pick", { role: "radiogroup", ariaLabel: "Icon" }, names.map((n) => h("button", { type: "button", role: "radio", ariaLabel: n.replaceAll("_", " "), ariaChecked: String(n === chosen), onclick: (e) => {
        chosen = n; for (const b of icons.children) b.ariaChecked = String(b === e.currentTarget);
      } }, icon(n))));
      return h("form.stacked", { onsubmit: (e) => {
        e.preventDefault();
        attempt(async () => { const g = await this.be.createGang(name.value.trim(), chosen); close(); await this.refreshChats(); this.open(g.id); this.inviteSheet(g); });
      } }, field("Name", name), icons, h("div.actions", h("button.primary", { type: "submit" }, "Start gang")));
    });
  }
  inviteSheet(v) {
    const link = INVITE_BASE + v.invite_code, box = h("div.qr-box");
    attempt(async () => box.append(await qr(link)));
    sheet("Invite people", () => [h("p", "Friends scan this with their phone's camera, open the link, or type the code in gng."), box, h("p.code", v.invite_code),
      h("div.actions", h("button.primary", { type: "button", onclick: () => attempt(async () => { await navigator.clipboard.writeText(link); toast("Link copied"); }) }, "Copy link"))]);
  }
  joinSheet() {
    sheet("Join a gang", (close) => {
      const code = h("input", { type: "text", autocomplete: "off", required: true, placeholder: "K7P2QX or an invite link" });
      return h("form.stacked", { onsubmit: (e) => {
        e.preventDefault();
        const c = f.inviteCode(code.value);
        if (!c) return toast("Codes have 6 letters and digits");
        close();
        this.previewGang(c);
      } }, field("Code", code), h("div.actions", h("button.primary", { type: "submit" }, "Continue")));
    });
  }
  async previewGang(code) {
    const g = await attempt(() => this.be.gangPreview(code));
    if (g === undefined) return;
    if (!g) return toast("No gang has that code");
    if (g.already_member) return this.open(g.id);
    sheet("Join this gang?", (close) => [h("div.hero", gangAvatar(g), h("h3", g.name), h("p.muted", g.member_count === 1 ? "1 member" : `${g.member_count} members`)),
      h("div.actions", h("button.text", { type: "button", onclick: close }, "Not now"), busyButton("button.primary", "Join", async () => { await this.be.joinGang(code); close(); await this.refreshChats(); this.open(g.id); }))]);
  }

  // --- settings ------------------------------------------------------------------------------------------------------------------------------

  openSettings() {
    sheet("Settings", (close) => {
      const toggle = (label, detail, key, before) => {
        const box = h("input", { type: "checkbox", checked: settings[key], onchange: async () => { if (box.checked && before && !await before()) box.checked = false; saveSettings({ [key]: box.checked }); } });
        return h("label.switch", h("span", h("strong", label), h("small", detail)), box);
      };
      return [
        profileForm(this.profile, async (p, photo) => {
          await saveProfile(this.be, p, photo);
          this.profile = await this.be.myProfile();
          this.people.set(this.be.me, this.profile);
          this.drawMe();
          toast("Saved");
        }, "Save profile"),
        h("h3", "Look"),
        h("div.segments", { role: "group", ariaLabel: "Theme" }, [["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]].map(([v, label]) => h("button", { type: "button", ariaPressed: String(settings.theme === v), onclick: (e) => {
          saveSettings({ theme: v }); for (const b of e.currentTarget.parentNode.children) b.ariaPressed = String(b === e.currentTarget);
        } }, label))),
        h("h3", "Notifications and privacy"),
        toggle("Notify me on this computer", "While gng is open in a tab", "notify", async () => {
          const ok = globalThis.Notification && await Notification.requestPermission() === "granted";
          if (!ok) toast("Allow notifications for this site in your browser first");
          return ok;
        }),
        toggle("Send read receipts", "When off, people see Delivered but not Read", "receipts"),
        h("p.muted", "On your phone, gng also rings and notifies you when it's closed. ", h("a", { href: DOWNLOAD, target: "_blank", rel: "noopener" }, "Get gng for Android")),
        !this.isDemo && h("div.actions", h("button.danger", { type: "button", onclick: () => {
          close();
          confirmSheet("Log out of this browser?", "Its copy of your key is removed. If you've never used gng on a phone, that's the only copy, and you won't be able to read your old messages again unless someone in the chat shares the keys.",
            "Log out", () => attempt(async () => { this.stop(); this.sharing?.stop(); await library.clear(this.libraryId).catch(() => {}); await this.be.signOut(); location.reload(); }));
        } }, "Log out")),
      ];
    });
  }
}

// --- start --------------------------------------------------------------------------------------------------------------------------------------

async function boot() {
  if (params.has("demo")) return demo();
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return welcome(null);
  const client = globalThis.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const be = new Backend(client, browserKeystore);
  if (await be.session()) await enter(be);
  else welcome(be);
}
boot().catch((e) => {
  console.error(e);
  gate(h("h1", "gng couldn't start"), h("p", friendly(e)), h("div.actions", h("button.primary", { type: "button", onclick: () => location.reload() }, "Try again")));
});
