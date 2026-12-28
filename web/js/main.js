// The app around the chat: signing in, linking, the chat list, the side panel and settings.
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./config.js";
import { Backend } from "./backend.js";
import { Calls } from "./calls.js";
import { browserKeystore } from "./keystore.js";
import { Chat } from "./chat.js";
import { Outbox } from "./outbox.js";
import { Rooms } from "./room-view.js";
import * as f from "./format.js";
import * as library from "./library.js";
import { personCard, profileForm, squadPanel } from "./people.js";
import { GANG_ICONS, iconPick } from "./picks.js";
import { cameraFor, colours, edge, faces, freeDrawer, growFrom, Turn, narrow, todayDrawer } from "./tide.js";
import { Hidden, hideSheet, unlockSheet } from "./hidden.js";
import { attempt, avatar, busyButton, confirmSheet, field, friendly, gangAvatar, h, icon, iconButton, keepChildren, longPresses, mark, menu, sheet, toast } from "./ui.js";

const DOWNLOAD = "https://github.com/KrishBnsl/gng/releases/latest";
const INVITE_BASE = "https://krishbnsl.github.io/gng/join/?c=";
const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const root = document.getElementById("app");
const params = new URLSearchParams(location.search);
let invite = f.inviteCode(params.get("join") ?? "");

const saved = JSON.parse(localStorage.getItem("gng:settings") ?? "{}");
const settings = { theme: "auto", accent: "blue", receipts: true, notify: false, previews: true, reminders: true, ...saved };
function saveSettings(change) {
  Object.assign(settings, change);
  localStorage.setItem("gng:settings", JSON.stringify(settings));
  applyTheme();
}
function applyTheme() {
  if (settings.theme === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = settings.theme;
  if (settings.accent === "blue") delete document.documentElement.dataset.accent;
  else document.documentElement.dataset.accent = settings.accent;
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

const NOT_CONNECTED = "Chats aren't connected on this copy of the site yet. You can still try the demo.";
const landing = root.querySelector(".welcome"), freshLanding = landing.cloneNode(true);
function welcome(be) {
  // The one from index.html the first time, keeping what's been typed; a new one after logging out.
  const intro = landing.isConnected ? landing : freshLanding.cloneNode(true);
  const form = intro.querySelector("form");
  const [title, submit, swap, error, byCode] = ["h2", ".primary", ".swap", ".error", ".by-code"].map((s) => form.querySelector(s));
  let creating = false, scan = null;
  const show = () => {
    title.textContent = creating ? "Create your account" : invite ? "Log in to join the gang" : "Log in";
    submit.textContent = creating ? "Create account" : "Log in";
    swap.textContent = creating ? "I already have an account" : "Create an account";
    form.password.autocomplete = creating ? "new-password" : "current-password";
    byCode.textContent = scan ? "Use my email instead" : "Log in with a QR code";
    byCode.hidden = creating;
    for (const e of form.querySelectorAll(".field, .primary, .swap")) e.hidden = !!scan;
    error.textContent = "";
  };
  byCode.onclick = async () => {
    if (scan) { scan.remove(); scan = null; return show(); }
    if (!be) { error.textContent = NOT_CONNECTED; return; }
    if (!globalThis.isSecureContext || !await supportsKeys()) { error.textContent = "This browser is too old for encrypted chats. Update it first."; return; }
    if (scan) return; // clicked twice
    const box = h("div.qr-box", h("p.muted", "Making a code…")), mine = scan = h("div.stacked", box,
      h("ol", h("li", "Open gng on your phone"), h("li", "Go to Settings, then Link a browser"), h("li", "Scan this code and confirm")),
      h("p.muted", "Only on a computer you trust: it stays logged in until you log out."));
    show();
    error.before(mine);
    const done = await waitForPhone(box, () => be.startLink("login"), (link) => be.finishLogin(link), () => scan !== mine || !mine.isConnected, (e) => {
      if (!/take_web_login/.test(e.message)) return false;
      mine.remove(); scan = null; show(); // the database hasn't got migration 0021 yet
      error.textContent = "QR login isn't switched on yet. Use your email and password.";
      return true;
    });
    if (done) await attempt(() => enter(be));
  };
  swap.onclick = () => { creating = !creating; show(); };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!be) { error.textContent = NOT_CONNECTED; return; }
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

async function saveProfile(be, change, photo) {
  if (photo) change.avatar_url = await be.uploadAvatar(photo);
  await be.saveProfile(change);
}

/** Signed in: whatever is still missing (a profile, this browser's key), then the app. */
async function enter(be) {
  const profile = await be.myProfile();
  if (!profile) {
    return gate(h("h1", "What should your friends call you?"), profileForm(be, null, async (p, photo) => {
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

/**
 * Keeps a code from [start] in [box] until the phone has answered it ([finish]): true then, false once [over] says to
 * stop. [failed] may say an error can't be helped by trying again.
 */
async function waitForPhone(box, start, finish, over, failed = () => false) {
  let renew = false, wake;
  const pause = (ms) => new Promise((r) => { wake = r; setTimeout(r, ms); });
  // Asked for a new code: the old one stops working, as the key that opens its answer is dropped.
  const again = h("button.text", { type: "button", onclick: () => { renew = true; again.disabled = true; wake?.(); } }, "New code");
  while (!over()) {
    try {
      renew = false;
      const link = await start();
      box.replaceChildren(await qr(link.code), again);
      again.disabled = false;
      // A fresh code every few minutes; the server forgets old ones too.
      for (const until = Date.now() + 5 * 60_000; !over() && !renew && Date.now() < until;) {
        await pause(2000);
        if (!document.hidden && !over() && !renew && await finish(link)) return true;
      }
    } catch (e) {
      console.error(e);
      if (failed(e)) return false;
      toast(friendly(e));
      await pause(5000);
    }
  }
  return false;
}

async function linkScreen(be) {
  const code = h("div.qr-box", h("p.muted", "Making a code…"));
  let stopped = false;
  const [me, backup] = await Promise.all([be.myProfile().catch(() => null), be.canRestore().catch(() => false)]); // an older server has no backups
  const useCode = () => sheet("Use your recovery code", (close) => {
    const input = h("input", { type: "text", name: "recovery", maxLength: 40, required: true, autocomplete: "off", spellcheck: false, placeholder: "XXXXX-XXXXX-XXXXX-XXXXX-XXXXX" }), save = h("button.primary", { type: "submit" }, "Open my chats");
    return h("form.stacked", { onsubmit: async (e) => {
      e.preventDefault();
      save.disabled = true;
      await attempt(async () => {
        if (!await be.restore(input.value)) return toast("That's not the right code. Check it and try again.");
        stopped = true; close(); await enter(be);
      });
      save.disabled = false;
    } }, h("p", "The one you saved when you turned on Chat backup in gng on your phone."), field("Recovery code", input), h("div.actions", save));
  });
  gate(h("h1", "Link this browser with your phone"),
    h("p", "Your chats are encrypted with a key that only your phone has. Scan this with gng to use it here too."),
    // A phone on another account would hand over that account's key, and this screen would wait forever.
    me && h("p", "You're logged in here as ", h("strong", me.display_name + (me.username ? ` (@${me.username})` : "")), ". Your phone has to be on the same account."),
    code,
    h("ol", h("li", "Open gng on your phone"), h("li", "Go to Settings, then Link a browser"), h("li", "Scan this code and confirm")),
    h("p.muted", "Only do this on a computer you trust: it can read and send your messages until you log out. No Link a browser in Settings? ",
      h("a", { href: DOWNLOAD, target: "_blank", rel: "noopener" }, "Update gng"), " first."),
    h("div.actions", backup && h("button.tonal", { type: "button", onclick: useCode }, "Use my recovery code"), h("button.text", { type: "button", onclick: async () => { stopped = true; await be.signOut(); welcome(be); } }, "Log out")));
  if (await waitForPhone(code, () => be.startLink(), (link) => be.finishLink(link), () => stopped)) { stopped = true; await enter(be); }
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
    this.recent = new Map();
    this.tabsKey = `gng:tabs:${isDemo ? "demo" : be.me}`; // the order I dragged channels into, on this computer
    this.tabOrder = JSON.parse(localStorage.getItem(this.tabsKey) ?? "{}");
    this.people = new Map([[profile.id, profile]]);
    this.outbox = new Outbox(be, { show: (m) => { if (this.chat?.id === m.groupId) this.chat.take(m); this.rooms.onMessage(m); }, sent: (m) => this.onSent(m), wrong: (e) => toast(friendly(e)) });
    this.blocked = new Map(); // people I've blocked, by id
    this.pinnedKey = `gng:pinned:${isDemo ? "demo" : be.me}`; // chats kept at the top, on this computer
    this.pinned = new Set(JSON.parse(localStorage.getItem(this.pinnedKey) ?? "[]"));
    this.filter = "all";
    this.hidden = new Hidden(isDemo ? "demo" : be.me);
    this.colours = new Map();
    this.last = new Map(); // conversation -> its newest message, decrypted
    this.chat = null;
    this.panel = null;
    this.calls = new Calls(be);
    this.libraryId = isDemo ? "demo" : be.me; // whose stickers and GIFs
    this.stopped = new AbortController(); // ends every listener below: linking again starts a new App
    this.rooms = new Rooms(this);
  }

  async start() {
    this.search = h("input", { type: "search", id: "search", placeholder: "Search chats and people", ariaLabel: "Search chats and people", oninput: () => this.onSearch(), onkeydown: (e) => {
      if (e.key === "Escape") { this.endSearch(); this.search.blur(); }
      if (e.key === "Enter" && this.searching) this.chatList.querySelector(".chat-row")?.click();
    } });
    this.chatList = h("nav.chat-list", { ariaLabel: "Chats" }, Array.from({ length: 5 }, () => h("i.ghost")));
    this.todayBox = h("div");
    this.filters = h("div.filters", { role: "group", ariaLabel: "Show" });
    this.offline = h("div.offline", { role: "status", hidden: true }, icon("wifi_off"), "Reconnecting…");
    this.main = h("div.main");
    // On a phone the panel covers everything, so the keyboard stays in it.
    this.panelOverlay = matchMedia("(max-width: 760px)");
    this.panelOverlay.addEventListener("change", () => this.updatePanelMode(), { signal: this.stopped.signal });
    this.side = h("aside.panel", { hidden: true, onkeydown: (e) => { if (e.key === "Escape" && this.main.inert) this.closePanel(); } });
    this.meButton = h("button.my-button", { type: "button", title: "Settings", onclick: () => this.openSettings() });
    this.drawMe();
    root.className = "app";
    const held = () => { clearTimeout(this.holding); };
    this.logo = h("button.logo", { type: "button", title: "gng", onpointerdown: () => { held(); this.holding = setTimeout(() => (this.hidden.inside ? this.lock() : unlockSheet(this)), 500); }, onpointerup: held, onpointerleave: held, onpointercancel: held, oncontextmenu: (e) => e.preventDefault() }, "gng");
    this.dockLeft = h("div");
    this.freeButton = h("button.dock-free", { type: "button", ariaExpanded: "false", onclick: () => { if (document.querySelector(".drawer")) this.closeDrawer?.(); else this.closeDrawer = freeDrawer(this, this.freeButton); } });
    this.drawFree();
    root.replaceChildren(h("div.sidebar", h("header", this.logo, h("span.grow"),
      iconButton("add_comment", "New chat", (e) => menu(e.currentTarget, [
        ["person_search", "Message someone", () => this.findPeople()], ["group_add", "Start a gang", () => this.newGang()], ["key", "Join with a code", () => this.joinSheet()], ["photo_camera", "Send a photo", () => attempt(() => cameraFor(this))],
      ]))), h("label.search", icon("search"), this.search, h("kbd", { ariaHidden: "true" }, MAC ? "⌘K" : "Ctrl K")), this.todayBox, this.filters, this.offline, this.chatList,
    this.isDemo && h("div.demo-bar", h("span", "This is a demo with made-up friends."), h("button.primary", { type: "button", onclick: () => location.reload() }, "Leave demo")), h("div.dock", this.dockLeft, this.freeButton, this.meButton)), this.main, this.side);
    const sidebar = root.querySelector(".sidebar");
    sidebar.append(edge(sidebar, (side) => saveSettings({ side })));
    this.emptyMain();
    this.closePanel();
    this.onLock();
    matchMedia("(max-width: 760px)").addEventListener("change", () => this.drawChats(), { signal: this.stopped.signal });
    this.calls.addEventListener("change", () => this.onCall(), { signal: this.stopped.signal });
    this.listen();
    longPresses(this.stopped.signal);
    this.be.start();
    await this.refreshChats();
    addEventListener("hashchange", () => this.route(true), { signal: this.stopped.signal });
    this.route();
    this.calls.load().catch((e) => console.warn("calls:", e.message));
    // Still sharing live from before a reload.
    if (localStorage.getItem(`gng:live:${this.be.me}`)) this.loadMap().then(() => this.sharing.resume(), () => {});
    if (!this.isDemo) attempt(() => this.be.shareHistory());
    this.loadToday();
    const reminding = setInterval(() => { this.remind(); this.drawToday(); }, 30_000);
    this.stopped.signal.addEventListener("abort", () => clearInterval(reminding));
    this.remind();
    if (invite) { const code = invite; invite = null; history.replaceState(null, "", location.pathname + location.hash); this.previewGang(code); }
  }

  drawMe() {
    const { display_name: name, username, avatar_url: photo, id } = this.profile;
    this.meButton.ariaLabel = `${name}, settings`;
    this.meButton.replaceChildren(avatar(name, photo, id, "small"), h("span", h("b", "You")), icon("settings"));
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

  async refreshChats(refreshPreviews = false) {
    const [convs, people, blocks] = await Promise.all([this.be.conversations(), this.be.people(), this.be.blocks()]);
    people.forEach((p) => this.people.set(p.id, p));
    this.blocked = new Map(blocks.map((p) => [p.id, p]));
    const open = this.chat?.conv, gang = open && this.gangOf(open).name;
    this.convs = convs;
    this.colours = colours(convs);
    this.channelOrder = new Map(convs.filter((v) => v.parent_id).map((v, i) => [v.id, i]));
    // In a message request only the public card is visible, through the member list.
    await Promise.all(convs.filter((v) => v.kind === "dm" && !this.people.has(v.other_user_id)).map(async (v) => {
      for (const m of await this.be.members(v.id).catch(() => [])) if (!this.people.has(m.user_id)) this.people.set(m.user_id, m.profiles);
    }));
    this.drawChats();
    if (this.rooms.conv && !convs.some((v) => v.id === this.rooms.conv.id)) this.rooms.leave();
    // The open channel was deleted: back to its gang. Or I'm not in there at all any more.
    if (open && this.chat?.conv === open && !convs.some((v) => v.id === open.id)) {
      if (convs.some((v) => v.id === open.parent_id)) this.open(open.parent_id);
      else {
        this.closeChat();
        if (open.kind !== "dm" && await this.be.removal(open.parent_id ?? open.id).catch(() => null)) toast(`You were removed from ${gang}`);
      }
    }
    const previews = new Map(this.last);
    const stale = convs.filter((v) => v.last_message_id && (refreshPreviews || previews.get(v.id)?.id !== v.last_message_id)).map((v) => v.last_message_id);
    for (const m of await this.be.messagesById(stale).catch(() => [])) {
      if (this.last.get(m.groupId) === previews.get(m.groupId)) this.last.set(m.groupId, m); // unless something newer came in meanwhile
    }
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
    const focused = document.activeElement?.closest(".chat-list a")?.hash;
    // The open card pops out once. If it's redrawn meanwhile it carries on from there, and later messages don't repeat it.
    if (this.popped !== this.chat?.gangId) { this.popped = this.chat?.gangId; this.poppedAt = performance.now(); this.folded = false; }
    // A gang's row stands for its channels too: whatever is newest in any of them, and everything unread.
    const newest = new Map(this.convs.filter((v) => !v.parent_id).map((v) => [v, [v, ...this.channelsOf(v.id).filter((c) => c.last_message_id)].reduce((a, b) => (Date.parse(b.last_message_at) > Date.parse(a.last_message_at) ? b : a))]));
    const row = (v) => {
      const all = [v, ...this.channelsOf(v.id)], last = newest.get(v), count = (list) => list.reduce((n, c) => n + c.unread_count, 0);
      const loud = count(all.filter((c) => !this.isMuted(c))), unread = nested(v) ? 0 : loud || count(all);
      const calling = all.map((c) => this.calls.active.get(c.id)).find((c) => c && c.id !== this.calls.current?.id), pinned = this.pinned.has(v.id);
      const open = all.some((c) => c.id === this.chat?.id), muted = this.isMuted(v), when = last.last_message_at ? f.shortWhen(new Date(last.last_message_at)) : "";
      const popping = performance.now() - this.poppedAt;
      const cls = `${v.kind === "gang" ? "card " : ""}${this.colour(v)}${open ? " lifted" : ""}`;
      const within = nested(v); // then each of them says what's new in it
      const line = within ? `${all.length} channels` : (last === v ? "" : this.convName(last) + " · ") + this.lastLine(last), tagged = !within && all.some((c) => c.unread_mentions > 0), face = this.person(v.other_user_id)?.avatar_url ?? v.photo_url;
      return { key: v.id, sig: JSON.stringify([cls, open, this.convName(v), muted, when, line, tagged, loud, unread, face, v.emoji, calling?.id, pinned]), build: () => h("div.chat-item", { class: cls + (open && !within && !this.turn?.on && popping < 500 ? " pop" : ""), onanimationend: (e) => e.currentTarget.classList.remove("pop"), style: { "animation-delay": `${-Math.round(popping)}ms` }, oncontextmenu: (e) => { e.preventDefault(); this.chatMenu(v, e.clientX || e.clientY ? { getBoundingClientRect: () => new DOMRect(e.clientX, e.clientY, 0, 0) } : e.currentTarget); } }, h("a.chat-row", { href: "#c=" + v.id, onclick: (e) => { if (v.kind !== "gang" || this.chat?.id !== v.id || e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); this.folded = !this.folded; this.drawChats(); }, class: (open ? "open " : "") + (unread ? "unread" : "") }, this.convAvatar(v),
        h("span.chat-text", h("span", h("strong", this.convName(v)), muted && icon("notifications_off", "Muted"), pinned && icon("push_pin_fill", "Pinned"), h("time", when)),
          h("span", h("span.last-line", line), tagged && h("b.badge", "@"), unread > 0 && h("b.badge", { class: loud ? "" : "quiet" }, unread > 99 ? "99+" : String(unread))))),
      calling ? h("button.primary.join", { type: "button", ariaLabel: `Join the call in ${this.convName(v)}`, onclick: () => attempt(() => this.call(this.convs.find((c) => c.id === calling.group_id), calling.video)) }, icon(calling.video ? "videocam" : "call"), "Join")
        : iconButton("more_vert", `Options for ${this.convName(v)}`, (e) => this.chatMenu(v, e.currentTarget), "chat-more")) };
    };
    // The open gang unfolds: its chat and its channels are cards of their own, and the main chats shrink to icons beside
    // them. A click on the gang's icon folds it again. (On a phone the channels are tabs in the chat.)
    const nested = (v) => !narrow() && !this.folded && this.chat?.gangId === v.id && this.channelsOf(v.id).length > 0;
    const title = (text) => ({ key: text, sig: "", build: () => h("h2", text) });
    const asked = (v) => v.kind === "dm" && v.dm_status === "pending" && v.requested_by !== this.be.me;
    const top = [...newest.keys()].filter((v) => this.shows(v)).sort((a, b) => Date.parse(newest.get(b).last_message_at) - Date.parse(newest.get(a).last_message_at));
    const kinds = { all: () => true, unread: (v) => [v, ...this.channelsOf(v.id)].some((c) => c.unread_count), gangs: (v) => v.kind === "gang", dms: (v) => v.kind === "dm" };
    const requests = top.filter(asked), mine = top.filter((v) => !asked(v)), waiting = mine.filter(kinds.unread).length;
    const chats = mine.filter(kinds[this.filter]).sort((a, b) => this.pinned.has(b.id) - this.pinned.has(a.id)); // stable: newest first within each part
    this.filters.hidden = !mine.length;
    keepChildren(this.filters, [["all", "All"], ["unread", waiting ? `Unread ${waiting}` : "Unread"], ["gangs", "Gangs"], ["dms", "DMs"]].map(([id, label]) => ({ key: id, sig: label + (id === this.filter),
      build: () => h("button", { type: "button", ariaPressed: String(id === this.filter), onclick: () => { this.filter = id; this.drawChats(); } }, label) })));
    const rail = chats.some(nested);
    // Between cards and icons they all move as one.
    if (rail !== this.chatList.classList.contains("rail")) this.turn = new Turn(this.chatList, rail, this.turn);
    this.chatList.classList.toggle("rail", rail);
    keepChildren(this.chatList, [...(rail ? [{ key: "nested", sig: String(this.chat.born), build: () => this.chat.strip }] : []), ...(requests.length ? [title("Message requests"), ...requests.map(row), title("Chats")] : []), ...chats.map(row),
      ...(mine.length && !chats.length ? [{ key: "none" + this.filter, sig: "", build: () => h("p.note", { unread: "You're all caught up", gangs: "No gangs yet", dms: "No direct messages yet" }[this.filter]) }] : []),
      ...(this.convs.length ? [] : [{ key: "empty", sig: "", build: () => h("div.empty", h("p", "No chats yet. Start a gang, or join one with a code from a friend."),
        h("button.primary", { type: "button", onclick: () => this.newGang() }, "Start a gang"), h("button.tonal", { type: "button", onclick: () => this.joinSheet() }, "Join with a code")) }])]);
    this.turn?.play();
    // Rebuilt or moved while the keyboard was on it.
    if (focused && document.activeElement?.hash !== focused) [...this.chatList.querySelectorAll("a")].find((a) => a.hash === focused)?.focus({ preventScroll: true });
    for (const v of [...requests, ...chats]) this.chatList.kept.get(v.id).el.querySelector(".chat-row").title = rail ? this.convName(v) : "";
    const unread = this.convs.filter((v) => !this.isMuted(v) && !this.concealed(v)).reduce((n, v) => n + v.unread_count, 0);
    document.title = (unread ? `(${unread}) ` : "") + "gng";
    this.chat?.renderChannels();
  }
  clearUnread(id) {
    const v = this.convs.find((x) => x.id === id);
    if (v && (v.unread_count || v.unread_mentions)) { v.unread_count = v.unread_mentions = 0; this.drawChats(); }
  }

  chatMenu(v, anchor) {
    const pinned = this.pinned.has(v.id), all = [v, ...this.channelsOf(v.id)];
    menu(anchor, [
      ["push_pin", pinned ? "Unpin" : "Pin to top", () => {
        if (pinned) this.pinned.delete(v.id); else this.pinned.add(v.id);
        localStorage.setItem(this.pinnedKey, JSON.stringify([...this.pinned]));
        this.drawChats();
      }],
      all.some((c) => c.unread_count) && ["done_all", "Mark as read", () => attempt(async () => {
        for (const c of all) if (c.unread_count) { await this.be.markSeen(c.id, c.last_message_id, settings.receipts ? c.last_message_id : null); this.clearUnread(c.id); }
      })],
      this.isMuted(v) ? ["notifications", "Unmute", () => this.setMute(v, null)] : ["notifications_off", "Mute", () => this.muteMenu(anchor, (until) => this.setMute(v, until))],
      this.hidden.has(v) ? ["visibility", "Stop hiding", () => { this.hidden.show(v.id); this.drawChats(); }] : ["visibility_off", "Hide chat", () => hideSheet(this, v)],
    ]);
  }
  setMute(v, until) { return attempt(async () => { await this.be.mute(v.id, until); await this.refreshChats(); this.chat?.renderTitle(); }); }
  muteMenu(anchor, mute) {
    const hours = (n) => new Date(Date.now() + n * 3600_000).toISOString();
    menu(anchor, [["schedule", "For 8 hours", () => mute(hours(8))], ["today", "For a week", () => mute(hours(168))], ["notifications_off", "Until I turn it back on", () => mute(hours(24 * 3650))]]);
  }

  onSearch() {
    const q = this.search.value.trim();
    this.searching = q.length > 0;
    clearTimeout(this.searchTimer);
    if (!q) return this.drawChats();
    const words = f.searchWords(q);
    const chats = this.convs.filter((v) => this.shows(v) && f.matches(words, this.convName(v)));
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

  route(asked) {
    const id = /^#c=([\w-]+)$/.exec(location.hash)?.[1];
    if (!id) return this.closeChat(true);
    if (this.chat?.id === id) return;
    const v = this.convs.find((x) => x.id === id);
    if (!v) return this.closeChat();
    if (this.concealed(v)) { this.closeChat(); if (asked) unlockSheet(this, () => this.open(id)); return; }
    const card = !this.chat && narrow() && this.chatList.querySelector(`a[href="#c=${v.parent_id ?? id}"]`)?.getBoundingClientRect(), then = this.then;
    this.then = null;
    const before = v.kind !== "dm" && this.chat?.gangId === (v.parent_id ?? id) ? this.chat : null, tabsAt = before?.strip.scrollLeft;
    this.chat?.close();
    const chat = this.chat = new Chat(this, v, before);
    this.main.replaceChildren(chat.el);
    if (before) { chat.stripShown = true; chat.strip.scrollLeft = tabsAt; chat.strip.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "nearest" }); }
    if (chat.input.isConnected) chat.resize(); // it had no size to measure before
    if (chat.input.isConnected && matchMedia("(hover: hover)").matches) chat.input.focus();
    this.side.classList.remove(...[...this.side.classList].filter((c) => c.startsWith("tide")));
    this.side.classList.add(this.colour(v));
    root.classList.add("chatting");
    this.drawChats();
    if (this.panel) this.togglePanel(this.panel, true);
    chat.toBottom();
    growFrom(card, this.main);
    attempt(async () => { await chat.open(); if (this.chat === chat) then?.(chat); });
  }
  open(id) { location.hash = "c=" + id; }
  /** The newest messages of the chats I've just been in, so going back to one shows them right away, before asking for what's new. */
  remember(chat) {
    const all = chat.messages.filter((m) => m.id > 0), { reactions, votes, receipts, pins, members, group, canSend, canMake } = chat;
    this.recent.delete(chat.id);
    this.recent.set(chat.id, { messages: all.slice(-60), reachedStart: chat.reachedStart && all.length <= 60, reactions, votes, receipts, pins, members, group, canSend, canMake });
    if (this.recent.size > 12) this.recent.delete(this.recent.keys().next().value);
  }
  /** Opens a chat and then does something in it. */
  openWith(id, then) { if (this.chat?.id === id) return then(this.chat); this.then = then; this.open(id); }
  /** The gang and its channels, in the order of the tabs. */
  siblings(v) {
    const gang = this.gangOf(v), mine = this.tabOrder[gang.id] ?? [], at = (x) => { const i = mine.indexOf(x.id); return i < 0 ? mine.length : i; };
    return [gang, ...this.channelsOf(gang.id)].sort((a, b) => at(a) - at(b));
  }
  /** The tabs the way I put them. A channel made later goes to the end. */
  orderTabs(gangId, ids) { this.tabOrder[gangId] = ids; localStorage.setItem(this.tabsKey, JSON.stringify(this.tabOrder)); }
  /** Chats I can send to, newest first. Where only admins may write, I have to be one. */
  async writable() {
    const ok = await Promise.all(this.convs.map(async (v) => this.shows(v) && !(v.kind === "dm" && v.dm_status === "pending") && (v.message_permission !== "admins" || (await this.be.members(v.id)).some((x) => x.user_id === this.be.me && x.role === "admin"))));
    return this.convs.filter((_, i) => ok[i]).sort((a, b) => (a.last_message_at < b.last_message_at ? 1 : -1));
  }
  colour(v) { return this.colours.get(v.parent_id ?? v.id) ?? "tide0"; }
  /** For what belongs to a gang: the open one, the only one, or whichever is picked. */
  pickGang(anchor, then) {
    const gangs = this.convs.filter((v) => v.kind === "gang" && this.shows(v)), open = gangs.find((v) => v.id === this.chat?.gangId);
    if (open || gangs.length === 1) return then(open ?? gangs[0]);
    if (!gangs.length) return toast("Start a gang first, or join one with a code.");
    menu(anchor, gangs.map((v) => ["groups", v.name, () => then(v)]));
  }

  // --- hidden chats ---

  /** Hidden, and the code hasn't been typed: nothing may mention it. */
  concealed(v) { return this.hidden.has(v) && !this.hidden.inside; }
  /** Whether it belongs in the list as it is now: the usual one, or the hidden one. */
  shows(v) { return this.hidden.has(v) === this.hidden.inside; }
  lock() {
    if (!this.hidden.inside) return;
    this.hidden.inside = false;
    if (this.chat && this.hidden.has(this.chat.conv)) this.closeChat();
    if (this.rooms.conv && this.hidden.has(this.rooms.conv)) this.rooms.leave();
    this.recent.clear();
    this.onLock();
  }
  onLock() {
    const { inside } = this.hidden;
    root.classList.toggle("locked-in", inside);
    this.logo.textContent = inside ? "Hidden" : "gng";
    const today = h("button.dock-today", { type: "button", ariaExpanded: "false", onclick: () => { if (document.querySelector(".drawer")) this.closeDrawer?.(); else this.closeDrawer = todayDrawer(this, today); } }, "Today", icon("expand_less"));
    this.dockLeft.replaceChildren(inside ? h("button.dock-today", { type: "button", onclick: () => this.lock() }, icon("lock"), "Lock") : today);
    this.todayBox.hidden = this.freeButton.hidden = inside;
    this.endSearch();
  }
  closeChat(routed) {
    if (!routed) return history.replaceState(null, "", location.pathname + location.search), this.closeChat(true);
    this.chat?.close();
    this.chat = null;
    this.rooms.tidy();
    this.closePanel();
    root.classList.remove("chatting");
    this.emptyMain();
    this.drawChats();
  }
  /** Opens my chat with someone. True if that worked. */
  message(p) {
    return attempt(async () => {
      const g = await this.be.openDm(p.id);
      if (!this.people.has(p.id)) this.people.set(p.id, p);
      await this.refreshChats();
      this.open(g.id);
      return g.id;
    });
  }
  async callPerson(p, video) {
    const id = await this.message(p), v = this.convs.find((x) => x.id === id);
    if (v) await attempt(() => this.call(v, video));
  }
  /** [known] is what the open chat's member list says: newer, and all there is for people I share no gang with. */
  openPerson(id, known) { const p = { ...this.person(id), ...known, id }; if (p.display_name) personCard(this, p); }
  /** Asks first, and says what it does. Resolves to whether they're blocked now. */
  block(p) {
    const first = p.display_name.split(" ")[0];
    return new Promise((done) => confirmSheet(`Block ${first}?`, `You two can't message or call each other in a DM. In gangs you're both in, nothing changes. ${first} isn't told.`, "Block", async () => done(await this.setBlocked(p, true))));
  }
  async setBlocked(p, on) {
    return await attempt(async () => {
      await this.be.setBlocked(p.id, on);
      if (on) this.blocked.set(p.id, p); else this.blocked.delete(p.id);
      await this.refreshChats();
      await this.chat?.refreshAccess();
      this.chat?.renderTitle();
      return on;
    }) ?? false;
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
    this.drawChats();
    if (!this.calls.current || this.callScreen) return;
    this.callScreen = import("./call-view.js").then(({ callView }) => { this.closeCallScreen = this.stopped.signal.aborted ? null : callView(this, this.calls); });
    await attempt(() => this.callScreen);
  }
  call(v, video) { return this.calls.start(v.id, this.fullName(v), video, v.kind === "dm"); }
  onCallRow(row) {
    const v = this.convs.find((x) => x.id === row.group_id);
    const secret = v && this.concealed(v);
    const rings = v && !this.isMuted(v) && !(secret && this.hidden.silent(v)) && !(v.kind === "dm" && v.dm_status === "pending");
    const before = this.calls.current;
    this.calls.onRow(row, rings && { title: secret ? "gng" : this.fullName(v), caller: secret ? "Someone" : this.person(row.started_by)?.display_name ?? "Someone", dm: v.kind === "dm", face: () => (secret ? h("span.avatar", { ariaHidden: "true" }, icon("person")) : this.convAvatar(v)) });
    if (this.calls.current && this.calls.current !== before) this.notifyCall(v, row);
  }
  notifyCall(v, row) {
    if (!this.mayNotify || !document.hidden) return;
    const n = new Notification(this.concealed(v) ? "gng" : this.fullName(v), { body: `${row.video ? "Video" : "Voice"} call`, tag: "call", icon: "icon.svg", requireInteraction: true });
    n.onclick = () => { focus(); n.close(); };
    this.calls.addEventListener("change", () => this.calls.current?.phase === "ringing" || n.close(), { signal: this.stopped.signal });
  }

  // --- live updates ---------------------------------------------------------------------------------------------------------

  listen() {
    const on = (type, fn) => this.be.addEventListener(type, (e) => Promise.resolve(fn(e.detail)).catch((x) => console.warn(type, x.message)), { signal: this.stopped.signal });
    on("message", async (row) => {
      const m = await this.be.decrypt(row);
      if (m.clientId) this.outbox.arrived(m.clientId);
      this.last.set(m.groupId, m);
      const v = this.convs.find((x) => x.id === m.groupId);
      if (this.chat?.id === m.groupId) this.chat.onMessage(m);
      this.rooms.onMessage(m);
      if (!v) return this.refreshSoon();
      const seen = this.chat?.id === m.groupId && !document.hidden && this.chat.atBottom();
      if (m.userId !== this.be.me && !seen) { v.unread_count++; if (row.mentions?.includes(this.be.me)) v.unread_mentions++; }
      v.last_message_id = m.id;
      v.last_message_at = row.created_at;
      this.convs = [v, ...this.convs.filter((x) => x !== v)];
      this.drawChats();
      this.notify(v, m, row);
      if (m.kind === "system") { this.be.sendKeys.clear(); this.refreshSoon(); } // someone may have been removed: no more messages with a key they have
    });
    on("changed", async (row) => {
      const m = await this.be.decrypt(row);
      if (this.last.get(m.groupId)?.id === m.id) { this.last.set(m.groupId, m); this.drawChats(); }
      if (this.chat?.id === m.groupId) this.chat.onChanged(m);
    });
    const here = (row) => (this.chat?.id === row.group_id ? this.chat : null);
    on("reaction", async (row) => { const c = here(row); if (c) c.setSmall(c.reactions, row.message_id, row.user_id, await this.be.openReaction(row)); });
    on("vote", async (row) => {
      const c = here(row);
      // My own echo while I'm still tapping would undo the newer tap.
      if (c && !(row.user_id === this.be.me && c.voting)) c.setSmall(c.votes, row.message_id, row.user_id, await this.be.openVote(row));
    });
    on("receipt", (row) => { here(row)?.onReceipt(row); if (row.user_id === this.be.me && !here(row)) this.refreshSoon(); });
    on("pin", (row) => here(row)?.refreshPins());
    on("group", (row) => { this.refreshSoon(); if (row.id && [this.chat?.id, this.chat?.gangId].includes(row.id)) return this.chat.refreshAccess(); });
    on("removal", (row) => { if (row.user_id === this.be.me) return this.refreshSoon(); if (row.group_id === this.chat?.id) return this.chat.refreshAccess(); });
    on("plan", (row) => { this.plannedAt = 0; if (this.chat?.gangId === row.group_id && this.panel === "plans") this.refreshPanel(); });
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
    this.onVisible = () => { if (document.hidden) return this.lock(); this.catchUp(); this.chat?.markSeen(); };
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
    this.loadToday();
    try {
      if (!await this.be.stillLinked()) return this.relink();
      await Promise.all([this.refreshChats(true), this.chat?.refresh(), this.chat?.refreshAccess()]);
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
    this.rooms.stop();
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

  get mayNotify() { return settings.notify && !this.isDemo && !!globalThis.Notification && Notification.permission === "granted"; }
  notify(v, m, row) {
    if (!this.mayNotify || !document.hidden || m.userId === this.be.me) return;
    if (this.isMuted(v) && !row.mentions?.includes(this.be.me)) return;
    if (this.concealed(v)) {
      if (this.hidden.silent(v)) return;
      const quiet = new Notification("gng", { body: "New message", tag: "hidden", icon: "icon.svg" });
      quiet.onclick = () => { focus(); quiet.close(); };
      return;
    }
    const n = new Notification(this.fullName(v), { body: settings.previews ? this.lastLine(v) : row.mentions?.includes(this.be.me) ? "You were mentioned" : "New message", tag: v.id, icon: "icon.svg" });
    n.onclick = () => { focus(); this.open(v.id); n.close(); };
  }
  /** My classes today, above the chats. */
  async loadToday() {
    try {
      const others = [...this.people.keys()].filter((id) => id !== this.be.me).slice(0, 40); // they go in the address, which can't be endless
      const [all, marks] = await Promise.all([this.be.classes([this.be.me, ...others]), this.be.attendance().catch(() => null)]); // no attendance on an older server
      const slots = all.filter((s) => s.user_id === this.be.me);
      this.today = { slots, marks, others: all.filter((s) => s.user_id !== this.be.me) };
      await this.drawToday();
    } catch (e) { console.warn("today:", e.message); }
  }
  async drawToday() {
    if (!this.today) return;
    const { todayCard } = await import("./everyday.js"), card = todayCard(this, this.today, async () => { await this.loadToday(); if (this.panel === "classes") this.refreshPanel(); });
    this.todayBox.replaceChildren(...(card ? [card] : []));
    this.drawFree();
  }
  /** Whoever isn't in class right now, without people I've blocked. */
  freeFriends() {
    const now = f.campusNow(), others = this.today?.others ?? [];
    return f.freeNow(others, now).map((id) => this.person(id)).filter((p) => p && !this.blocked.has(p.id)).map((p) => ({ ...p, until: f.freeUntil(others.filter((s) => s.user_id === p.id), now) }));
  }
  /** The middle of the bar: their faces, or "I'm bored" when there's nobody. */
  drawFree() {
    const free = this.freeFriends(), sig = JSON.stringify(free.map((p) => [p.id, p.avatar_url, p.display_name]));
    if (sig === this.freeSig) return; // nothing new: leave it under the finger
    this.freeSig = sig;
    const names = free.map((p) => p.display_name.split(" ")[0]);
    this.freeButton.replaceChildren(...(free.length ? [faces(free), h("span", { ariaHidden: "true" }, `${free.length} free`)] : [icon("sentiment_satisfied"), "I'm bored"]));
    this.freeButton.ariaLabel = this.freeButton.title = free.length ? `Free now: ${names.slice(0, 2).join(", ")}${names.length > 2 ? ` and ${names.length - 2} more` : ""}` : "I'm bored";
  }
  /** Plans you're in on and tomorrow's exams, while gng is open; the phone app reminds you when it's not. */
  async remind() {
    if (!this.mayNotify || !settings.reminders) return;
    try {
      if (Date.now() - (this.plannedAt ?? 0) > 10 * 60_000) { this.plannedAt = Date.now(); this.ahead = await this.be.upcoming(this.convs.filter((v) => v.kind === "gang").map((v) => v.id)); }
      const key = `gng:reminded:${this.be.me}`, before = JSON.parse(localStorage.getItem(key) ?? "[]"); // shared, so two tabs don't both say it
      const due = f.reminders(this.ahead, this.be.me).filter((r) => !before.includes(r.id) && !this.concealed({ id: r.group }));
      if (due.length) localStorage.setItem(key, JSON.stringify([...before, ...due.map((r) => r.id)].slice(-50)));
      for (const r of due) {
        const n = new Notification(r.title, { body: r.text, tag: r.id, icon: "icon.svg" });
        n.onclick = () => { focus(); this.open(r.group); n.close(); };
      }
    } catch (e) { console.warn("reminders:", e.message); }
  }
  onSent(m) {
    this.last.set(m.groupId, m);
    const v = this.convs.find((x) => x.id === m.groupId);
    if (v) { v.last_message_id = m.id; v.last_message_at = m.at.toISOString(); this.convs = [v, ...this.convs.filter((x) => x !== v)]; this.drawChats(); }
  }

  // --- the side panel: chat info, plans -------------------------------------------------------------------------------------------

  togglePanel(which, keepOpen) {
    if (!this.chat || (this.panel === which && !keepOpen)) return this.closePanel();
    if (!this.panel) this.panelTrigger = document.activeElement;
    // What was there stays until the new is loaded, rather than blinking.
    const old = this.panel && this.panel !== "map" && which !== "map" ? [...this.panelBody.childNodes] : [];
    this.map?.close();
    this.map = null;
    this.panel = which;
    this.side.hidden = false;
    const title = { plans: "Plans and exams", squad: "Squad", notes: "Notes and exams", classes: "Classes", map: "Campus map" }[which];
    const at = this.side.contains(document.activeElement) && document.activeElement.closest(".panel-tabs") ? which : null;
    this.side.ariaLabel = title;
    root.classList.add("with-panel");
    root.classList.toggle("with-map", which === "map");
    const tabs = h("div.segments.panel-tabs", { role: "group", ariaLabel: "Show" }, [["plans", "Plans"], ["squad", "Squad"], ["notes", "Notes"], ["classes", "Classes"], ["map", "Map"]].map(([id, label]) => h("button", { type: "button", ariaPressed: String(id === which), onclick: () => this.togglePanel(id, true) }, label)));
    this.side.replaceChildren(h("header", h("h2", title), this.panelClose = iconButton("close", "Close", () => this.closePanel())),
      tabs, this.panelBody = h("div.panel-body", old.length ? old : h("p.note", "Loading…")));
    if (at) tabs.querySelector("[aria-pressed=true]").focus(); // redrawn while the keyboard was on it
    this.updatePanelMode();
    this.refreshPanel();
  }
  updatePanelMode() {
    const overlay = !this.side.hidden && this.panelOverlay.matches;
    this.main.inert = overlay;
    this.side.role = overlay ? "dialog" : null;
    this.side.ariaModal = overlay ? "true" : null;
    if (overlay && !this.side.contains(document.activeElement)) this.panelClose.focus();
  }
  closePanel() {
    const restoreFocus = this.main.inert || this.side.contains(document.activeElement), from = this.panelTrigger;
    this.map?.close();
    this.map = this.panel = this.panelTrigger = null;
    this.side.hidden = true;
    root.classList.remove("with-panel", "with-map");
    this.updatePanelMode();
    // What opened it may be gone, or in the tools that closed behind it.
    if (restoreFocus && this.chat) (from?.isConnected && from !== document.body && !from.closest(".hub") ? from : this.chat.moreButton).focus({ preventScroll: true });
  }
  async loadMap() {
    const map = await import("./map.js");
    this.sharing ??= new map.Sharing(this.be);
    return map;
  }
  async refreshPanel() {
    if (!this.panel || !this.chat) return;
    const { chat, panel, panelBody } = this;
    if (panel === "classes") this.loadToday(); // that's where they change
    if (panel === "map") {
      if (this.map) return this.map.refresh();
      const map = await attempt(() => this.loadMap());
      if (map && this.panelBody === panelBody && this.panel && !this.map) { this.map = map.mapPanel(this, chat); panelBody.replaceChildren(this.map.el); }
      return;
    }
    const body = await attempt(async () => (panel === "plans" ? (await import("./plans.js")).plansPanel(this, chat) : panel === "squad" ? squadPanel(this, chat) : (await import("./study.js"))[panel === "notes" ? "notesPanel" : "classesPanel"](this, chat)));
    if (body && this.chat === chat && this.panelBody === panelBody) panelBody.replaceChildren(...body.flat(3).filter(Boolean));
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
          if (channel) { Object.assign(chat.conv, { name: made.name }); chat.renderTitle(); } else this.open(made.id);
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
      const icons = iconPick(GANG_ICONS);
      return h("form.stacked", { onsubmit: (e) => {
        e.preventDefault();
        attempt(async () => { const g = await this.be.createGang(name.value.trim(), icons.value); close(); await this.refreshChats(); this.open(g.id); this.inviteSheet(g); });
      } }, field("Name", name), icons, h("div.actions", h("button.primary", { type: "submit" }, "Start gang")));
    });
  }
  inviteSheet(v) {
    const link = INVITE_BASE + v.invite_code, box = h("div.qr-box");
    attempt(async () => box.append(await qr(link)));
    sheet("Invite people", () => [h("p", "Friends scan this with their phone's camera, open the link, or type the code in gng."), box, h("p.code", v.invite_code),
      h("div.actions", h("button.tonal", { type: "button", onclick: () => attempt(async () => { await navigator.clipboard.writeText(v.invite_code); toast("Code copied"); }) }, "Copy code"), h("button.primary", { type: "button", onclick: () => attempt(async () => { await navigator.clipboard.writeText(link); toast("Link copied"); }) }, "Copy link"))]);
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
    const removal = await attempt(() => this.be.removal(g.id));
    if (removal === undefined) return;
    if (removal) {
      const { canAsk, note } = f.rejoin(removal);
      return sheet("You were removed", (close) => [h("div.hero", gangAvatar(g), h("h3", g.name), h("p.muted", note)),
        h("div.actions", h(canAsk ? "button.text" : "button.primary", { type: "button", onclick: close }, canAsk ? "Not now" : "OK"),
          canAsk && busyButton("button.primary", "Ask to come back", async () => { await this.be.askToRejoin(code); close(); toast("Asked. An admin has to say yes."); }))]);
    }
    sheet("Join this gang?", (close) => [h("div.hero", gangAvatar(g), h("h3", g.name), h("p.muted", g.member_count === 1 ? "1 member" : `${g.member_count} members`)),
      h("div.actions", h("button.text", { type: "button", onclick: close }, "Not now"), busyButton("button.primary", "Join", async () => { await this.be.joinGang(code); close(); await this.refreshChats(); this.open(g.id); }))]);
  }

  blockedSheet() {
    sheet("Blocked people", () => {
      const list = h("div");
      const draw = () => list.replaceChildren(h("p.muted", this.blocked.size ? "You can't message or call each other in a DM. In gangs you're both in, nothing changes." : "Nobody. To block someone, open their profile."),
        ...[...this.blocked.values()].map((p) => h("div.answer-row", avatar(p.display_name, p.avatar_url, p.id), h("strong", p.display_name), busyButton("button.tonal", "Unblock", async () => { await this.setBlocked(p, false); draw(); }))));
      draw();
      return list;
    });
  }

  // --- settings ------------------------------------------------------------------------------------------------------------------------------

  openSettings() {
    sheet("Settings", (close) => {
      const toggle = (label, detail, key, before) => {
        const box = h("input", { type: "checkbox", checked: settings[key], onchange: async () => { if (box.checked && before && !await before()) box.checked = false; saveSettings({ [key]: box.checked }); } });
        return h("label.switch", h("span", h("strong", label), h("small", detail)), box);
      };
      return [
        profileForm(this.be, this.profile, async (p, photo) => {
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
        h("div.accents", { role: "radiogroup", ariaLabel: "Theme colour" }, ["blue", "green", "purple", "orange", "pink"].map((v) => h("button", { type: "button", role: "radio", "data-accent": v, title: v[0].toUpperCase() + v.slice(1), ariaLabel: v[0].toUpperCase() + v.slice(1), ariaChecked: String(settings.accent === v), onclick: (e) => {
          saveSettings({ accent: v }); for (const b of e.currentTarget.parentNode.children) b.ariaChecked = String(b === e.currentTarget);
        } }, icon("check")))),
        h("h3", "Notifications and privacy"),
        toggle("Notify me on this computer", "While gng is open in a tab", "notify", async () => {
          const ok = globalThis.Notification && await Notification.requestPermission() === "granted";
          if (!ok) toast("Allow notifications for this site in your browser first");
          return ok;
        }),
        toggle("Message previews", "Show who said what in notifications", "previews"),
        toggle("Plan and exam reminders", "Before plans you're in on, and the evening before exams. Needs notifications on", "reminders"),
        toggle("Send read receipts", "When off, people see Delivered but not Read", "receipts"),
        h("button.list-item", { type: "button", onclick: () => { close(); unlockSheet(this); } }, icon("visibility_off"), "Hidden chats"),
        h("button.list-item", { type: "button", onclick: () => { close(); this.blockedSheet(); } }, icon("block"), "Blocked people"),
        h("h3", "About"),
        h("p.muted", "Messages, photos, votes and reactions are end-to-end encrypted: only the people in a chat can read them. Plans, notes, classes, lunches and profiles aren't, but only your gangs see them."),
        h("p.muted", "On your phone, gng also rings and notifies you when it's closed. ", h("a", { href: DOWNLOAD, target: "_blank", rel: "noopener" }, "Get gng for Android")),
        !this.isDemo && h("div.actions", h("button.danger", { type: "button", onclick: () => {
          close();
          confirmSheet("Log out of this browser?", "Its copy of your key is removed. If you've never used gng on a phone, that's the only copy, and you won't be able to read your old messages again unless someone in the chat shares the keys.",
            "Log out", () => attempt(async () => { this.stop(); this.sharing?.stop(); this.outbox.forget(); this.hidden.forget(); await library.clear(this.libraryId).catch(() => {}); await this.be.signOut(); location.reload(); }));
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
