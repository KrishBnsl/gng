// A pretend gng server that lives in this tab: enough of Supabase's interface for backend.js to run
// unchanged, real encryption included. Used by the demo and by the tests. Nothing leaves the browser.
import { Backend } from "./backend.js";
import { memoryKeystore } from "./keystore.js";
import { encodeWave, pollText } from "./format.js";

const DEFAULT_KEYS = {
  profiles: ["id"], user_keys: ["user_id"], group_members: ["group_id", "user_id"], conversation_keys: ["group_id", "epoch", "recipient_id"],
  reactions: ["message_id", "user_id"], poll_votes: ["message_id", "user_id"], read_states: ["group_id", "user_id"],
  plan_rsvps: ["plan_id", "user_id"], message_pins: ["message_id"], web_links: ["user_id", "id"],
};
const MINE = ["user_keys", "messages", "reactions", "poll_votes", "plan_rsvps", "web_links"]; // user_id defaults to the caller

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
        if (l.type === "postgres_changes" && l.filter.table === table && (l.filter.event === "*" || l.filter.event === eventType) && ch.client.canSee(table, row)) {
          setTimeout(() => l.fn({ eventType, new: structuredClone(row) }));
        }
      }
    }
  }
  write(table, row, userId, upsert) {
    const rows = this.table(table);
    if (MINE.includes(table)) row = { user_id: userId, ...row };
    if (["plans", "exams"].includes(table)) row = { created_by: userId, ...row };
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
  gte(k, v) { return this.where((r) => r[k] >= v); }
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
    if (this.action === "update") for (const r of found) { Object.assign(r, this.row); server.notify(this.table, "UPDATE", r); }
    if (this.action === "delete") server.tables[this.table] = all.filter((r) => !found.includes(r));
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
        getPublicUrl: (path) => ({ data: { publicUrl: server.files.has(path) ? URL.createObjectURL(server.files.get(path)) : "" } }),
      }),
    };
  }
  member(group, user = this.userId) { return this.server.table("group_members").some((m) => m.group_id === group && m.user_id === user); }
  /** Row-level security, roughly. */
  canSee(table, row) {
    if (table === "web_links") return row.user_id === this.userId;
    if (table === "groups") return this.member(row.id);
    return row.group_id === undefined || this.member(row.group_id);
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
    const ch = {
      client: this, name, listeners: [],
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
  async removeChannel(ch) { this.server.channels.delete(ch); }
}

const now = () => new Date().toISOString();
const RPC = {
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
  my_conversations(s, me) {
    return s.table("group_members").filter((m) => m.user_id === me).map((m) => {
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
    const g = s.write("groups", { name: p_name, emoji: p_emoji, kind: "gang", invite_code: Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, "X"), created_by: me, dm_status: "accepted", message_permission: "everyone" }, me);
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
    s.write("group_members", { group_id: g.id, user_id: me, role: "member" }, me, true);
    s.write("messages", { group_id: g.id, user_id: null, kind: "system", body: `${s.table("profiles").find((p) => p.id === me).display_name} joined the gang` }, me);
    return g;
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
  search_people: (s, me, { q }) => s.table("profiles").filter((p) => p.id !== me && (p.display_name + " @" + p.username).toLowerCase().includes(q.toLowerCase())),
};

/** A populated server with a few invented friends, some of whom answer. Returns my backend. */
export async function startDemo() {
  const server = new DemoServer();
  const join = async (display_name, username, status_text) => {
    const id = crypto.randomUUID();
    server.write("profiles", { id, display_name, username, status_text, avatar_url: null, college: "DTU" }, id);
    const b = new Backend(server.client(id), memoryKeystore());
    await b.session();
    await b.unlock();
    return b;
  };
  const [me, aarav, diya, chirag, esha] = await Promise.all([
    join("You", "you"), join("Aarav Mehta", "aarav", "in the library, do not disturb"), join("Diya Sharma", "diya", "birthday week"),
    join("Chirag Gupta", "chirag"), join("Esha Verma", "esha", "surviving on chai"),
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
  await say(diya, gang.id, { t: "file", media: note, voice: { ms: 4000, wave: encodeWave(samples) } }, 4);
  const poll = { question: "Where's the birthday dinner?", options: ["Domino's", "Mic Mac", "Haldiram's"], multiple: false };
  const asked = await say(esha, gang.id, { t: "text", text: pollText(poll), poll }, 5);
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
  await aarav.addExam({ group_id: gang.id, subject: "Operating Systems", kind: "midterm", exam_date: new Date(Date.now() + 6 * 86400_000).toLocaleDateString("en-CA") });

  // Friends answer what you write.
  const lines = ["haha true", "okay but who's paying", "on my way", "say less", "10 min", "sure!"];
  let n = 0;
  me.addEventListener("message", async ({ detail: row }) => {
    if (row.user_id !== me.me) return;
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
