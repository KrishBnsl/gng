// One open conversation: its messages, the composer, pins and search.
import { attempt, avatar, busyButton, confirmSheet, field, friendly, h, icon, iconButton, keepChildren, menu, sheet, toast } from "./ui.js";
import * as f from "./format.js";
import { isGiphy } from "./giphy.js";
import * as library from "./library.js";
import { aboutChat } from "./gang.js";
import { arrange, gestures, hubTiles, narrow } from "./tide.js";
import { viewPhotos } from "./viewer.js";
import { camera, prepareGif, preparePhoto, prepareVideo, record, stopPlayback, voicePlayer } from "./media.js";

const REACTIONS = ["❤️", "👍", "😂", "😮", "😢", "🔥", "🙏", "💀"];
const EVENT_ICONS = { plan: "event", exam: "school", material: "description", call: "call", system: "groups" };
const EDIT_MS = 15 * 60_000 - 15_000;
const DELETE_MS = 48 * 3600_000 - 60_000;
let born = 0;
const drafts = new Map(); // what you'd typed per chat, until the tab closes
const edits = new Map(); // and the message you were editing: {message, text}
const notUploaded = new Map(); // files that couldn't be uploaded, per chat: [{file, reply}]

export class Chat {
  /** [before] is the chat that was open, if it's of the same gang: what the two share is there from the start. */
  constructor(app, conversation, before) {
    this.app = app;
    this.be = app.be;
    this.conv = conversation;
    this.id = conversation.id;
    this.born = ++born;
    this.bornAt = performance.now();
    this.messages = [];
    this.reactions = new Map();
    this.votes = new Map();
    this.pins = [];
    this.receipts = new Map();
    this.members = [];
    this.nodes = new Map(); // key -> {sig, el}
    this.typers = new Map();
    this.reachedStart = false;
    this.hiddenKey = `gng:hidden:${this.be.me}:${this.id}`;
    this.hidden = new Set(JSON.parse(localStorage.getItem(this.hiddenKey) ?? "[]"));
    const recent = app.recent.get(this.id);
    if (recent) Object.assign(this, recent);
    this.messages = [...this.messages.filter((m) => m.id > 0), ...app.outbox.of(this.id)];
    if (!recent && before) { this.members = before.members; this.canMake = before.canMake; this.canSend = conversation.message_permission !== "admins" || this.isAdmin; }
    this.build(before);
    if (recent || before) this.renderComposer();
    if (recent) { this.render(); this.renderBar(); } else this.el.classList.add("fresh");
    if (before?.about.classList.contains("shown")) { this.fillAbout(); this.about.classList.add("shown"); this.about.style.height = "auto"; this.title.ariaExpanded = "true"; }
    if (before?.hub.classList.contains("shown")) this.toggleHub(true);
  }

  get isRequest() { return this.conv.kind === "dm" && this.conv.dm_status === "pending" && this.conv.requested_by !== this.be.me; }
  /** Only that I blocked them. If they blocked me, nobody tells me. */
  get isBlocked() { return this.conv.kind === "dm" && this.app.blocked.has(this.conv.other_user_id); }
  /** Plans, notes, classes and the map belong to the gang, whichever of its channels you're in. */
  get gangId() { return this.conv.parent_id ?? this.id; }
  get isAdmin() { return this.member(this.be.me)?.role === "admin"; }
  member(id) { return this.members.find((m) => m.user_id === id); }
  name(id) { return id === this.be.me ? "You" : this.member(id)?.profiles?.display_name ?? this.app.people.get(id)?.display_name ?? "Someone"; }

  // --- building the screen ------------------------------------------------------------------------

  build(before) {
    this.title = h("button.chat-title", { type: "button", ariaExpanded: "false", onclick: () => this.toggleAbout() });
    this.bar = h("div");
    this.list = h("div.messages", { role: "log", ariaLabel: "Messages" });
    this.scroller = h("div.scroller", { onscroll: () => this.onScroll() }, this.list);
    this.typingLine = h("div.typing", { ariaLive: "polite" });
    this.jumpButton = iconButton("expand_more", "Go to the newest message", () => this.toBottom(), "to-bottom");
    this.jumpButton.hidden = true;
    this.context = h("div");
    this.composer = h("div.composer");
    this.hub = h("div.hub", h("div", h("div.tile-grid")));
    this.moreButton = iconButton("add", "Plans, map and notes", () => this.toggleHub(), "more-tools");
    this.moreButton.ariaExpanded = "false";
    this.about = h("section.about", { ariaLabel: "Profile" }, h("div"));
    const top = h("div.chat-top", h("i.handle", { ariaHidden: "true" }), h("header.chat-head", iconButton("expand_more", "Back to chats", () => this.app.closeChat(), "back"), this.title,
        this.callButton = iconButton("call", "Call", (e) => this.call(e.currentTarget)), this.roomButton = iconButton("computer", "Browse together", () => attempt(() => this.app.rooms.join(this)), "roomy"), iconButton("search", "Search this chat", () => this.openSearch()),
        this.moreButton), this.strip = h("nav.channels", { ariaLabel: "Channels", hidden: true, class: `${this.app.colour(this.conv)}${before ? "" : " unfold"}`, onanimationend: (e) => { if (e.target === this.strip) this.strip.classList.remove("unfold"); } }), this.hub, this.about);
    this.el = h("section.chat", { ariaLabel: "Chat", class: this.app.colour(this.conv) }, top, h("div.paper", this.callBar = h("div"), this.roomBar = h("div"), this.bar, h("div.scroll-wrap", this.scroller, this.jumpButton), this.typingLine, this.context, this.composer));
    gestures(this, top, this.scroller);
    arrange(this.strip, (ids) => this.app.orderTabs(this.app.gangOf(this.conv).id, ids), () => this.renderChannels());
    this.el.addEventListener("dragover", (e) => { e.preventDefault(); this.el.classList.add("dropping"); });
    this.el.addEventListener("dragleave", (e) => { if (!this.el.contains(e.relatedTarget)) this.el.classList.remove("dropping"); });
    this.el.addEventListener("drop", (e) => {
      e.preventDefault();
      this.el.classList.remove("dropping");
      if (this.canSend) this.sendFiles([...e.dataTransfer.files]);
    });
    this.input = h("textarea", {
      rows: 1, placeholder: "Message", ariaLabel: "Message", maxLength: 8000, value: drafts.get(this.id) ?? "",
      oninput: () => this.onInput(), onfocus: () => { if (narrow() && this.about.classList.contains("shown")) this.toggleAbout(false); }, onkeydown: (e) => this.onKey(e), onblur: () => setTimeout(() => this.closeMentions(), 150),
      onpaste: (e) => { const files = [...e.clipboardData.files]; if (files.length) { e.preventDefault(); this.sendFiles(files); } },
    });
    this.renderTitle();
    this.renderCall();
    this.renderRoom();
    this.renderChannels();
    this.list.append(h("p.note.loading", "Loading messages…"), h("div.ghosts.loading", { ariaHidden: "true" }, h("i"), h("i"), h("i.mine"), h("i")));
    // Stay at the newest message when the space changes: the pinned bar, a taller composer, a picture loading.
    this.stick = true;
    this.resizer = new ResizeObserver(() => { if (this.stick) this.toBottom(); });
    this.resizer.observe(this.scroller);
    this.resizer.observe(this.list);
  }

  async open() {
    this.typing = this.be.typing(this.id, (id) => this.onTyping(id));
    const [members, group] = await Promise.all([this.be.members(this.id), this.be.group(this.id)]);
    // Deleted while it was opening: the refreshed list takes us back to the gang.
    if (!group) return this.app.refreshSoon();
    const could = this.canSend;
    await this.setAccess(members, group);
    this.renderChannels();
    this.renderCall();
    this.renderRoom();
    this.renderTitle();
    if (could !== this.canSend || !this.composer.hasChildNodes()) this.renderComposer();
    await this.refresh();
    this.toBottom();
    this.settled = true; // from here on, new messages slide in
    // After the first messages are up, whatever is slower or may be missing on an older server.
    this.refreshPins();
    this.app.rooms.watch(this);
    const editing = edits.get(this.id);
    if (editing && !this.edit) { edits.delete(this.id); this.setEdit(editing.message, editing.text); }
    this.renderNotUploaded();
    if (matchMedia("(hover: hover)").matches) this.input.focus();
  }

  close() {
    this.closed = true;
    if (this.settled) this.app.remember(this);
    this.resizer.disconnect();
    drafts.set(this.id, this.edit ? this.beforeEdit ?? "" : this.input.value);
    if (this.edit) edits.set(this.id, { message: this.edit, text: this.input.value }); else edits.delete(this.id);
    this.recording?.cancel();
    this.typing?.close();
    this.closePicker?.();
    this.closeCamera?.();
    stopPlayback();
  }

  /** Who's here, and what I may do. */
  async setAccess(members, group) {
    const gang = this.conv.parent_id ? await this.be.group(this.conv.parent_id) : group;
    this.members = members;
    this.group = group;
    this.canSend = !this.isRequest && !this.isBlocked && (group.message_permission !== "admins" || this.isAdmin);
    if (this.conv.kind !== "gang" || !this.isAdmin) this.requests = [];
    else this.be.rejoinRequests(this.id).then((all) => { this.requests = all; if (!this.closed) this.renderTitle(); }); // nothing waits for this
    if (this.conv.kind !== "dm") this.canMake = this.isAdmin || gang?.edit_permission !== "admins";
  }
  /** After an admin changed something. The message box is only redrawn if I may write now, or no longer. */
  async refreshAccess() {
    if (!this.settled) return;
    const [members, group] = await Promise.all([this.be.members(this.id), this.be.group(this.id)]), could = this.canSend;
    if (!group || this.closed) return;
    await this.setAccess(members, group);
    Object.assign(this.conv, { name: group.name, emoji: group.emoji, photo_url: group.photo_url });
    this.renderTitle(); this.renderChannels(); this.render();
    if (could !== this.canSend) { this.renderCall(); this.renderRoom(); this.renderComposer(); }
  }

  fillAbout() {
    const now = h("div", aboutChat(this));
    if (now.isEqualNode(this.about.firstChild)) return; // nothing new: leave it under the finger
    const all = () => [...this.about.querySelectorAll("button")], at = all().indexOf(document.activeElement), top = this.about.firstChild.scrollTop;
    this.about.firstChild.replaceChildren(...now.childNodes);
    this.about.firstChild.scrollTop = top;
    if (at >= 0) all()[at]?.focus(); // redrawn while the keyboard was on it
  }
  toggleAbout(open = !this.about.classList.contains("shown")) {
    const el = this.about, now = el.offsetHeight;
    if (open) { this.toggleHub(false); this.fillAbout(); }
    el.style.height = now + "px";
    const full = el.firstChild.offsetHeight, to = open ? full : 0; // measured both ways: that's what makes the change start from where it is now
    el.classList.toggle("shown", open);
    el.style.height = to + "px";
    this.title.ariaExpanded = String(open);
    clearTimeout(this.aboutTimer);
    if (open) attempt(() => this.refreshAccess()); // roles and rules may have changed since
    if (open) this.aboutTimer = setTimeout(() => { el.style.height = "auto"; }, 450); // then as tall as what's in it
  }
  toggleHub(open = !this.hub.classList.contains("shown")) {
    if (open && this.about.classList.contains("shown")) this.toggleAbout(false);
    if (open) this.hub.querySelector(".tile-grid").replaceChildren(...hubTiles(this));
    this.hub.classList.toggle("shown", open);
    this.moreButton.ariaExpanded = String(open);
  }

  renderTitle() {
    if (this.about.classList.contains("shown")) this.fillAbout();
    const other = this.conv.kind === "dm" && this.app.person(this.conv.other_user_id);
    const names = this.members.filter((m) => m.user_id !== this.be.me).map((m) => m.profiles.display_name.split(" ")[0]);
    this.title.replaceChildren(this.app.convAvatar(this.conv), h("span", h("strong", this.app.convName(this.conv)),
      h("small", this.conv.parent_id ? `${this.app.gangOf(this.conv).name} · ${this.members.length} members` : other ? (other.status_text || (other.username ? "@" + other.username : "")) : names.length ? `${this.members.length} members · ${names.join(", ")}` : "Just you so far")));
  }

  // --- calls: starting one, or joining the one that's going on ---

  call(anchor) {
    const start = (video) => attempt(() => this.app.call(this.conv, video));
    const going = this.app.calls.active.get(this.id);
    if (going) return start(going.video);
    menu(anchor, [["call", "Voice call", () => start(false)], ["videocam", "Video call", () => start(true)]]);
  }
  renderCall() {
    const { active, current } = this.app.calls, going = active.get(this.id);
    this.callButton.hidden = this.isRequest || this.isBlocked || (this.conv.kind === "channel" && this.canSend === false);
    this.callBar.replaceChildren(...(going && current?.id !== going.id && !this.isRequest ? [h("div.going", icon(going.video ? "videocam" : "call"), h("span", `${going.video ? "Video" : "Voice"} call going on`),
      h("button.primary", { type: "button", disabled: !!current, onclick: () => this.call() }, "Join"))] : []));
  }

  renderRoom() {
    this.roomButton.hidden = !this.app.rooms.allowed(this) || this.app.rooms.conv?.id === this.id;
    this.roomBar.replaceChildren(...this.app.rooms.bar(this));
  }

  /**
   * The gang's chat and its channels: cards under the gang's own in the chat list (which puts them there), or tabs on a
   * phone, where the list is away while a chat is open. Redrawn with the list, for what's new.
   */
  renderChannels() {
    if (this.conv.kind === "dm" || this.strip.moving) return; // it's drawn again when the tab is let go
    const gang = this.app.gangOf(this.conv), tabs = this.app.siblings(this.conv);
    const news = new Map();
    this.strip.hidden = tabs.length < 2;
    const inTop = this.strip.parentElement === this.hub.parentElement;
    if (narrow() && !inTop) this.hub.before(this.strip); else if (!narrow() && inTop) this.strip.remove();
    keepChildren(this.strip, [...tabs.map((v) => {
      const name = v === gang ? "General" : this.app.convName(v), unread = v.id === this.id || !v.unread_count ? "" : v.unread_mentions ? "@" : v.unread_count > 99 ? "99+" : String(v.unread_count), quiet = this.app.isMuted(v);
      const line = v.last_message_id ? this.app.lastLine(v) : "Nothing here yet", when = v.last_message_id ? f.shortWhen(new Date(v.last_message_at)) : "", age = performance.now() - this.bornAt, pop = v.id === this.id && age < 400;
      news.set(v.id, [when, line]);
      return { key: v.id, sig: JSON.stringify([name, unread, quiet]), build: () => h("a.channel", { href: "#c=" + v.id, draggable: false, ariaKeyShortcuts: "Shift+ArrowUp Shift+ArrowDown Shift+ArrowLeft Shift+ArrowRight", class: pop ? "pop" : "", onanimationend: (e) => e.currentTarget.classList.remove("pop"), style: { "animation-delay": `${-Math.round(age)}ms` }, ariaCurrent: v.id === this.id ? "page" : null }, v.announcements && icon("campaign"),
        h("span", name), h("time"), h("small"), unread && h("b.badge", { class: quiet ? "quiet" : "" }, unread)) };
    }), ...(this.canMake ? [{ key: "new", sig: "", build: () => iconButton("add", "New channel", () => this.app.channelSheet(this)) }] : [])]);
    // Only the text changes, not the card: news in the middle of a click doesn't lose the click.
    for (const [id, says] of news) ["time", "small"].forEach((part, i) => { const e = this.strip.kept.get(id).el.querySelector(part); if (e.textContent !== says[i]) e.textContent = says[i]; });
    if (!this.stripShown && this.strip.isConnected) { this.stripShown = true; this.strip.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "center" }); }
  }

  // --- loading ------------------------------------------------------------------------------------------

  /** The newest page, merged into what's here. Called on opening and whenever we may have missed something. */
  async refresh() {
    const page = await this.be.messages(this.id);
    if (this.closed) return;
    const known = this.messages.filter((m) => m.id > 0);
    // Away for more than a page: start over rather than show a hole.
    if (known.length && page.length && page[0].id > known.at(-1).id) {
      this.messages = this.messages.filter((m) => m.id < 0);
      this.reachedStart = false;
    }
    if (page.length < 60) this.reachedStart = true;
    this.merge(page);
    if (this.messages.every((m) => m.id < 0 || this.hidden.has(m.id)) && !this.reachedStart) await this.loadOlder();
    else await this.refreshSmall(this.oldest());
    this.receipts = new Map((await this.be.readStates(this.id)).map((r) => [r.user_id, r]));
    this.render();
    this.markSeen();
  }
  async refreshSmall(since) {
    if (since == null) return;
    const take = async (load, map) => {
      const known = new Map(map);
      for (const [id, values] of await load) {
        if (map.get(id) !== known.get(id)) continue;
        if (map === this.votes && this.voting) {
          const local = map.get(id)?.get(this.be.me);
          if (local) values.set(this.be.me, local); else values.delete(this.be.me);
        }
        map.set(id, values);
      }
    };
    await take(this.be.reactions(this.id, since), this.reactions);
    await take(this.be.votes(this.id, since), this.votes).catch((e) => console.warn("polls:", e.message));
    this.clearOpened();
  }
  async refreshPins() {
    this.pins = await this.be.pins(this.id).catch((e) => { console.warn("pins:", e.message); return []; });
    if (!this.closed) this.renderBar();
  }
  oldest() { return this.messages.find((m) => m.id > 0)?.id; }

  merge(list) {
    const byKey = new Map(this.messages.map((m) => [m.clientId ?? m.id, m]));
    for (const m of list) {
      if (m.id > 0 && m.clientId) this.app.outbox.arrived(m.clientId);
      byKey.set(m.clientId ?? m.id, m);
    }
    // Sent ones in the server's order, then the ones still on their way.
    this.messages = [...byKey.values()].sort((a, b) => (a.id < 0) - (b.id < 0) || (a.id < 0 ? a.at - b.at : a.id - b.id));
  }

  loadOlder() {
    if (this.reachedStart || this.oldest() == null) return Promise.resolve(false);
    this.loadingOlder ??= (async () => {
      try {
        let page;
        do {
          page = await this.be.messages(this.id, { before: this.oldest() });
          if (this.closed) return false;
          if (page.length < 60) this.reachedStart = true;
          this.merge(page);
        } while (!this.reachedStart && page.every((m) => this.hidden.has(m.id)));
        await this.refreshSmall(this.oldest());
        const from = this.scroller.scrollHeight - this.scroller.scrollTop;
        this.render();
        this.scroller.scrollTop = this.scroller.scrollHeight - from;
        return page.length > 0;
      } finally {
        this.loadingOlder = null;
      }
    })();
    return this.loadingOlder;
  }
  onScroll() {
    const s = this.scroller;
    this.stick = this.atBottom();
    this.jumpButton.hidden = this.stick;
    if (s.scrollTop < 300) this.loadOlder().catch(() => {});
    if (this.atBottom()) this.markSeen();
  }
  atBottom() { const s = this.scroller; return s.scrollHeight - s.scrollTop - s.clientHeight < 80; }
  toBottom() { this.stick = true; this.scroller.scrollTop = this.scroller.scrollHeight; }

  /** Scrolls to a message, loading older history until it's there. */
  async jumpTo(id) {
    for (let page = 0; page < 60 && !this.messages.some((m) => m.id === id); page++) {
      if (!await this.loadOlder()) break;
    }
    const el = this.nodes.get("m" + (this.messages.find((m) => m.id === id)?.clientId ?? id))?.el;
    if (!el) return toast("Couldn't find that message");
    this.stick = false;
    el.scrollIntoView({ block: "center" });
    el.classList.remove("flash");
    void el.offsetWidth; // restarts the animation
    el.classList.add("flash");
  }

  markSeen() {
    const latest = this.messages.findLast((m) => m.id > 0)?.id;
    // Looking at a message request doesn't tell the sender anything until you accept.
    if (!latest || this.isRequest || document.hidden || !this.atBottom() || this.seen === latest) return;
    this.seen = latest;
    this.be.markSeen(this.id, latest, this.app.settings.receipts ? latest : null).then(() => this.app.clearUnread(this.id)).catch(() => { this.seen = null; });
  }

  // --- live ---------------------------------------------------------------------------------------------------

  onMessage(m) {
    const stick = this.atBottom();
    this.typers.delete(m.userId);
    this.merge([m]);
    this.render();
    this.renderTyping();
    if (stick || m.userId === this.be.me) this.toBottom();
    this.markSeen();
    if (m.kind === "system") this.be.members(this.id).then((x) => { this.members = x; this.renderTitle(); }).catch(() => {});
  }
  onChanged(m) {
    if (this.messages.some((x) => x.id === m.id)) { this.merge([m]); this.render(); }
    if (this.pins.some((p) => p.id === m.id)) this.refreshPins();
  }
  setSmall(map, id, userId, value) {
    const row = new Map(map.get(id));
    if (value == null || value.length === 0) row.delete(userId); else row.set(userId, value);
    map.set(id, row);
    if (map === this.votes) this.clearOpened();
    const stick = this.atBottom();
    this.render();
    if (stick) this.toBottom();
  }
  onReceipt(r) { this.receipts.set(r.user_id, r); this.render(); }
  onTyping(id) {
    if (id === this.be.me || this.isBlocked) return;
    clearTimeout(this.typers.get(id));
    this.typers.set(id, setTimeout(() => { this.typers.delete(id); this.renderTyping(); }, 5000));
    this.renderTyping();
  }
  renderTyping() {
    const names = [...this.typers.keys()].map((id) => this.name(id).split(" ")[0]);
    this.typingLine.textContent = !names.length ? "" : names.length === 1 ? `${names[0]} is typing…` : names.length === 2 ? `${names.join(" and ")} are typing…` : "Several people are typing…";
  }

  // --- drawing messages ------------------------------------------------------------------------------------------

  render() {
    const shown = this.messages.filter((m) => !this.hidden.has(m.id));
    const rows = [];
    const lastMine = shown.findLast((m) => m.userId === this.be.me && m.kind === "text" && m.payload.t !== "deleted");
    const keep = (key, sig, build, newest) => {
      const old = this.nodes.get(key);
      const node = old?.sig === sig ? old : { sig, el: build() };
      if (!old && newest && this.settled) node.el.classList.add("arrive");
      next.set(key, node);
      rows.push(node.el);
    };
    const next = new Map();
    if (this.reachedStart) keep("start", "1", () => h("p.note.lock", icon("lock"), "Messages here are end-to-end encrypted. Only people in this chat can read them."));
    else keep("start", "0", () => h("p.note", "Loading older messages…"));
    shown.forEach((m, i) => {
      const prev = shown[i - 1], after = shown[i + 1];
      const newDay = !prev || prev.at.toDateString() !== m.at.toDateString();
      if (newDay) keep("d" + m.at.toDateString(), f.day(m.at), () => h("p.day", h("span", f.day(m.at))));
      const joins = (a, b) => a && b && a.kind === "text" && b.kind === "text" && a.userId === b.userId && Math.abs(b.at - a.at) < 5 * 60_000 && a.at.toDateString() === b.at.toDateString();
      const first = newDay || !joins(prev, m), last = !joins(m, after);
      const status = m === lastMine || m.state === "failed" ? this.status(m) : "";
      const reactions = [...(this.reactions.get(m.id) ?? [])], votes = [...(this.votes.get(m.id) ?? [])];
      const sig = JSON.stringify([m.id, m.payload, m.state, first, last, status, reactions, votes, this.name(m.userId), this.members.length]);
      keep("m" + (m.clientId ?? m.id), sig, () => (m.kind === "text" ? this.bubble(m, { first, last, status, reactions, votes }) : this.eventRow(m)), !after);
    });
    this.nodes = next;
    // Only move what changed, so playing audio and selected text survive.
    let at = this.list.firstChild;
    for (const el of rows) {
      if (el === at) at = at.nextSibling;
      else this.list.insertBefore(el, at);
    }
    while (at) { const gone = at; at = at.nextSibling; gone.remove(); }
  }

  status(m) {
    if (m.state === "sending") return "Sending…";
    if (m.state === "failed") return "Not sent";
    const others = this.members.filter((x) => x.user_id !== this.be.me).map((x) => this.receipts.get(x.user_id)).filter(Boolean);
    const read = others.filter((r) => r.read_id >= m.id);
    if (this.conv.kind === "dm" && read.length) return "Read" + (read[0].read_at ? " " + f.time(new Date(read[0].read_at)) : "");
    if (read.length) return read.length >= this.members.length - 1 ? "Read by everyone" : "Read by " + (read.length > 3 ? read.length : read.map((r) => this.name(r.user_id).split(" ")[0]).join(", "));
    return others.some((r) => r.delivered_id >= m.id) ? "Delivered" : "Sent";
  }

  eventRow(m) {
    const panel = { plan: "plans", exam: "plans", material: "notes" }[m.kind];
    return h(panel ? "button.event.tap" : "p.event", panel ? { type: "button", onclick: () => this.app.togglePanel(panel, true) } : {}, icon(EVENT_ICONS[m.kind] ?? "info"), h("span", m.payload.text));
  }

  bubble(m, { first, last, status, reactions, votes }) {
    const p = m.payload, mine = m.userId === this.be.me, gif = p.t === "text" && isGiphy(p.gif?.url) && p.gif;
    const body = h("div.bubble", { class: [mine ? "mine" : "", gif ? (gif.sticker ? "sticker" : "image") : "", ["image", "sticker"].includes(p.t) ? p.t : "", p.t === "text" && !p.poll && !p.once && !p.reply_to && f.onlyEmoji(p.text ?? "") ? "jumbo" : "", ["deleted", "locked"].includes(p.t) ? "quiet" : ""].join(" ") });
    if (p.fwd) body.append(h("small.forwarded", icon("forward"), "Forwarded"));
    if (p.reply_to || p.reply_text) {
      body.append(h("button.quote", { type: "button", onclick: () => attempt(() => this.jumpTo(p.reply_to)) },
        h("strong", this.name(p.reply_user)), h("span", p.reply_text ?? "Message")));
    }
    if (p.t === "deleted") body.append(h("span", icon("delete"), "This message was deleted"));
    else if (p.t === "locked") body.append(h("span", icon("lock"), "Waiting for someone in the chat to share the key"));
    else if (p.t === "image" && p.media) body.append(this.photo(p));
    else if (p.t === "sticker" && p.media) body.append(h("button.photo", { type: "button", ariaLabel: "Open sticker", onclick: () => attempt(() => this.openSticker(p.media)) }, this.lazyImage(p.media, "Sticker")));
    else if (p.contact && p.media) body.append(this.contactCard(p));
    else if (p.t === "file" && p.video && p.media) body.append(this.videoTile(p));
    else if (p.t === "file" && p.media) body.append(p.voice ? voicePlayer(p.media, p.voice, (r) => this.be.mediaUrl(r)) : this.fileRow(p.media));
    if (p.once) body.append(this.onceRow(m, new Map(votes)));
    else if (gif) body.append(h("img.giphy", { src: gif.url, alt: gif.sticker ? "Sticker" : "GIF", width: Number(gif.w) || 200, height: Number(gif.h) || 200, loading: "lazy" }));
    else if (p.poll) body.append(this.poll(m, p.poll, new Map(votes)));
    else if (p.text && ["text", "legacy", "image"].includes(p.t)) body.append(...[this.linkCard(p), h("div.text", this.richText(p))].filter(Boolean));
    const usable = m.id > 0 && !["deleted"].includes(p.t);
    const more = (anchor) => this.messageMenu(m, anchor);
    body.oncontextmenu = (e) => {
      if (!usable || e.target.closest("a") || String(getSelection())) return;
      e.preventDefault();
      more({ getBoundingClientRect: () => new DOMRect(e.clientX, e.clientY, 0, 0) });
    };
    // Two quick taps are a heart, as in the app. A mouse selects a word that way, so only for fingers.
    let tapped = -Infinity;
    body.addEventListener("pointerup", (e) => {
      if (e.pointerType !== "touch" || !usable || e.target.closest("a, button")) return;
      if (e.timeStamp - tapped < 300) { tapped = -Infinity; this.react(m, REACTIONS[0]); } else tapped = e.timeStamp;
    });
    const counts = new Map();
    for (const [, emoji] of reactions) counts.set(emoji, (counts.get(emoji) ?? 0) + 1);
    const own = this.reactions.get(m.id)?.get(this.be.me);
    return h("div.row", { class: [mine ? "mine" : "", first ? "first" : "", last ? "last" : ""].join(" ") },
      !mine && (last ? h("button.face", { type: "button", ariaLabel: `About ${this.name(m.userId)}`, onclick: () => this.app.openPerson(m.userId, this.member(m.userId)?.profiles) }, avatar(this.name(m.userId), this.member(m.userId)?.profiles.avatar_url, m.userId, "small")) : h("span.gap")),
      h("div.stack",
        first && !mine && this.conv.kind !== "dm" && h("span.sender", this.name(m.userId)),
        h("div.line", body, usable && h("div.tools",
          iconButton("add_reaction", "React", (e) => this.reactionMenu(m, e.currentTarget)),
          this.canSend && iconButton("reply", "Reply", () => this.setReply(m)), iconButton("more_horiz", "More", (e) => more(e.currentTarget)))),
        counts.size > 0 && h("div.reactions", [...counts].map(([emoji, n]) => h("button", {
          type: "button", class: own === emoji ? "own" : "", title: reactions.filter((r) => r[1] === emoji).map((r) => this.name(r[0])).join(", "), ariaLabel: `${emoji} ${n}`,
          onclick: () => this.react(m, emoji),
        }, emoji, n > 1 && " " + n))),
        last && h("span.when", f.time(m.at), p.edited && " · Edited", status && " · " + status),
        !last && status && h("span.when", status),
        m.state === "failed" && h("span.failed", h("button.text", { type: "button", onclick: () => this.deliver(m) }, "Try again"),
          h("button.text", { type: "button", onclick: () => { this.app.outbox.discard(m); this.messages = this.messages.filter((x) => x.clientId !== m.clientId); this.render(); } }, "Delete"))));
  }

  richText(p) {
    const names = this.members.map((x) => x.profiles.display_name).concat("all").sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const pattern = new RegExp(`(https?://[^\\s<>"]+[^\\s<>".,;:!?)'\\]])${p.mentions?.length || p.all ? `|(@(?:${names.join("|")}))` : ""}`, "giu");
    const out = [];
    let at = 0;
    for (const hit of p.text.matchAll(pattern)) {
      out.push(p.text.slice(at, hit.index));
      out.push(hit[1] ? h("a", { href: hit[1], target: "_blank", rel: "noopener noreferrer" }, hit[1]) : h("b.mention", hit[0]));
      at = hit.index + hit[0].length;
    }
    return [...out, p.text.slice(at)];
  }

  lazyImage(ref, alt) {
    const img = h("img", { alt, width: ref.w ?? 320, height: ref.h ?? 320 });
    if (ref.thumb) img.src = "data:image/jpeg;base64," + ref.thumb;
    img.classList.add("loading");
    this.be.mediaUrl(ref).then((url) => { img.src = url; img.classList.remove("loading"); }).catch((e) => { console.error(e); img.alt = "Couldn't load this picture"; });
    return img;
  }
  photo(p) {
    return h("button.photo", { type: "button", ariaLabel: "Open photo", onclick: () => this.openPhoto(p.media) }, this.lazyImage(p.media, p.text ? "Photo: " + p.text : "Photo"));
  }
  /** With the chat's other photos to either side. Not the ones that can only be seen once. */
  openPhoto(ref) {
    const photos = (messages) => messages.filter((m) => m.payload.t === "image" && m.payload.media && !m.payload.once && !this.hidden.has(m.id)).map((m) => m.payload.media);
    const shown = (refs) => refs.map((r) => ({ img: () => this.lazyImage(r, "Photo"), save: () => this.download(r) }));
    const here = photos(this.messages);
    // Only the end of the chat is loaded. Which messages before that are photos shows once they're decrypted, so finding some can take a few pages.
    let before = this.reachedStart ? null : this.oldest();
    const older = async () => {
      for (let page = 0; page < 20 && before != null; page++) {
        const list = await this.be.messages(this.id, { before, limit: 200 });
        before = list.length < 200 ? null : list[0].id;
        const found = photos(list);
        if (found.length) return shown(found);
      }
      return [];
    };
    viewPhotos("Photo", shown(here), Math.max(0, here.findIndex((r) => r.path === ref.path)), before == null ? null : older);
  }
  /** A frame, the length, and the video itself once it's opened. */
  videoTile(p) {
    return h("button.photo.video", { type: "button", ariaLabel: "Play video", onclick: () => attempt(async () => {
      const video = h("video.player", { src: await this.be.mediaUrl(p.media), controls: true, autoplay: true, playsInline: true });
      sheet("Video", () => [video, h("div.actions", busyButton("button.tonal", "Download", () => this.download(p.media)))], { cls: "wide", onclose: () => video.pause() });
    }) }, p.video.poster ? this.lazyImage(p.video.poster, "Video") : h("span.no-poster"), h("span.play", icon("play_arrow")), h("small", f.clock(p.video.ms)));
  }
  /** What the sender's phone found behind the link. Where it goes is read from the address, whatever the title says. */
  linkCard(p) {
    const link = p.t === "text" && p.link;
    if (!link || typeof link.title !== "string" || link.url !== f.firstLink(p.text)) return null;
    let url;
    try { url = new URL(link.url); } catch { return null; }
    return h("a.link-card", { href: url.href, target: "_blank", rel: "noopener noreferrer" }, link.pic && h("img", { src: "data:image/jpeg;base64," + link.pic, alt: "" }),
      h("span", h("strong", link.title.slice(0, 120)), h("small", url.hostname.replace(/^www\./, ""))));
  }
  /** Up close, with a way to keep it, like tapping one in WhatsApp. */
  async openSticker(ref) {
    const user = this.app.libraryId, kept = await library.find(user, "sticker", ref.sha256.slice(0, 24));
    sheet("Sticker", (close) => [h("div.sticker-big", this.lazyImage(ref, "Sticker")), h("div.actions", kept
      ? h("button.tonal", { type: "button", onclick: () => attempt(async () => { close(); await library.forget(user, kept); this.app.syncStickers(); toast("Removed from your stickers"); }) }, "Remove from my stickers")
      : busyButton("button.primary", "Save sticker", async () => { await this.saveSticker(ref, "sticker"); close(); }))]);
  }
  async saveSticker(ref, kind) {
    await library.keep(this.app.libraryId, kind, await (await fetch(await this.be.mediaUrl(ref))).blob());
    this.app.syncStickers();
    toast(kind === "gif" ? "Saved to your GIFs" : "Saved to your stickers");
  }
  fileRow(ref) {
    const b = h("button.file", { type: "button", onclick: async () => { b.disabled = true; await attempt(() => this.download(ref)); b.disabled = false; } },
      icon(ref.mime === "application/pdf" ? "picture_as_pdf" : "description"), h("span", h("strong", ref.name ?? "File"), h("small", f.size(ref.size ?? 0) + " · Download")));
    return b;
  }
  contactCard({ contact: { name, phones = [], emails = [] }, media }) {
    name = String(name ?? "Contact");
    const line = (kind, v) => h("a", { href: kind + String(v).replace(kind === "tel:" ? /[^+\d]/g : /[\s<>?&]/g, "") }, String(v));
    return h("div.contact", h("div", avatar(name, null, name), h("strong", name)),
      phones.slice(0, 5).map((p) => line("tel:", p)), emails.slice(0, 5).map((e) => line("mailto:", e)),
      busyButton("button.text", "Save contact", () => this.download(media)));
  }
  async download(ref) {
    const url = await this.be.mediaUrl(ref);
    h("a", { href: url, download: ref.name ?? "gng-photo.jpg" }).click();
  }

  poll(m, poll, votes) {
    const mine = votes.get(this.be.me) ?? [];
    const counts = poll.options.map((_, i) => [...votes.values()].filter((v) => v.includes(i)).length);
    const top = Math.max(...counts);
    return h("div.poll", h("strong", poll.question), h("small", poll.multiple ? "Pick any number" : "Pick one"),
      poll.options.map((option, i) => h("button.option", {
        type: "button", ariaPressed: String(mine.includes(i)), disabled: m.id < 0, class: counts[i] === top && top ? "top" : "",
        onclick: () => this.vote(m, f.toggleVote(this.votes.get(m.id)?.get(this.be.me) ?? [], i, poll.multiple)),
      }, h("span", mine.includes(i) && icon("check_circle_fill", "Your vote"), h("span", option), h("b", String(counts[i]))),
        h("i", h("i", { style: { width: (votes.size ? (counts[i] / votes.size) * 100 : 0) + "%" } })))),
      h("button.text", { type: "button", disabled: !votes.size, onclick: () => sheet(poll.question, () => poll.options.map((option, i) => [
        h("h3", `${option} · ${counts[i]}`), counts[i] ? this.peopleRows([...votes].filter(([, v]) => v.includes(i)).map(([id]) => [id])) : h("p.muted", "No votes"),
      ])) }, votes.size ? `${votes.size} voted · see votes` : "No votes yet"));
  }
  peopleRows(rows) {
    return rows.map(([id, detail]) => h("div.person", avatar(this.name(id), this.member(id)?.profiles.avatar_url, id), h("span", h("strong", this.name(id)), detail && h("small", detail))));
  }

  // --- view-once photos ---

  onceRow(m, votes) {
    const state = f.onceState(m, this.be.me, this.members.map((x) => x.user_id), new Set(votes.keys()));
    const note = state === "ready" ? "You can open it once" : state === "opened" ? "Opened" : state === "expired" ? "Expired"
      : !state.opened ? "View once · not opened yet" : state.of <= 1 ? "View once · opened" : `View once · opened by ${state.opened} of ${state.of}`;
    return h("button.file.once", { type: "button", disabled: state !== "ready" || m.id < 0, onclick: () => attempt(() => this.openOnce(m)) }, icon(state === "ready" ? "timer" : "image"),
      h("span", h("strong", state === "ready" ? "Open photo" : "Photo"), h("small", note)));
  }
  /** Marked as opened before it's shown, so there's no second look. Nothing of it stays in this browser. */
  async openOnce(m) {
    if (this.openingOnce || this.votes.get(m.id)?.has(this.be.me)) return;
    this.openingOnce = true;
    try {
      const bytes = await this.be.mediaBytes(m.payload.once.media);
      await this.be.vote(this.id, m.id, [0]);
      this.setSmall(this.votes, m.id, this.be.me, [0]);
      const url = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
      sheet("Photo", () => [h("img.once-photo", { src: url, alt: "Photo", draggable: false, oncontextmenu: (e) => e.preventDefault() }), m.payload.once.text && h("p", m.payload.once.text), h("p.muted", "When you close this, it's gone.")],
        { cls: "wide", onclose: () => URL.revokeObjectURL(url) });
    } finally {
      this.openingOnce = false;
    }
  }
  /** Ones I sent that everyone has opened: off the server. */
  clearOpened() {
    for (const m of this.messages) {
      const key = `gng:once-cleared:${m.id}`;
      if (m.id < 0 || m.userId !== this.be.me || !m.payload.once || localStorage.getItem(key)) continue;
      if (!f.onceDone(m, this.members.map((x) => x.user_id), new Set(this.votes.get(m.id)?.keys()))) continue;
      localStorage.setItem(key, "1");
      this.be.removeMedia(m.payload.once.media).catch((e) => { localStorage.removeItem(key); console.warn("view once:", e.message); });
    }
  }

  // --- forwarding ---

  async forward(m) {
    const { app } = this, chosen = new Set();
    const chats = await app.writable();
    const label = (v) => (v.parent_id ? `${app.gangOf(v).name} · ${v.announcements ? v.name : "#" + v.name}` : app.convName(v));
    sheet("Send to", (close) => {
      const send = h("button.primary", { type: "submit", disabled: true }, "Send");
      return h("form.stacked", { onsubmit: (e) => {
        e.preventDefault(); close();
        attempt(async () => {
          let sent = 0, failed;
          for (const id of chosen) try { await this.be.send(this.be.draft(id, await this.copyFor(m.payload, id))); sent++; } catch (x) { failed = x; }
          if (!sent) throw failed;
          toast(sent < chosen.size ? `Sent to ${sent} of ${chosen.size} chats` : sent === 1 ? "Sent" : `Sent to ${sent} chats`);
        });
      } }, h("p.muted", f.preview(m.payload).slice(0, 120)), h("div.targets", chats.map((v) => h("label.owes", h("span", label(v)), h("input", { type: "checkbox", value: v.id, onchange: (e) => {
        if (e.target.checked && chosen.size >= 5) { e.target.checked = false; return toast("Up to 5 chats at a time"); }
        chosen[e.target.checked ? "add" : "delete"](v.id); send.disabled = !chosen.size;
      } })))), h("div.actions", send));
    });
  }
  /** Files belong to one chat, so another one gets its own copy, with a new key. */
  async copyFor(p, group) {
    const again = async (ref) => { const { path, key, sha256, mime, size, ...extra } = ref; return this.be.upload(group, await this.be.mediaBytes(ref), mime, extra); };
    const { reply_to, reply_user, reply_text, mentions, edited, all, ...rest } = p;
    return { ...rest, t: p.t === "legacy" ? "text" : p.t, fwd: true, ...(p.media && { media: await again(p.media) }), ...(p.video && { video: { ...p.video, ...(p.video.poster && { poster: await again(p.video.poster) }) } }) };
  }

  // --- acting on a message -------------------------------------------------------------------------------------------

  reactionRow(m, done) {
    const own = this.reactions.get(m.id)?.get(this.be.me);
    return h("div.emoji-row", REACTIONS.map((emoji) => h("button", { type: "button", class: own === emoji ? "own" : "", ariaLabel: "React " + emoji, onclick: () => { done(); this.react(m, emoji); } }, emoji)),
      h("button", { type: "button", ariaLabel: "Any emoji", title: "Any emoji", onclick: () => { done(); this.anyReaction(m); } }, icon("add")));
  }
  anyReaction(m) {
    attempt(async () => {
      const { emojiPicker } = await import("./picker.js");
      sheet("React", (close) => h("div.react-any", emojiPicker((emoji) => { close(); this.react(m, emoji); })));
    });
  }
  showReactions(m) {
    sheet("Reactions", (close) => [...(this.reactions.get(m.id) ?? [])].map(([id, emoji]) => h("button.person", { type: "button", disabled: id !== this.be.me, onclick: () => { close(); this.react(m, emoji); } },
      avatar(this.name(id), this.member(id)?.profiles.avatar_url, id), h("span", h("strong", this.name(id)), id === this.be.me && h("small", "Tap to remove")), h("b.reacted", emoji))));
  }
  reactionMenu(m, anchor) { const close = menu(anchor, [], this.reactionRow(m, () => close())); }

  messageMenu(m, anchor) {
    const p = m.payload, mine = m.userId === this.be.me, age = Date.now() - m.at;
    const pinned = this.pins.some((x) => x.id === m.id);
    const close = menu(anchor, [
      this.canSend && ["reply", "Reply", () => this.setReply(m)],
      f.canForward(m) && ["forward", "Forward", () => attempt(() => this.forward(m))],
      p.text && !p.once && ["content_copy", "Copy text", () => attempt(async () => { await navigator.clipboard.writeText(p.text); toast("Copied"); })],
      p.media && (p.t === "sticker" || p.media.mime === "image/gif") && ["mood", p.t === "sticker" ? "Save sticker" : "Save GIF", () => attempt(() => this.saveSticker(p.media, p.t === "sticker" ? "sticker" : "gif"))],
      p.media && p.t !== "sticker" && ["download", "Download", () => attempt(() => this.download(p.media))],
      this.canSend && ["push_pin", pinned ? "Unpin" : "Pin", () => attempt(async () => { await this.be.setPinned(m.id, !pinned); await this.refreshPins(); })],
      mine && p.t === "text" && !p.poll && !p.gif && !p.once && age < EDIT_MS && ["edit", "Edit", () => this.setEdit(m)],
      this.reactions.get(m.id)?.size > 0 && ["add_reaction", "Reactions", () => this.showReactions(m)],
      mine && ["info", "Who's read it", () => this.showReceipts(m)],
      ["visibility_off", "Delete for me", () => this.hide(m), true],
      mine && age < DELETE_MS && ["delete", "Delete for everyone", () => confirmSheet("Delete for everyone?", "It disappears from everyone's chat.", "Delete",
        () => attempt(async () => { const gone = await this.be.deleteForEveryone(m); this.merge([gone]); this.render(); this.refreshPins(); })), true],
    ], this.reactionRow(m, () => close()));
  }
  hide(m) {
    this.hidden.add(m.id);
    localStorage.setItem(this.hiddenKey, JSON.stringify([...this.hidden]));
    this.render();
  }
  async showReceipts(m) {
    const rows = await attempt(() => this.be.receipts(this.id, m.id));
    if (rows) {
      sheet("Message info", () => this.peopleRows(rows.map((r) => [r.user_id,
        r.read_at ? "Read " + f.shortWhen(new Date(r.read_at)) : r.delivered_at ? "Delivered " + f.shortWhen(new Date(r.delivered_at)) : "Not delivered yet"])));
    }
  }
  async react(m, emoji) {
    if (m.id < 0) return;
    const before = this.reactions.get(m.id)?.get(this.be.me);
    const next = before === emoji ? null : emoji;
    this.setSmall(this.reactions, m.id, this.be.me, next);
    try { await this.be.react(this.id, m.id, next); } catch (e) { this.setSmall(this.reactions, m.id, this.be.me, before); toast(friendly(e)); }
  }
  /** Shown straight away; quick taps go out one after another, each with the latest picks. */
  vote(m, picks) {
    const before = this.votes.get(m.id)?.get(this.be.me);
    this.setSmall(this.votes, m.id, this.be.me, picks);
    this.voting = (this.voting ?? 0) + 1;
    this.voteQueue = (this.voteQueue ?? Promise.resolve()).then(() => this.be.vote(this.id, m.id, this.votes.get(m.id)?.get(this.be.me) ?? []))
      .catch((e) => { this.setSmall(this.votes, m.id, this.be.me, before); toast(friendly(e)); }).finally(() => { this.voting--; });
  }

  // --- pinned messages and search -----------------------------------------------------------------------------------------

  renderBar() {
    if (this.searching) return;
    const pin = this.pins[(this.pinIndex ?? 0) % (this.pins.length || 1)];
    this.bar.replaceChildren(...(pin ? [h("div.pinned", icon("push_pin_fill"), h("button", {
      type: "button", onclick: () => { attempt(() => this.jumpTo(pin.id)); this.pinIndex = ((this.pinIndex ?? 0) + 1) % this.pins.length; this.renderBar(); },
    }, h("strong", this.pins.length > 1 ? `Pinned ${this.pins.indexOf(pin) + 1} of ${this.pins.length}` : "Pinned"), h("span", f.preview(pin.payload))),
    this.canSend && iconButton("close", "Unpin", () => attempt(async () => { await this.be.setPinned(pin.id, false); await this.refreshPins(); })))] : []));
  }

  openSearch() {
    if (this.searching) return this.bar.querySelector("input")?.focus();
    this.searching = true;
    let words = [], hits = [], at = 0, before = null, timer, run = 0;
    const count = h("span.count");
    const note = h("div.search-note");
    const show = (busy) => {
      count.textContent = hits.length ? `${at + 1} of ${hits.length}` : "";
      older.disabled = at >= hits.length - 1;
      newer.disabled = at === 0;
      note.hidden = !words.length || at < hits.length - 1;
      const done = before === null;
      note.replaceChildren(h("span", busy ? "Searching older messages…" : done ? (hits.length ? "That's the oldest match" : "Nothing found") : hits.length ? "Oldest match so far" : "Nothing in recent messages"),
        !busy && !done && h("button.text", { type: "button", onclick: () => attempt(searchOlder) }, "Search older"));
    };
    const go = (to) => { at = to; show(); if (hits[at]) attempt(() => this.jumpTo(hits[at])); };
    const find = (list) => list.filter((m) => m.id > 0 && !this.hidden.has(m.id) && f.matches(words, f.searchText(m.payload))).map((m) => m.id).reverse();
    // The server can't read messages, so older ones are fetched and decrypted here, a page at a time.
    const searchOlder = async () => {
      const mine = run, from = hits.length;
      show(true);
      try {
        for (let page = 0; page < 10 && before !== null && hits.length === from; page++) {
          const list = await this.be.messages(this.id, { before, limit: 200 });
          if (mine !== run || this.closed) return;
          hits.push(...find(list));
          before = list.length < 200 ? null : list[0].id;
        }
      } finally {
        if (mine === run) hits.length > from ? go(from) : show();
      }
    };
    const older = iconButton("expand_less", "Older match", () => go(at + 1));
    const newer = iconButton("expand_more", "Newer match", () => go(at - 1));
    const input = h("input", {
      type: "search", id: "chat-search", placeholder: "Search this chat", ariaLabel: "Search this chat",
      oninput: () => {
        clearTimeout(timer);
        run++;
        timer = setTimeout(() => {
          words = f.searchWords(input.value);
          hits = find(this.messages);
          before = this.reachedStart ? null : this.oldest() ?? null;
          go(0);
        }, 200);
      },
      onkeydown: (e) => {
        if (e.key === "Escape") close();
        if (e.key === "Enter" && hits.length) { const to = at + (e.shiftKey ? -1 : 1); if (to >= 0 && to < hits.length) go(to); }
      },
    });
    const close = () => { run++; clearTimeout(timer); this.searching = false; this.renderBar(); };
    this.bar.replaceChildren(h("div.searchbar", h("div", icon("search"), input, count, older, newer, iconButton("close", "Close search", close)), note));
    show();
    input.focus();
  }

  // --- writing ------------------------------------------------------------------------------------------------------------------

  renderComposer() {
    if (this.isRequest) {
      const stop = async () => { if (await this.app.block({ ...this.member(this.conv.other_user_id)?.profiles, ...this.app.person(this.conv.other_user_id), id: this.conv.other_user_id })) await this.app.afterRequest(this.id, false); };
      const answer = (accept) => attempt(async () => { await this.be.respond(this.id, accept); await this.app.afterRequest(this.id, accept); });
      return this.composer.replaceChildren(h("div.request", h("p", `${this.app.convName(this.conv)} wants to message you. They won't know you've seen this until you accept.`),
        h("div.actions", h("button.text", { type: "button", onclick: stop }, "Block"), h("button.text", { type: "button", onclick: () => answer(false) }, "Decline"), h("button.primary", { type: "button", onclick: () => answer(true) }, "Accept"))));
    }
    if (this.isBlocked) return this.composer.replaceChildren(h("p.note.blocked", `You blocked ${this.app.convName(this.conv).split(" ")[0]}.`, h("button.text", { type: "button", onclick: () => this.app.setBlocked(this.app.blocked.get(this.conv.other_user_id), false) }, "Unblock")));
    if (!this.canSend) return this.composer.replaceChildren(h("p.note", this.conv.announcements ? "Only admins can post announcements." : "Only admins can send messages here."));
    this.sendButton = iconButton("send", "Send", () => (this.input.value.trim() ? this.submit() : this.startRecording()), "send");
    this.files = h("input", { type: "file", multiple: true, hidden: true, onchange: () => { this.sendFiles([...this.files.files]); this.files.value = ""; } });
    this.composer.replaceChildren(this.files, iconButton("add", "Attach", (e) => menu(e.currentTarget, [
      ["photo_library", "Photos and files", () => this.files.click()], ["photo_camera", "Camera", () => attempt(() => this.takePhoto())], ["timer", "View-once photo", () => this.oncePhoto()], ["person", "Contact", () => this.newContact()], ["bar_chart", "Poll", () => this.newPoll()],
    ])), this.input, this.moodButton = iconButton("mood", "Emojis, stickers and GIFs", () => this.togglePicker()),
      iconButton("photo_camera", "Take a photo", () => attempt(() => this.takePhoto()), "camera-button"), this.sendButton);
    this.resize();
  }
  async togglePicker() {
    if (this.closePicker) return this.closePicker();
    const { openPicker } = await import("./picker.js");
    if (this.closed || this.closePicker) return;
    this.closePicker = openPicker(this.composer, this.moodButton, this.app.libraryId, {
      emoji: (e) => { this.input.setRangeText(e, this.input.selectionStart, this.input.selectionEnd, "end"); this.onInput(); },
      changed: () => this.app.syncStickers(), online: (payload) => this.post(payload),
      sticker: (blob) => attempt(() => this.sendSticker(blob)), gif: (blob) => attempt(() => this.sendGif(blob)),
      closed: () => { this.closePicker = null; if (matchMedia("(hover: hover)").matches) this.input.focus(); },
    });
  }
  async sendSticker(blob) {
    const reply = this.withReply({});
    const media = await this.be.upload(this.id, new Uint8Array(await blob.arrayBuffer()), blob.type || "image/webp", { name: "sticker.webp", w: 512, h: 512 });
    await this.post({ t: "sticker", ...reply, media });
  }
  async sendGif(blob, reply = this.withReply({})) {
    const { bytes, ...about } = await prepareGif(blob);
    await this.post({ t: "image", ...reply, media: await this.be.upload(this.id, bytes, "image/gif", { name: "gif.gif", ...about }) });
  }
  async sendContact(contact) {
    const reply = this.withReply({});
    const name = (contact.name.replace(/[^\p{L}\p{N} ._-]/gu, "").trim() || "Contact") + ".vcf";
    const media = await this.be.upload(this.id, new TextEncoder().encode(f.vcard(contact)), "text/vcard", { name });
    // Still a file, so the phone app shows a contact file it can open.
    await this.post({ t: "file", ...reply, media, contact });
  }

  resize() {
    this.input.style.height = "auto";
    this.input.style.height = Math.min(this.input.scrollHeight, 180) + "px";
    if (!this.sendButton) return;
    const writing = this.edit || this.input.value.trim();
    this.composer.classList.toggle("writing", !!writing);
    this.sendButton.replaceChildren(icon(this.edit ? "check" : writing ? "send" : "mic"));
    this.sendButton.ariaLabel = this.sendButton.title = this.edit ? "Save" : writing ? "Send" : "Record a voice message";
  }
  onInput() {
    this.resize();
    if (this.input.value.trim() && !this.edit) this.typing?.ping();
    this.suggestMentions();
  }
  onKey(e) {
    if (e.isComposing) return;
    if (this.suggestions) {
      const { list } = this.suggestions;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); this.suggestions.at = (this.suggestions.at + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length; return this.drawMentions(); }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); return this.pickMention(list[this.suggestions.at]); }
      if (e.key === "Escape") { e.preventDefault(); return this.closeMentions(); }
    }
    // On a phone keyboard Enter is a new line; the button sends.
    if (e.key === "Enter" && !e.shiftKey && matchMedia("(hover: hover)").matches) { e.preventDefault(); if (this.input.value.trim()) this.submit(); }
    if (e.key === "Escape") this.clearContext();
    if (e.key === "ArrowUp" && !this.input.value) {
      const last = this.messages.findLast((m) => m.userId === this.be.me && m.id > 0 && !this.hidden.has(m.id) && m.payload.t === "text" && !m.payload.poll && !m.payload.gif && !m.payload.once);
      if (last && Date.now() - last.at < EDIT_MS) { e.preventDefault(); this.setEdit(last); }
    }
  }

  suggestMentions() {
    const before = this.input.value.slice(0, this.input.selectionStart);
    const typed = /(?:^|\s)@([\p{L}\p{N}. ]{0,30})$/u.exec(before)?.[1].toLowerCase();
    if (typed === undefined || this.conv.kind === "dm") return this.closeMentions();
    const list = ["all", ...this.members.filter((m) => m.user_id !== this.be.me).map((m) => m.profiles.display_name)].filter((n) => n.toLowerCase().startsWith(typed) && n.toLowerCase() !== typed.trim());
    if (!list.length) return this.closeMentions();
    this.suggestions?.el.remove();
    this.suggestions = { list, at: 0, start: before.length - typed.length, el: h("div.mentions", { role: "listbox", ariaLabel: "People to mention" }) };
    this.composer.append(this.suggestions.el);
    this.drawMentions();
  }
  drawMentions() {
    const { el, list, at } = this.suggestions;
    el.replaceChildren(...list.map((n, i) => h("button", { type: "button", role: "option", ariaSelected: String(i === at), onclick: () => this.pickMention(n) }, "@" + n, n === "all" && h("small", "Everyone here"))));
    el.children[at].scrollIntoView({ block: "nearest" });
  }
  pickMention(name) {
    const { start } = this.suggestions;
    this.input.setRangeText(name + " ", start, this.input.selectionStart, "end");
    this.closeMentions();
    this.input.focus();
    this.resize();
  }
  closeMentions() { this.suggestions?.el.remove(); this.suggestions = null; }
  /** Who a text tags: "@" and their full name, or @all. */
  tagged(text) {
    if (this.conv.kind === "dm") return {};
    const others = this.members.filter((m) => m.user_id !== this.be.me);
    if (/(^|\s)@all\b/i.test(text)) return { mentions: others.map((m) => m.user_id).slice(0, 50), all: true };
    const mentions = others.filter((m) => text.includes("@" + m.profiles.display_name)).map((m) => m.user_id).slice(0, 50);
    return mentions.length ? { mentions } : {};
  }

  setReply(m) { this.clearContext(); this.reply = m; this.renderContext("reply", "Replying to " + this.name(m.userId), f.preview(m.payload)); }
  /** [text]: what I'd made of it already. What was in the box comes back afterwards. */
  setEdit(m, text = m.payload.text) { this.clearContext(); this.beforeEdit = this.input.value; this.edit = m; this.input.value = text; this.renderContext("edit", "Editing", m.payload.text); this.resize(); }
  clearContext() {
    if (this.edit) { this.input.value = this.beforeEdit ?? ""; this.beforeEdit = ""; }
    this.reply = this.edit = null;
    this.context.replaceChildren();
    this.resize();
  }
  renderContext(i, title, text) {
    this.context.replaceChildren(h("div.context", icon(i), h("span", h("strong", title), h("span", text)), iconButton("close", "Cancel", () => this.clearContext())));
    this.input.focus();
  }

  submit() {
    const text = this.input.value.trim();
    const editing = this.edit;
    const tags = this.tagged(text);
    if (editing) {
      this.clearContext();
      if (text === editing.payload.text) return;
      this.saveEdit(editing, text, tags.mentions ?? []);
    } else {
      this.input.value = "";
      this.post({ t: "text", text, ...tags });
    }
    this.resize();
    this.closeMentions();
  }
  async saveEdit(m, text, mentions) {
    try {
      this.take(await this.be.edit(m, text, mentions));
    } catch (e) {
      console.error(e);
      toast(friendly(e));
      // Back to editing, with what I'd written; also if I've gone to another chat meanwhile.
      const chat = this.app.chat?.id === this.id ? this.app.chat : null;
      if (chat && !chat.edit) chat.setEdit(m, text); else if (!chat) edits.set(this.id, { message: m, text });
    }
  }
  /** Takes the reply that's being written, if any. */
  withReply(payload) {
    const to = this.reply;
    if (!to) return payload;
    this.clearContext();
    return { ...payload, reply_to: to.id, reply_user: to.userId, reply_text: f.preview(to.payload).slice(0, 140) };
  }
  post(payload) {
    const sent = this.deliver(this.be.draft(this.id, this.withReply(payload)));
    this.toBottom();
    return sent;
  }
  /** A message that's on its way, arrived, failed or changed. */
  take(m) {
    if (this.closed) return;
    this.messages = this.messages.filter((x) => !m.clientId || x.clientId !== m.clientId);
    this.merge([m]);
    this.render();
  }
  deliver(m) { return this.app.outbox.deliver(m); }

  /** Files that didn't get as far as being a message. */
  renderNotUploaded() {
    this.stuck?.remove();
    const all = notUploaded.get(this.id) ?? [];
    this.stuck = !all.length ? null : h("div.stuck", all.map((x) => h("p.note", h("span", `${x.file.name || "A file"} wasn't sent.`),
      h("button.text", { type: "button", onclick: () => { this.dropNotUploaded(x); this.sendFiles([x.file], x.reply); } }, "Try again"), h("button.text", { type: "button", onclick: () => this.dropNotUploaded(x) }, "Delete"))));
    if (this.stuck) this.context.before(this.stuck);
  }
  dropNotUploaded(x) { notUploaded.set(this.id, (notUploaded.get(this.id) ?? []).filter((y) => y !== x)); this.renderNotUploaded(); }
  async sendFiles(files, again) {
    for (const file of files) {
      const reply = again ?? this.withReply({});
      const note = h("p.note", `Sending ${file.name || "file"}…`);
      this.context.append(note);
      if (file.size > 25 * 1024 * 1024) { note.remove(); toast("Files can be up to 25 MB"); continue; }
      try {
        let p;
        if (file.type === "image/gif") {
          await this.sendGif(file, reply);
          library.keep(this.app.libraryId, "gif", file).catch(() => {});
        } else if (/^image\/(jpeg|png|webp|heic|avif|bmp)/.test(file.type)) {
          p = await preparePhoto(file);
          const media = await this.be.upload(this.id, p.bytes, "image/jpeg", { w: p.w, h: p.h, thumb: p.thumb });
          await this.post({ t: "image", ...reply, media });
        } else if (/^video\//.test(file.type) && (p = await prepareVideo(file))) {
          const poster = await this.be.upload(this.id, p.poster.bytes, "image/jpeg", { w: p.poster.w, h: p.poster.h, thumb: p.thumb });
          const media = await this.be.upload(this.id, new Uint8Array(await file.arrayBuffer()), /webm/.test(file.type) ? "video/webm" : "video/mp4", { name: file.name || "Video.mp4", w: p.w, h: p.h, thumb: p.thumb });
          await this.post({ t: "file", ...reply, media, video: { ms: p.ms, poster } });
        } else {
          const media = await this.be.upload(this.id, new Uint8Array(await file.arrayBuffer()), file.type || "application/octet-stream", { name: file.name });
          await this.post({ t: "file", ...reply, media });
        }
      } catch (e) {
        console.error(e);
        toast(friendly(e));
        // Uploading failed, so there's no message yet. The file is kept to try again, also if I've left the chat.
        notUploaded.set(this.id, [...(notUploaded.get(this.id) ?? []), { file, reply }]);
        if (this.app.chat?.id === this.id) this.app.chat.renderNotUploaded();
      }
      note.remove();
    }
  }


  async startRecording() {
    if (this.recording || this.startingRecording) return;
    this.startingRecording = true;
    stopPlayback();
    const label = h("strong", "0:00"), dot = h("i.dot");
    const rec = await attempt(() => record((ms, level) => { label.textContent = f.clock(ms); dot.style.transform = `scale(${1 + level * 1.5})`; }));
    this.startingRecording = false;
    if (!rec) return;
    if (this.closed) return rec.cancel();
    this.recording = rec;
    const done = () => { this.recording = null; this.renderComposer(); this.input.focus(); };
    const strip = h("div.recording", dot, label, h("span", "Recording…"));
    const discard = iconButton("delete", "Delete recording", () => { rec.cancel(); done(); });
    const send = iconButton("send", "Send voice message", async () => {
      send.disabled = discard.disabled = true;
      try {
        const clip = await rec.finish();
        strip.replaceChildren(h("span", "Sending…"));
        const media = await this.be.upload(this.id, clip.bytes, clip.mime, { name: clip.name });
        done();
        this.post({ t: "file", media, voice: clip.voice });
      } catch (e) {
        toast(friendly(e));
        // Too short: nothing to keep. Offline: leave it here so it can be sent again.
        if (/too short/.test(e.message)) return done();
        strip.replaceChildren(h("span", "Not sent. Try again?"));
        send.disabled = discard.disabled = false;
      }
    }, "send");
    this.composer.replaceChildren(discard, strip, send);
  }

  /** The camera, right here; then a look at the photo before it goes. */
  async takePhoto() {
    const video = h("video.viewfinder", { playsInline: true, muted: true, autoplay: true });
    let cam;
    let done;
    const shutter = h("button.shutter", { type: "button", disabled: true, ariaLabel: "Take photo", title: "Take photo", onclick: () => attempt(async () => { const photo = await cam.shoot(); cam.close(); done(); this.reviewPhoto(photo); }) });
    this.flip = iconButton("cameraswitch", "Other camera", () => attempt(async () => {
      shutter.disabled = this.flip.disabled = true; // there's no picture to take until the other one is on
      try { await cam.flip(); } finally { shutter.disabled = this.flip.disabled = false; }
    }));
    const close = done = sheet("Camera", () => [video, h("div.shutter-bar", h("span"), shutter, this.flip)], { cls: "camera", onclose: () => { this.cameraClosed = true; cam?.close(); } });
    this.closeCamera = close; // for leaving the chat meanwhile
    this.flip.hidden = true;
    this.cameraClosed = false;
    try { cam = await camera(video); } catch (e) { close(); throw e; }
    if (this.cameraClosed) return cam.close();
    shutter.disabled = false;
    this.flip.hidden = !cam.several;
  }
  oncePhoto() {
    const pick = h("input", { type: "file", accept: "image/*", onchange: () => { if (pick.files[0]) this.reviewPhoto(pick.files[0], true); } });
    this.oncePick = pick; // kept, or it could be cleaned up while the file window is open
    pick.click();
  }
  /** A photo before it goes out: a caption, and whether it can only be opened once. */
  reviewPhoto(blob, once = false, said = "") {
    const url = URL.createObjectURL(blob), caption = h("input", { type: "text", value: said, maxLength: 1000, placeholder: "Add a caption", ariaLabel: "Caption", autocomplete: "off" }), only = h("input", { type: "checkbox", checked: once });
    sheet("Send photo", (close) => h("form.stacked", { onsubmit: (e) => { e.preventDefault(); close(); const text = caption.value.trim(), one = only.checked;
      // One from the camera exists nowhere else: if it can't be sent, it comes back to try again.
      attempt(() => this.sendPhoto(blob, text, one).catch((e) => { this.reviewPhoto(blob, one, text); throw e; })); } }, h("img.review", { src: url, alt: "Your photo" }), caption,
      h("label.switch", h("span", h("strong", "View once"), h("small", "Everyone can open it one time")), only), h("div.actions", h("button.primary", { type: "submit" }, "Send"))), { onclose: () => URL.revokeObjectURL(url) });
  }
  async sendPhoto(blob, caption, once) {
    const reply = this.withReply({}), p = await preparePhoto(blob);
    // No blurred preview for a view-once photo: that would be a look too.
    const media = await this.be.upload(this.id, p.bytes, "image/jpeg", { name: "photo.jpg", w: p.w, h: p.h, ...(!once && { thumb: p.thumb }) });
    if (once) this.be.forgetMedia(media);
    await this.post(once ? { t: "text", ...reply, text: f.ONCE_TEXT, once: { media, ...(caption && { text: caption }) } } : { t: "image", ...reply, media, ...(caption && { text: caption }) });
  }
  newContact() {
    sheet("Send a contact", (close) => {
      const text = (label, type, max) => h("input", { type, maxLength: max, autocomplete: "off", placeholder: label });
      const name = text("Asha Rao", "text", 80), phone = text("+91 98765 43210", "tel", 30), email = text("Optional", "email", 100);
      name.required = true;
      const send = (contacts) => { close(); attempt(async () => { for (const c of contacts) await this.sendContact(c); }); };
      const files = h("input", { type: "file", accept: ".vcf,text/vcard,text/x-vcard", hidden: true, onchange: () => attempt(async () => {
        const found = f.readVcards(await files.files[0].text());
        files.value = "";
        if (!found.length) throw new Error("There's no contact in that file");
        if (found.length === 1) return send(found);
        // A whole address book: pick from it.
        list.replaceChildren(h("h3", `${found.length} contacts in that file`), ...found.slice(0, 500).map((c) => h("button.person", { type: "button", onclick: () => send([c]) }, avatar(c.name, null, c.name), h("span", h("strong", c.name), h("small", c.phones[0] ?? c.emails[0] ?? "")))));
      }) });
      const list = h("div");
      return [h("form.stacked", { onsubmit: (e) => {
        e.preventDefault();
        if (!phone.value.trim() && !email.value.trim()) return toast("Add a phone number or an email");
        send([{ name: name.value.trim(), phones: [phone.value.trim()].filter(Boolean), emails: [email.value.trim()].filter(Boolean) }]);
      } }, field("Name", name), field("Phone", phone), field("Email", email), h("div.actions", files,
        // Only some phone browsers can open the address book, and then you choose who.
        navigator.contacts?.select && h("button.tonal", { type: "button", onclick: () => attempt(async () => {
          const chosen = await navigator.contacts.select(["name", "tel", "email"], { multiple: true });
          if (chosen.length) send(chosen.map((c) => ({ name: c.name?.[0] || c.tel?.[0] || "Contact", phones: c.tel ?? [], emails: c.email ?? [] })));
        }) }, "From my contacts"),
        h("button.tonal", { type: "button", onclick: () => files.click() }, "From a .vcf file"), h("button.primary", { type: "submit" }, "Send"))), list];
    });
  }

  newPoll() {
    sheet("New poll", (close) => {
      const input = (label, max) => h("input", { type: "text", maxLength: max, ariaLabel: label, placeholder: label, oninput: () => update() });
      const question = input("Question", 200);
      const options = h("div.options", input("Option 1", 80), input("Option 2", 80));
      const multiple = h("input", { type: "checkbox", id: "poll-multiple" });
      const send = h("button.primary", { type: "button", disabled: true, onclick: () => {
        const draft = f.pollDraft(question.value, values());
        close();
        const poll = { ...draft, multiple: multiple.checked };
        this.post({ t: "text", text: f.pollText(poll), poll });
      } }, "Send poll");
      const values = () => [...options.children].map((o) => o.value);
      const update = () => {
        if (options.lastChild.value.trim() && options.children.length < f.MAX_OPTIONS) options.append(input("Option " + (options.children.length + 1), 80));
        send.disabled = !f.pollDraft(question.value, values());
      };
      return [question, options, h("label.switch", h("span", "Allow several answers"), multiple), h("p.muted", "Everyone in the chat can see who voted for what."), h("div.actions", send)];
    });
  }
}
