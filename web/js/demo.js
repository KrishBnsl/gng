// A pretend gng server that lives in this tab: enough of Supabase's interface for backend.js to run
// unchanged, real encryption included. Used by the demo and by the tests. Nothing leaves the browser.
import { Backend } from "./backend.js";
import { memoryKeystore } from "./keystore.js";
import * as f from "./format.js";

const DEFAULT_KEYS = {
  profiles: ["id"], user_keys: ["user_id"], group_members: ["group_id", "user_id"], conversation_keys: ["group_id", "epoch", "recipient_id"],
  reactions: ["message_id", "user_id"], poll_votes: ["message_id", "user_id"], read_states: ["group_id", "user_id"],
  plan_rsvps: ["plan_id", "user_id"], message_pins: ["message_id"], web_links: ["user_id", "id"],
  material_votes: ["material_id", "user_id"], lunch_logs: ["user_id", "day"], locations: ["user_id"], hidden_chats: ["user_id", "group_id"], sticker_keys: ["user_id"], stickers: ["user_id", "id"],
  key_backups: ["user_id"], attendance: ["user_id", "day", "starts", "subject"], attendance_subjects: ["user_id", "subject"], bored: ["user_id", "group_id"],
  group_removals: ["group_id", "user_id"], blocks: ["blocker", "blocked"],
};
const MINE = ["user_keys", "messages", "reactions", "poll_votes", "plan_rsvps", "web_links", "material_votes", "locations", "timetable_slots", "lunch_logs", "sticker_keys", "stickers", "attendance", "attendance_subjects", "hidden_chats"]; // user_id defaults to the caller

export class DemoServer {
  constructor() {
    this.tables = {};
    this.files = new Map();
    this.channels = new Set();
    this.nextId = 1;
  }
  table(name) { return (this.tables[name] ??= []); }
  notify(table, eventType, row) {
    for (const ch of this.channels) {
      for (const l of ch.listeners) {
        if (l.type === "postgres_changes" && l.filter.table === table && (l.filter.event === "*" || l.filter.event === eventType) && (!l.filter.filter || l.filter.filter === `id=eq.${row.id}`) && ch.client.canSee(table, row)) {
          setTimeout(() => l.fn({ eventType, new: structuredClone(row) }));
        }
      }
    }
  }
  write(table, row, userId, upsert) {
    const rows = this.table(table);
    if (MINE.includes(table)) row = { user_id: userId, ...row };
    if (["messages", "reactions", "poll_votes", "calls"].includes(table)) {
      const key = this.table("groups").find((g) => g.id === row.group_id)?.dm_key;
      if (key && this.table("blocks").some((b) => key.includes(b.blocker) && key.includes(b.blocked))) throw new Error("This can't be sent");
    }
    if (["plans", "exams", "zones"].includes(table)) row = { created_by: userId, ...row };
    if (table === "materials") row = { uploaded_by: userId, ...row };
    if (table === "stickers") row = { ...row, updated_at: new Date().toISOString(), deleted_at: row.deleted_at && new Date().toISOString() };
    const keys = DEFAULT_KEYS[table];
    const old = keys && rows.find((r) => keys.every((k) => r[k] === row[k]));
    if (old) {
      if (!upsert) throw { message: "duplicate key", code: "23505" };
      Object.assign(old, row);
      this.notify(table, "UPDATE", old);
      return old;
    }
    if (table === "messages" && row.client_id && rows.some((r) => r.client_id === row.client_id)) throw { message: "duplicate key", code: "23505" };
    const full = { created_at: new Date().toISOString(), ...(table === "messages" ? { id: this.nextId++, kind: "text" } : keys ? {} : { id: crypto.randomUUID() }), ...row };
    rows.push(full);
    // A gang's channels always have the gang's members.
    if (table === "group_members") for (const c of this.table("groups").filter((g) => g.parent_id === row.group_id)) this.write(table, { ...row, group_id: c.id }, userId, true);
    this.notify(table, "INSERT", full);
    return full;
  }
  client(userId) { return new DemoClient(this, userId); }
}

class Query {
  constructor(client, table) { Object.assign(this, { client, table, filters: [], action: "select" }); }
  select() { return this; }
  insert(row) { this.action = "insert"; this.row = row; return this; }
  upsert(row) { this.action = "upsert"; this.row = row; return this; }
  update(row) { this.action = "update"; this.row = row; return this; }
  delete() { this.action = "delete"; return this; }
  where(fn) { this.filters.push(fn); return this; }
  eq(k, v) { return this.where((r) => r[k] === v); }
  neq(k, v) { return this.where((r) => r[k] !== v); }
  is(k, v) { return this.where((r) => (r[k] ?? null) === v); }
  in(k, v) { return this.where((r) => v.includes(r[k])); }
  lt(k, v) { return this.where((r) => r[k] < v); }
  gte(k, v) { return this.where((r) => r[k] != null && r[k] >= v); }
  order(k, { ascending }) { this.sort = (a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0) * (ascending ? 1 : -1); return this; }
  limit(n) { this.max = n; return this; }
  single() { this.one = true; return this; }
  maybeSingle() { this.one = true; return this; }
  then(ok, fail) {
    return Promise.resolve().then(() => {
      try {
        return { data: this.run(), error: null };
      } catch (e) {
        return { data: null, error: { message: e.message, code: e.code } };
      }
    }).then(ok, fail);
  }
  run() {
    const { server, userId } = this.client;
    if (this.action === "insert" || this.action === "upsert") {
      const saved = structuredClone(server.write(this.table, structuredClone(this.row), userId, this.action === "upsert"));
      return this.one ? saved : [saved];
    }
    const all = server.table(this.table);
    let found = all.filter((r) => this.client.canSee(this.table, r) && this.filters.every((f) => f(r)));
    if (this.action === "update") for (const r of found) {
      Object.assign(r, this.row);
      server.notify(this.table, "UPDATE", r);
      if (this.table === "group_members") for (const c of server.table("groups").filter((g) => g.parent_id === r.group_id)) Object.assign(all.find((m) => m.group_id === c.id && m.user_id === r.user_id), this.row);
    }
    if (this.action === "delete") {
      const parent = (r) => this.table === "group_members" && server.table("groups").find((g) => g.id === r.group_id)?.parent_id;
      server.tables[this.table] = all.filter((r) => !found.includes(r) && !found.some((x) => x.user_id === r.user_id && x.group_id === parent(r)));
    }
    if (this.sort) found = found.sort(this.sort);
    if (this.max) found = found.slice(0, this.max);
    found = structuredClone(found);
    return this.one ? found[0] ?? null : found;
  }
}

class DemoClient {
  constructor(server, userId) {
    this.server = server;
    this.userId = userId;
    this.auth = {
      getSession: async () => ({ data: { session: this.userId ? { user: { id: this.userId } } : null } }),
      signOut: async () => { this.userId = null; return { error: null }; },
    };
    this.storage = {
      from: () => ({
        upload: async (path, blob) => { server.files.set(path, blob); return { data: { path }, error: null }; },
        download: async (path) => (server.files.has(path) ? { data: server.files.get(path), error: null } : { data: null, error: { message: "Not found" } }),
        remove: async (paths) => { paths.forEach((p) => server.files.delete(p)); return { data: [], error: null }; },
        createSignedUrl: async (path) => (server.files.has(path) ? { data: { signedUrl: URL.createObjectURL(server.files.get(path)) }, error: null } : { data: null, error: { message: "Not found" } }),
        getPublicUrl: (path) => ({ data: { publicUrl: server.files.has(path) ? URL.createObjectURL(server.files.get(path)) : "" } }),
      }),
    };
  }
  member(group, user = this.userId) { return this.server.table("group_members").some((m) => m.group_id === group && m.user_id === user); }
  /** Row-level security, roughly. */
  canSee(table, row) {
    if (["web_links", "key_backups"].includes(table)) return row.user_id === this.userId;
    if (table === "groups") return this.member(row.id);
    if (table === "group_removals") return row.user_id === this.userId || isAdmin(this.server, row.group_id, this.userId);
    if (["locations", "stickers", "sticker_keys", "attendance", "attendance_subjects", "hidden_chats"].includes(table)) return row.user_id === this.userId;
    return row.group_id == null || this.member(row.group_id);
  }
  from(table) { return new Query(this, table); }
  async rpc(name, args = {}) {
    try {
      if (!RPC[name]) throw new Error(`The demo can't do that (${name})`);
      return { data: structuredClone(RPC[name](this.server, this.userId, args, this) ?? null), error: null };
    } catch (e) {
      return { data: null, error: { message: e.message } };
    }
  }
  channel(name) {
    const others = () => [...this.server.channels].filter((c) => c.name === name);
    const sync = () => others().forEach((c) => c.listeners.filter((l) => l.type === "presence").forEach((l) => setTimeout(l.fn)));
    const ch = {
      client: this, name, listeners: [], sync,
      presenceState: () => Object.fromEntries(others().filter((c) => c.state).map((c) => [c.client.userId, [c.state]])),
      track: async (state) => { ch.state = structuredClone(state); sync(); },
      untrack: async () => { delete ch.state; sync(); },
      on(type, filter, fn) { this.listeners.push({ type, filter, fn }); return this; },
      subscribe: (fn) => { this.server.channels.add(ch); setTimeout(() => fn?.("SUBSCRIBED")); return ch; },
      send: ({ event, payload }) => {
        for (const other of this.server.channels) {
          if (other !== ch && other.name === name) other.listeners.filter((l) => l.type === "broadcast" && l.filter.event === event).forEach((l) => l.fn({ payload }));
        }
      },
    };
    return ch;
  }
  async removeChannel(ch) { this.server.channels.delete(ch); ch.sync(); }
}

const now = () => new Date().toISOString();
/** Gangs and DMs, or the gangs' channels. */
function chatList(s, me, channels) {
    return s.table("group_members").filter((m) => m.user_id === me && (s.table("groups").find((x) => x.id === m.group_id).kind === "channel") === channels).map((m) => {
      const g = s.table("groups").find((x) => x.id === m.group_id);
      const messages = s.table("messages").filter((x) => x.group_id === g.id);
      const read = s.table("read_states").find((r) => r.group_id === g.id && r.user_id === me)?.read_id ?? 0;
      const unread = messages.filter((x) => x.id > read && x.user_id !== me);
      const last = messages.at(-1);
      return {
        ...g, other_user_id: s.table("group_members").find((o) => o.group_id === g.id && o.user_id !== me)?.user_id ?? null, muted_until: m.muted_until ?? null,
        last_message_id: last?.id ?? null, last_message_at: last?.created_at ?? g.created_at, last_message_kind: last?.kind ?? null,
        last_message_user_id: last?.user_id ?? null, last_message_body: last?.body ?? null,
        unread_count: unread.length, unread_mentions: unread.filter((x) => x.mentions?.includes(me)).length,
      };
    }).sort((a, b) => (a.last_message_at < b.last_message_at ? 1 : -1));
  }
function addChannel(s, me, parent_id, name, adminsOnly, announcements) {
  const c = s.write("groups", { name, emoji: announcements ? "campaign" : "forum", kind: "channel", parent_id, announcements, invite_code: crypto.randomUUID(), created_by: me, dm_status: "accepted", message_permission: adminsOnly ? "admins" : "everyone" }, me);
  for (const m of s.table("group_members").filter((x) => x.group_id === parent_id)) s.write("group_members", { ...m, group_id: c.id }, me, true);
  return c;
}
const named = (s, id) => s.table("profiles").find((p) => p.id === id).display_name;
const removal = (s, group, user) => s.table("group_removals").find((r) => r.group_id === group && r.user_id === user);
const isAdmin = (s, group, user) => s.table("group_members").some((m) => m.group_id === group && m.user_id === user && m.role === "admin");
const RPC = {
  server_time: () => Date.now(),
  publish_epoch(s, me, { gid, p_epoch, p_wraps }) {
    const latest = Math.max(0, ...s.table("conversation_keys").filter((k) => k.group_id === gid).map((k) => k.epoch));
    if (p_epoch !== latest + 1) return false;
    p_wraps.forEach((w) => s.write("conversation_keys", { group_id: gid, epoch: p_epoch, ...w }, me));
    return true;
  },
  key_shares_needed(s, me) {
    const keys = s.table("conversation_keys");
    const out = [];
    for (const mine of keys.filter((k) => k.recipient_id === me)) {
      for (const m of s.table("group_members").filter((x) => x.group_id === mine.group_id && x.user_id !== me)) {
        const uk = s.table("user_keys").find((k) => k.user_id === m.user_id);
        if (uk && !keys.some((k) => k.group_id === mine.group_id && k.epoch === mine.epoch && k.recipient_id === m.user_id && k.recipient_key_id === uk.key_id)) {
          out.push({ group_id: mine.group_id, epoch: mine.epoch, recipient_id: m.user_id, recipient_key_id: uk.key_id, public_key: uk.public_key });
        }
      }
    }
    return out;
  },
  share_epoch_keys(s, me, { gid, p_wraps }) { p_wraps.forEach((w) => s.write("conversation_keys", { group_id: gid, ...w }, me, true)); return p_wraps.length; },
  my_conversations: (s, me) => chatList(s, me, false),
  my_channels(s, me) {
    const made = (c) => s.table("groups").findIndex((g) => g.id === c.id);
    return chatList(s, me, true).sort((a, b) => b.announcements - a.announcements || made(a) - made(b));
  },
  create_channel(s, me, { p_gang, p_name, p_admins_only }) {
    const name = p_name.trim().replace(/^#+\s*/, "");
    if (!name) throw new Error("Channel names have 1 to 30 characters");
    if (s.table("groups").some((g) => g.parent_id === p_gang && g.name.toLowerCase() === name.toLowerCase())) throw new Error("There's already a channel called that");
    const c = addChannel(s, me, p_gang, name, p_admins_only, false);
    s.write("messages", { group_id: c.id, user_id: me, kind: "system", body: `${s.table("profiles").find((p) => p.id === me).display_name} made this channel` }, me);
    return c;
  },
  update_group_info(s, me, { p_group, p_name, p_icon, p_photo_url, p_clear_photo }) {
    const g = s.table("groups").find((x) => x.id === p_group), home = s.table("groups").find((x) => x.id === g.parent_id) ?? g;
    if (!isAdmin(s, p_group, me) && home.edit_permission === "admins") throw new Error("you are not allowed to edit this gang");
    Object.assign(g, { name: p_name ?? g.name, emoji: p_icon ?? g.emoji, photo_url: p_clear_photo ? null : p_photo_url ?? g.photo_url ?? null });
    s.notify("groups", "UPDATE", g);
    return g;
  },
  update_group_permissions(s, me, { p_group, p_edit, p_message }) {
    if (!isAdmin(s, p_group, me)) throw new Error("only admins can change permissions");
    const g = s.table("groups").find((x) => x.id === p_group);
    Object.assign(g, { edit_permission: p_edit ?? g.edit_permission, message_permission: p_message ?? g.message_permission });
    s.notify("groups", "UPDATE", g);
    return g;
  },
  set_member_role(s, me, { p_group, p_user, p_role }) {
    if (!isAdmin(s, p_group, me)) throw new Error("only admins can change roles");
    if (p_role === "member" && !s.table("group_members").some((m) => m.group_id === p_group && m.user_id !== p_user && m.role === "admin")) throw new Error("a gang needs at least one admin");
    const all = [p_group, ...s.table("groups").filter((g) => g.parent_id === p_group).map((g) => g.id)];
    for (const m of s.table("group_members")) if (m.user_id === p_user && all.includes(m.group_id)) m.role = p_role;
  },
  take_web_login(s, me, { p_id }) {
    const row = s.table("web_logins").find((r) => r.id === p_id);
    s.tables.web_logins = s.table("web_logins").filter((r) => r !== row);
    return row?.sealed;
  },
  username_available: (s, me, { p_username }) => /^[a-z0-9._]{3,20}$/.test(p_username.toLowerCase()) && !s.table("profiles").some((p) => p.username === p_username.toLowerCase() && p.id !== me),
  delete_channel(s, me, { p_channel }) {
    const c = s.table("groups").find((g) => g.id === p_channel && g.kind === "channel" && !g.announcements);
    if (!s.table("group_members").some((m) => m.group_id === c.parent_id && m.user_id === me && m.role === "admin")) throw new Error("Only admins can delete channels");
    for (const t of ["groups", "group_members", "messages"]) s.tables[t] = s.table(t).filter((r) => r.id !== c.id && r.group_id !== c.id);
    s.write("messages", { group_id: c.parent_id, user_id: me, kind: "system", body: `${s.table("profiles").find((p) => p.id === me).display_name} deleted the channel #${c.name}` }, me);
  },
  group_member_profiles: (s, me, { gid }) => s.table("group_members").filter((m) => m.group_id === gid)
    .map((m) => ({ user_id: m.user_id, role: m.role, profiles: s.table("profiles").find((p) => p.id === m.user_id) })),
  mark_seen(s, me, { gid, p_delivered, p_read }) {
    const old = s.table("read_states").find((r) => r.group_id === gid && r.user_id === me);
    s.write("read_states", {
      group_id: gid, user_id: me, delivered_id: Math.max(old?.delivered_id ?? 0, p_delivered, p_read ?? 0), read_id: Math.max(old?.read_id ?? 0, p_read ?? 0), read_at: now(),
    }, me, true);
  },
  message_receipts: (s, me, { gid, mid }) => s.table("group_members").filter((m) => m.group_id === gid && m.user_id !== me).map((m) => {
    const r = s.table("read_states").find((x) => x.group_id === gid && x.user_id === m.user_id);
    return { user_id: m.user_id, delivered_at: r?.delivered_id >= mid ? r.read_at : null, read_at: r?.read_id >= mid ? r.read_at : null };
  }),
  edit_message(s, me, a) {
    const m = s.table("messages").find((x) => x.id === a.p_id && x.user_id === me);
    Object.assign(m, { epoch: a.p_epoch, ciphertext: a.p_ciphertext, mentions: a.p_mentions, edited_at: now() });
    s.notify("messages", "UPDATE", m);
  },
  delete_message_for_everyone(s, me, { p_id }) {
    const m = s.table("messages").find((x) => x.id === p_id && x.user_id === me);
    Object.assign(m, { ciphertext: null, epoch: null, deleted_at: now() });
    s.notify("messages", "UPDATE", m);
    RPC.unpin_message(s, me, { p_id });
  },
  pin_message(s, me, { p_id }) {
    const m = s.table("messages").find((x) => x.id === p_id);
    if (s.table("message_pins").filter((p) => p.group_id === m.group_id && !p.unpinned_at && p.message_id !== p_id).length >= 3) throw new Error("You can pin up to 3 messages. Unpin one first.");
    s.write("message_pins", { message_id: p_id, group_id: m.group_id, pinned_by: me, pinned_at: now(), unpinned_at: null }, me, true);
  },
  unpin_message(s, me, { p_id }) {
    const p = s.table("message_pins").find((x) => x.message_id === p_id);
    if (p) { p.unpinned_at = now(); s.notify("message_pins", "UPDATE", p); }
  },
  create_group(s, me, { p_name, p_emoji }) {
    const g = s.write("groups", { name: p_name, emoji: p_emoji, kind: "gang", invite_code: Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, "X"), created_by: me, dm_status: "accepted", edit_permission: "members", message_permission: "everyone" }, me);
    addChannel(s, me, g.id, "Announcements", true, true);
    s.write("group_members", { group_id: g.id, user_id: me, role: "admin" }, me);
    s.write("messages", { group_id: g.id, user_id: null, kind: "system", body: `${p_name} is live. Share the code ${g.invite_code} to bring in the gang.` }, me);
    return g;
  },
  gang_preview: (s, me, { p_code }) => s.table("groups").filter((g) => g.kind === "gang" && g.invite_code === p_code).map((g) => {
    const members = s.table("group_members").filter((m) => m.group_id === g.id);
    return { ...g, member_count: members.length, already_member: members.some((m) => m.user_id === me) };
  }),
  join_group(s, me, { p_code }) {
    const g = s.table("groups").find((x) => x.invite_code === p_code);
    if (!g) throw new Error("no group with that code");
    if (removal(s, g.id, me)) throw new Error("You were removed from this gang. An admin has to let you back in.");
    s.write("group_members", { group_id: g.id, user_id: me, role: "member" }, me, true);
    s.write("messages", { group_id: g.id, user_id: null, kind: "system", body: `${s.table("profiles").find((p) => p.id === me).display_name} joined the gang` }, me);
    return g;
  },
  remove_member(s, me, { p_group, p_user }) {
    if (!isAdmin(s, p_group, me)) throw new Error("Only admins can remove people");
    const all = [p_group, ...s.table("groups").filter((g) => g.parent_id === p_group).map((g) => g.id)];
    s.tables.group_members = s.table("group_members").filter((m) => m.user_id !== p_user || !all.includes(m.group_id));
    s.write("group_removals", { group_id: p_group, user_id: p_user, removed_at: now(), asked_at: null }, me, true);
    s.write("messages", { group_id: p_group, user_id: me, kind: "system", body: `${named(s, me)} removed ${named(s, p_user)}` }, me);
  },
  ask_to_rejoin(s, me, { p_code }) {
    const r = removal(s, s.table("groups").find((x) => x.invite_code === p_code)?.id, me);
    if (!r) throw new Error("You can just join this gang");
    if (!f.rejoin(r).canAsk) throw new Error("You can't ask yet. Try again later.");
    s.write("group_removals", { ...r, asked_at: now() }, me, true);
    s.write("messages", { group_id: r.group_id, user_id: null, kind: "system", body: `${named(s, me)} wants to come back. Admins can answer in the gang's settings.` }, me);
  },
  rejoin_requests: (s, me, { p_group }) => (isAdmin(s, p_group, me) ? s.table("group_removals").filter((r) => r.group_id === p_group && r.asked_at) : [])
    .map((r) => { const p = s.table("profiles").find((x) => x.id === r.user_id); return { user_id: p.id, display_name: p.display_name, username: p.username, avatar_url: p.avatar_url, asked_at: r.asked_at }; }),
  answer_rejoin(s, me, { p_group, p_user, p_accept }) {
    if (!isAdmin(s, p_group, me)) throw new Error("Only admins can do that");
    if (!p_accept) return void s.write("group_removals", { group_id: p_group, user_id: p_user, removed_at: now(), asked_at: null }, me, true);
    s.tables.group_removals = s.table("group_removals").filter((r) => r.group_id !== p_group || r.user_id !== p_user);
    s.write("group_members", { group_id: p_group, user_id: p_user, role: "member" }, me, true);
    s.write("messages", { group_id: p_group, user_id: me, kind: "system", body: `${named(s, me)} let ${named(s, p_user)} back in` }, me);
  },
  my_blocks: (s, me) => s.table("blocks").filter((b) => b.blocker === me).map((b) => { const p = s.table("profiles").find((x) => x.id === b.blocked); return { id: p.id, display_name: p.display_name, username: p.username, avatar_url: p.avatar_url }; }),
  set_blocked(s, me, { p_user, p_blocked }) {
    s.tables.blocks = s.table("blocks").filter((b) => b.blocker !== me || b.blocked !== p_user);
    if (!p_blocked) return;
    const g = s.table("groups").find((x) => x.dm_key?.includes(me) && x.dm_key.includes(p_user));
    if (g?.dm_status === "pending" && g.requested_by === p_user) RPC.respond_dm_request(s, me, { gid: g.id, p_accept: false });
    s.write("blocks", { blocker: me, blocked: p_user }, me);
  },
  request_direct_chat(s, me, { p_other }) {
    const dm_key = [me, p_other].sort().join(":");
    let g = s.table("groups").find((x) => x.dm_key === dm_key);
    if (!g) {
      g = s.write("groups", { name: "Direct message", emoji: "chat_bubble", kind: "dm", dm_key, dm_status: "accepted", created_by: me }, me);
      [me, p_other].forEach((u) => s.write("group_members", { group_id: g.id, user_id: u, role: "member" }, me));
    }
    return g;
  },
  respond_dm_request(s, me, { gid, p_accept }) {
    if (p_accept) s.table("groups").find((g) => g.id === gid).dm_status = "accepted";
    else for (const t of ["groups", "group_members", "messages"]) s.tables[t] = s.table(t).filter((r) => r.id !== gid && r.group_id !== gid);
  },
  group_presence: (s, me, { gid }) => s.table("locations").filter((l) => l.mode !== "off" && s.table("group_members").some((m) => m.group_id === gid && m.user_id === l.user_id)).map((l) => {
    const z = s.table("zones").find((x) => x.id === l.zone_id), live = l.mode === "live" && l.live_until > now();
    return { user_id: l.user_id, mode: live ? "live" : "zone", zone_name: z?.name ?? null, zone_emoji: z?.emoji ?? null, zone_lat: z?.lat ?? null, zone_lng: z?.lng ?? null,
      lat: live ? l.lat : null, lng: live ? l.lng : null, live_until: live ? l.live_until : null, updated_at: l.updated_at };
  }),
  replace_sticker_key(s, me, { p_old_key_id, p_key_id, p_wrapped_key }) {
    const k = s.table("sticker_keys").find((x) => x.user_id === me && x.key_id === p_old_key_id);
    if (!k || p_old_key_id === p_key_id) return false;
    Object.assign(k, { key_id: p_key_id, wrapped_key: p_wrapped_key });
    s.tables.stickers = s.table("stickers").filter((x) => x.user_id !== me);
    return true;
  },
  add_expense(s, me, { p_group, p_title, p_amount, p_paid_by, p_shares, p_kind }) {
    if (Object.values(p_shares).reduce((a, b) => a + b, 0) !== p_amount) throw new Error("The shares don't add up");
    const name = (id) => s.table("profiles").find((p) => p.id === id).display_name, rupees = "₹" + p_amount / 100;
    const e = s.write("expenses", { group_id: p_group, created_by: me, paid_by: p_paid_by, kind: p_kind, title: p_title, amount: p_amount, expense_shares: Object.entries(p_shares).map(([user_id, amount]) => ({ user_id, amount })) }, me);
    s.write("messages", { group_id: p_group, user_id: me, kind: "system", body: p_kind === "payment" ? `${name(p_paid_by)} paid ${name(Object.keys(p_shares)[0])} back ${rupees}` : `${name(p_paid_by)} paid ${rupees} for ${p_title}` }, me);
    return e.id;
  },
  past_expense_people(s, me, { p_group }) {
    const ids = new Set(s.table("expenses").filter((e) => e.group_id === p_group).flatMap((e) => [e.paid_by, ...e.expense_shares.map((x) => x.user_id)])), here = s.table("group_members").filter((m) => m.group_id === p_group).map((m) => m.user_id);
    return s.table("profiles").filter((p) => ids.has(p.id) && !here.includes(p.id)).map(({ id, display_name, username, avatar_url }) => ({ id, display_name, username, avatar_url }));
  },
  im_bored(s, me, { gid }) {
    if (s.table("bored").some((b) => b.user_id === me && b.group_id === gid && Date.parse(b.created_at) > Date.now() - 1800_000)) throw new Error("You just asked. Give them half an hour.");
    const free_until = new Date(Date.now() + 7200_000).toISOString();
    s.write("bored", { user_id: me, group_id: gid, created_at: now(), free_until }, me, true);
    return { free_until, asked: s.table("group_members").filter((m) => m.group_id === gid && m.user_id !== me).length };
  },
  start_call(s, me, { gid, p_video }) {
    const going = s.table("calls").find((c) => c.group_id === gid && !c.ended_at);
    if (going) return going;
    const c = s.write("calls", { group_id: gid, started_by: me, video: p_video, started_at: now(), ended_at: null, answered_at: null }, me);
    s.write("messages", { group_id: gid, user_id: me, kind: "call", ref_id: c.id, body: `${s.table("profiles").find((p) => p.id === me).display_name} started a ${p_video ? "video" : "voice"} call` }, me);
    return c;
  },
  mark_call_answered(s, me, { p_call }) { const c = s.table("calls").find((x) => x.id === p_call && !x.ended_at); if (c) c.answered_at ??= now(); },
  end_call(s, me, { p_call }) {
    const c = s.table("calls").find((x) => x.id === p_call && !x.ended_at);
    if (!c) return;
    c.ended_at = now();
    s.notify("calls", "UPDATE", c);
    const m = s.table("messages").find((x) => x.kind === "call" && x.ref_id === c.id), kind = c.video ? "video" : "voice";
    m.body = c.answered_at ? `${kind[0].toUpperCase() + kind.slice(1)} call · ${Math.max(1, Math.ceil((Date.now() - Date.parse(c.answered_at)) / 60_000))} min` : `Missed ${kind} call`;
    m.edited_at = now();
    s.notify("messages", "UPDATE", m);
  },
  search_people: (s, me, { q }) => s.table("profiles").filter((p) => p.id !== me && (p.display_name + " @" + p.username).toLowerCase().includes(q.toLowerCase())),
};

/** A populated server with a few invented friends, some of whom answer. Returns my backend. */
export async function startDemo() {
  const server = new DemoServer();
  const born = (days, year) => `${year}-${f.campusDate(new Date(Date.now() + days * 86400_000)).slice(5).replace("02-29", "02-28")}`;
  const join = async (display_name, username, status_text, more) => {
    const id = crypto.randomUUID();
    server.write("profiles", { id, display_name, username, status_text, avatar_url: null, college: "DTU", ...more }, id);
    const b = new Backend(server.client(id), memoryKeystore());
    await b.session();
    await b.unlock();
    return b;
  };
  const [me, aarav, diya, chirag, esha] = await Promise.all([
    join("You", "you"), join("Aarav Mehta", "aarav", "in the library, do not disturb"), join("Diya Sharma", "diya", "birthday week", { birthday: born(0, 2005), branch: "Design", year: 3 }),
    join("Chirag Gupta", "chirag"), join("Esha Verma", "esha", "surviving on chai", { birthday: born(23, 2006), branch: "ECE", year: 2 }),
  ]);
  const gang = await aarav.createGang("Hostel H4 Maggi Club", "restaurant");
  for (const b of [me, diya, chirag, esha]) await b.joinGang(gang.invite_code);
  const lab = await chirag.createGang("OS Lab G2", "computer");
  for (const b of [me, esha]) await b.joinGang(lab.invite_code);
  const dm = await diya.openDm(me.me);

  let clock = Date.now() - 26 * 3600_000;
  const say = async (b, group, payload, minutes = 1) => {
    const m = await b.send(b.draft(group, typeof payload === "string" ? { t: "text", text: payload } : payload));
    clock = Math.min(clock + minutes * 60_000, Date.now() - 20_000);
    server.table("messages").find((r) => r.id === m.id).created_at = new Date(clock).toISOString();
    return m;
  };
  server.table("messages").forEach((m) => { m.created_at = new Date(clock).toISOString(); });
  await say(chirag, lab.id, "viva is on Monday, he's asking deadlock and paging", 5);
  await say(esha, lab.id, "sharing my notes tonight", 6);
  await say(me, lab.id, "legend");
  const free = await say(aarav, gang.id, "anyone free after OS lab?", 1100);
  await say(chirag, gang.id, "I'm starving");
  await say(me, gang.id, { t: "text", text: "yes please, finishing the lab", reply_to: free.id, reply_user: aarav.me, reply_text: "anyone free after OS lab?" });
  const birthday = await say(diya, gang.id, "also it's my birthday so someone is paying", 12);
  await say(me, gang.id, "happy birthday!! chai on me", 3);
  await say(esha, gang.id, "wait it's today?? HBD", 2);
  const samples = Array.from({ length: 60 }, (_, i) => Math.abs(Math.sin(i * 1.7) * Math.cos(i / 5)));
  const note = await diya.upload(gang.id, toneWav(4), "audio/wav", { name: "Voice message.wav" });
  await say(diya, gang.id, { t: "file", media: note, voice: { ms: 4000, wave: f.encodeWave(samples) } }, 4);
  const poll = { question: "Where's the birthday dinner?", options: ["Domino's", "Mic Mac", "Haldiram's"], multiple: false };
  const asked = await say(esha, gang.id, { t: "text", text: f.pollText(poll), poll }, 5);
  await Promise.all([
    aarav.vote(gang.id, asked.id, [1]), diya.vote(gang.id, asked.id, [2]), chirag.vote(gang.id, asked.id, [1]),
    aarav.react(gang.id, birthday.id, "😂"), esha.react(gang.id, birthday.id, "😂"), me.react(gang.id, birthday.id, "🔥"),
    esha.setPinned(asked.id, true),
  ]);
  await say(diya, dm.id, "you coming tonight?", 3);
  await say(diya, dm.id, "bring the charger pls", 1);
  await Promise.all([aarav, diya, chirag, esha].map((b) => b.markSeen(gang.id, asked.id, asked.id)));
  await me.markSeen(lab.id, 1e6, 1e6).then(() => { server.table("read_states").find((r) => r.group_id === lab.id && r.user_id === me.me).read_id = 11; });
  const at = new Date(); at.setHours(at.getHours() + 3, 0, 0, 0);
  await aarav.addPlan({ group_id: gang.id, kind: "lunch", title: "Birthday dinner", place: "Mic Mac", starts_at: at.toISOString() });
  const [plan] = await aarav.plans(gang.id);
  await Promise.all([aarav.rsvp(plan, "in"), diya.rsvp(plan, "in"), chirag.rsvp(plan, "maybe")]);
  await aarav.addExam({ group_id: gang.id, subject: "Operating Systems", kind: "midterm", exam_date: f.campusDate(new Date(Date.now() + 6 * 86400_000)) });

  const lunch = await aarav.createChannel(gang.id, "lunch", false);
  await aarav.createChannel(gang.id, "trips", false);
  const news = server.table("groups").find((g) => g.parent_id === gang.id && g.announcements);
  await say(aarav, news.id, "Mess is closed on Sunday. Plan accordingly 🙏", 1);
  await say(esha, lunch.id, "Mic Mac has the good rajma today", 1);
  await say(chirag, lunch.id, "saving seats", 1);
  await chirag.logLunch({ dish: "Rajma chawal", place: "Mic Mac", icon: "set_meal" });
  await esha.logLunch({ dish: "Maggi, again", place: null, icon: "ramen_dining" });
  await demoCampus(server, { me, aarav, diya, chirag, esha }, gang);

  // Friends answer what you write, and pick up when you call.
  me.addEventListener("call", async ({ detail: row }) => {
    if (row.ended_at || row.started_by !== me.me) return;
    const { Calls } = await import("./calls.js");
    const quiet = { mic: async () => new AudioContext().createMediaStreamDestination().stream, camera: async () => { throw new Error("no camera"); } };
    (row.group_id === dm.id ? [diya] : row.group_id === lab.id ? [chirag] : [aarav, esha]).forEach((b, i) => setTimeout(() => {
      if (!server.table("calls").find((c) => c.id === row.id).ended_at) new Calls(b, quiet).join(row, "", false);
    }, 2200 + i * 1600));
  });
  const lines = ["haha true", "okay but who's paying", "on my way", "say less", "10 min", "sure!"];
  let n = 0;
  me.addEventListener("message", async ({ detail: row }) => {
    if (row.user_id !== me.me) return;
    if (row.group_id === news.id) return;
    const friend = row.group_id === dm.id ? diya : row.group_id === lab.id ? chirag : [aarav, esha, diya][n % 3];
    const read = (b) => b.markSeen(row.group_id, row.id, row.id);
    const members = await friend.members(row.group_id).catch(() => []);
    if (!members.some((m) => m.user_id === friend.me)) return;
    setTimeout(() => read(friend), 700);
    const typing = friend.typing(row.group_id, () => {});
    setTimeout(() => typing.ping(), 1200);
    setTimeout(async () => {
      await friend.send(friend.draft(row.group_id, { t: "text", text: lines[n++ % lines.length] }));
      typing.close();
    }, 3000);
  });
  return me;
}

/** Classes, notes and people around campus. */
async function demoCampus(server, { me, aarav, diya, chirag, esha }, gang) {
  const spot = (name, emoji, lat, lng, radius_m) => server.write("zones", { group_id: gang.id, name, emoji, lat, lng, radius_m }, aarav.me);
  server.write("zones", { group_id: null, name: "DTU campus", emoji: "school", lat: 28.7499, lng: 77.117, radius_m: 700 }, null);
  const library = spot("Library", "local_library", 28.7506, 77.1163, 60), micMac = spot("Mic Mac", "restaurant", 28.7489, 77.1182, 40);
  spot("Hostel H4", "home", 28.7478, 77.1152, 60);
  await aarav.shareLocation("zone", { zone: library.id });
  await esha.shareLocation("zone", { zone: library.id });
  await chirag.shareLocation("live", { zone: micMac.id, lat: 28.74902, lng: 77.11805, until: new Date(Date.now() + 40 * 60_000).toISOString() });
  const week = { [me.me]: [["Operating Systems", "09:00", "10:00", "SPS-12"], ["Computer Networks", "11:00", "12:00", "SPS-9"]], [aarav.me]: [["DBMS", "10:00", "11:00", "AB4-203"], ["Maths", "14:00", "15:00", null]],
    [diya.me]: [["Design", "09:00", "11:00", "Studio 2"]], [chirag.me]: [["OS Lab", "15:00", "17:00", "Lab 3"]], [esha.me]: [["Physics", "12:00", "13:00", "SPS-4"]] };
  for (const [user_id, slots] of Object.entries(week)) for (const day of [1, 2, 3, 4, 5]) for (const [subject, starts, ends, room] of slots.filter((_, i) => (day + i) % 3)) server.write("timetable_slots", { user_id, day, subject, starts: starts + ":00", ends: ends + ":00", room }, user_id);
  const [exam] = await esha.exams(gang.id);
  await esha.addNote({ group: gang.id, exam: exam.id, subject: "Operating Systems", title: "Unit 3 handwritten notes", file: new File(["Deadlock needs four things at once: mutual exclusion, hold and wait, no preemption, and a circular wait."], "os-unit-3.txt", { type: "text/plain" }) });
  await chirag.addNote({ group: gang.id, subject: "Operating Systems", title: "Paging, explained with animations", link: "https://en.wikipedia.org/wiki/Memory_paging" });
  const [, first] = await aarav.notes(gang.id);
  await Promise.all([aarav, diya].map((b) => b.voteNote(first, true)));
}

/** A short, quiet hum as a WAV file, standing in for a voice note. */
function toneWav(seconds) {
  const rate = 8000, n = rate * seconds;
  const v = new DataView(new ArrayBuffer(44 + n * 2));
  const str = (at, s) => [...s].forEach((ch, i) => v.setUint8(at + i, ch.charCodeAt(0)));
  str(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); str(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, "data"); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.sin(i / rate * 2 * Math.PI * (220 + 40 * Math.sin(i / 2500))) * 2500 * Math.abs(Math.sin(i / 1700)), true);
  return new Uint8Array(v.buffer);
}
