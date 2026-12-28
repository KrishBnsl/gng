// Rooms in the app: the bar in the chat, and the link to the browser extension, which opens the room's pages in tabs of
// their own. The extension only hears what it needs for that. The keys, and everything that's sent, stay with this page.
import { avatar, attempt, field, h, icon, iconButton, sheet, toast } from "./ui.js";
import * as f from "./format.js";
import { Room, siteName, typedUrl } from "./room.js";

const EXTENSION = "https://github.com/KrishBnsl/gng/tree/main/extension#readme";
const COLOURS = ["#c2410c", "#1d4ed8", "#15803d", "#a21caf", "#b45309", "#0f766e", "#be123c", "#6d28d9"]; // white text is readable on all of them

export class Rooms {
  constructor(app) {
    Object.assign(this, { app, be: app.be, current: null, conv: null, extension: null, presence: new Map(), log: [], signal: app.stopped.signal });
    addEventListener("message", (e) => {
      if (e.source !== window || e.origin !== location.origin || e.data?.gng !== "extension") return;
      Promise.resolve().then(() => this.heard(e.data)).catch((x) => { console.warn("room:", x.message); this.tell("note", { id: e.data.id, text: x.message }); toast(x.message); });
    }, { signal: this.signal });
    this.tell("hello"); // the extension, if there is one, says it's ready
  }
  tell(type, m) { postMessage({ ...m, type, gng: "page" }, location.origin); }
  /** Rooms are for the same chats as calls. A hidden chat locks when you look at another tab, which a room is all about. */
  allowed(chat) { return !chat.callButton.hidden && !(chat.conv.kind === "dm" && chat.conv.dm_status === "pending") && !this.app.hidden.has(chat.conv); }

  // --- who's in the room of a chat --------------------------------------------------------------------------------------

  watch(chat) {
    const { id } = chat;
    if (!this.allowed(chat)) return;
    if (!this.presence.has(id)) {
      const entry = { ids: [] };
      this.presence.set(id, entry);
      Object.assign(entry, this.be.roomPresence(id, (ids) => { entry.ids = ids; if (this.app.chat?.id === id) this.app.chat.renderRoom(); }));
    }
    this.tidy();
    chat.renderRoom();
  }
  tidy() { for (const [id, p] of this.presence) if (id !== this.app.chat?.id && id !== this.conv?.id) { this.presence.delete(id); p.close(); } }

  // --- in and out -----------------------------------------------------------------------------------------------------------

  async join(chat) {
    if (this.conv?.id === chat.id) return;
    this.leave();
    const room = this.current = new Room(this.be, chat.id), on = (type, fn) => room.addEventListener(type, (e) => { if (this.current === room) fn(e.detail); });
    this.conv = chat.conv;
    this.title = this.app.fullName(chat.conv);
    this.log = [];
    const early = [];
    on("change", () => this.changed());
    // Arriving somewhere with ten pages open shouldn't open ten tabs: the newest one, and the rest wait in the list.
    on("tab", (t) => { early.push(t); clearTimeout(this.opening); this.opening = setTimeout(() => { const all = early.splice(0).filter((x) => room.tabs.get(x.id) === x), newest = all.sort((a, b) => a.made - b.made).at(-1); if (newest && this.current === room && room.together) this.show(newest.id, "ask"); }, 300); });
    on("go", (t) => { if (room.together) { this.tell("go", { id: t.id, url: t.url }); this.sendMedia(t.id); this.note(t.id, `${this.first(t.by)} opened ${siteName(t.url)}`); } });
    on("media", (m) => { if (room.together) { this.sendMedia(m.id); this.note(m.id, `${this.first(m.by)} ${m.playing ? "is playing from" : "paused at"} ${f.clock(m.at * 1000)}`); } });
    on("point", (p) => this.tell("point", { ...p, name: this.first(p.user), colour: this.colour(p.sid) }));
    on("left", (p) => this.tell("left", p));
    on("gone", ({ id, by }) => { this.note(id, by === this.be.me ? "" : `${this.first(by)} stopped sharing this page`); this.tell("release", { id }); });
    on("together", (yes) => { for (const t of room.open) { if (yes) this.tell("go", { id: t.id, url: t.url }); this.sendMedia(t.id); } });
    this.changed();
    try { await room.join(); } catch (e) {
      if (this.current === room) this.leave();
      console.warn("room:", e.message);
      throw new Error("Couldn't open the room. If this keeps happening, gng's server may need an update.");
    }
    if (this.current !== room) return;
    this.presence.get(chat.id)?.enter();
    this.be.messages(chat.id, { limit: 30 }).then((all) => { if (this.current === room) { all.forEach((m) => this.onMessage(m)); } }).catch(() => {});
    this.changed();
  }
  leave() {
    const { current, conv } = this;
    if (!current) return;
    this.current = this.conv = null;
    clearTimeout(this.opening);
    current.leave();
    this.presence.get(conv.id)?.exit();
    this.tidy();
    this.changed();
  }
  stop() { this.leave(); for (const p of this.presence.values()) p.close(); this.presence.clear(); }
  first(id) { return id === this.be.me ? "You" : this.app.person(id)?.display_name.split(" ")[0] ?? "Someone"; }
  colour(sid) { return COLOURS[[...this.current.people.keys()].sort().indexOf(sid) % COLOURS.length] ?? COLOURS[0]; }

  show(id, front = true) { const tab = this.current?.tabs.get(id); if (tab) this.tell("open", { id, url: tab.url, front }); }
  share(url, title) { const id = this.current.share(url, title); return this.current.tabs.get(id); }
  note(id, text) { this.tell("note", { id, text }); }
  sendMedia(id) { const room = this.current; this.tell("media", { id, offset: room.offset, media: room.together ? room.mediaFor(id) : null }); }

  // --- what the extension says ---------------------------------------------------------------------------------------------------

  heard(m) {
    const room = this.current;
    if (m.type === "ready") { this.extension = m.version; this.lost = false; this.changed(); if (room?.open.length) this.show(room.open.at(-1).id, "ask"); return; }
    if (m.type === "lost") { this.extension = null; this.lost = true; return this.app.chat?.renderRoom(); }
    if (m.type === "panel") return this.sendState();
    if (m.type === "tick") return this.be.keepAlive();
    if (!room?.joined) return;
    if (m.type === "share") { const tab = this.share(m.url, m.title); this.tell("shared", { id: tab.id, url: tab.url, tab: m.tab }); }
    if (m.type === "say" && typeof m.text === "string" && m.text.trim()) attempt(() => this.app.outbox.deliver(this.be.draft(this.conv.id, { t: "text", text: m.text.trim().slice(0, 8000) })));
    if (m.type === "together") room.setTogether(!!m.on);
    if (m.type === "leave") this.leave();
    if (m.type === "close") room.close(m.id);
    if (m.type === "look") { room.look(m.id && room.tabs.has(m.id) ? m.id : null); this.sendState(); }
    if (m.type === "closed" && room.here === m.id) room.look(null);
    if (!room.tabs.has(m.id)) return;
    if (m.type === "loaded") { room.name(m.id, m.url, m.title); this.sendMedia(m.id); }
    if (m.type === "go") {
      room.go(m.id, m.url);
      if (room.tabs.get(m.id).url !== m.url) this.tell("strayed", { id: m.id }); // private, or I'm on my own
      this.sendMedia(m.id);
    }
    if (m.type === "media" && room.tabs.get(m.id).url === m.url) room.play(m.id, m);
    if (m.type === "point") room.point(m.id, { spot: m.spot, view: m.view, down: m.down });
  }
  /** Chat messages for the side panel, whichever chat is open here. */
  onMessage(m) {
    if (m.groupId !== this.conv?.id) return;
    this.log = [...this.log.filter((x) => (x.clientId ?? x.id) !== (m.clientId ?? m.id)), m].sort((a, b) => (a.id < 0) - (b.id < 0) || (a.id < 0 ? a.at - b.at : a.id - b.id)).slice(-40);
    this.sendState();
  }

  // --- drawing --------------------------------------------------------------------------------------------------------------------

  changed() { this.sendState(); this.app.chat?.renderRoom(); }
  sendState() {
    const room = this.current;
    if (!this.extension) return;
    if (!room) return this.tell("state", { room: null, chat: null });
    const on = (id) => [...(room.here === id ? ["You"] : []), ...room.with(id).map((sid) => this.first(room.people.get(sid).user))];
    this.tell("state", {
      room: { title: this.title, together: room.together, here: room.here ?? null, tabs: room.open.map((t) => ({ id: t.id, url: t.url, title: t.title, line: [siteName(t.url), f.listed(on(t.id))].filter(Boolean).join(" · ") })),
        people: [...room.people].map(([sid, p]) => ({ sid, name: this.first(p.user), colour: this.colour(sid), where: p.here && room.tabs.get(p.here)?.gone === false ? room.tabs.get(p.here).title : "Not on a shared page" })) },
      chat: this.log.map((m) => ({ who: this.first(m.userId), mine: m.userId === this.be.me, event: m.kind !== "text", text: m.kind === "text" ? (m.payload.t === "text" && !m.payload.poll ? m.payload.text : f.preview(m.payload)) : m.payload.text, failed: m.state === "failed" })),
    });
  }
  /** What goes above the messages of [chat]. */
  bar(chat) {
    const room = this.conv?.id === chat.id && this.current, others = (this.presence.get(chat.id)?.ids ?? []).filter((id) => id !== this.be.me);
    if (!room) {
      if (!others.length || !this.allowed(chat)) return [];
      const names = others.map((id) => this.first(id));
      return [h("div.going.room-going", icon("computer"), h("span", `${names.length > 3 ? `${names.length} people` : f.listed(names)} ${names.length > 1 ? "are" : "is"} browsing together`), h("button.primary", { type: "button", onclick: () => attempt(() => this.join(chat)) }, "Join"))];
    }
    const names = [...new Set([...room.people.values()].map((p) => this.first(p.user)))];
    const chip = (t) => h("span.room-tab", { class: t.id === room.here ? "here" : "" }, this.extension ? h("button", { type: "button", title: t.url, onclick: () => this.show(t.id) }, t.title) : h("a", { href: t.url, target: "_blank", rel: "noopener noreferrer", title: t.url }, t.title),
      room.with(t.id).slice(0, 3).map((sid) => { const p = this.app.person(room.people.get(sid).user); return avatar(p?.display_name ?? "?", p?.avatar_url, room.people.get(sid).user, "tiny"); }),
      iconButton("close", `Stop sharing ${t.title}`, () => room.close(t.id)));
    return [h("section.room", { ariaLabel: "Browsing together" },
      h("div.room-head", icon("computer"), h("span", { role: "status" }, !room.joined ? "Opening the room…" : names.length ? `Browsing with ${f.listed(names)}` : "Nobody else is here yet"),
        room.joined && !names.length && h("button.text", { type: "button", onclick: () => this.invite(chat) }, "Ask them to join"), h("button.text", { type: "button", onclick: () => this.leave() }, "Leave")),
      room.joined && h("div.room-tabs", room.open.map(chip), h("button.tonal", { type: "button", onclick: () => this.openSheet() }, icon("add"), "Open a page")),
      !room.together && h("p", "You're on your own for now. ", h("button.text", { type: "button", onclick: () => room.setTogether(true) }, "Back to the others")),
      this.lost ? h("p", "The gng extension was updated. Reload this page to use it again.")
        : !this.extension && h("p", "To stay in step on any site, everyone needs the gng extension in Chrome, Edge or Brave. Without it, links just open. ", h("a", { href: EXTENSION, target: "_blank", rel: "noopener" }, "Get the extension")))];
  }
  invite(chat) {
    return attempt(async () => {
      await this.app.outbox.deliver(this.be.draft(chat.id, { t: "text", text: "Come browse with me! Open this chat in gng on your computer and press Join." }));
    });
  }
  openSheet() {
    sheet("Open a page together", (close) => {
      const url = h("input", { type: "text", name: "page", inputMode: "url", autocomplete: "off", spellcheck: false, required: true, placeholder: "youtube.com/watch?v=…" });
      return h("form.stacked", { onsubmit: (e) => {
        e.preventDefault();
        const href = typedUrl(url.value);
        if (!href) return toast("That doesn't look like a web address");
        attempt(async () => {
          const tab = this.share(href);
          close();
          if (this.extension) this.show(tab.id); else open(tab.url, "_blank", "noopener,noreferrer");
        });
      } }, field("Address", url), h("p.muted", "It opens for everyone in the room, each with their own login. ", this.extension && "To share a page you already have open, click the gng button in your browser's toolbar there."), h("div.actions", h("button.primary", { type: "submit" }, "Open for everyone")));
    });
  }
}
