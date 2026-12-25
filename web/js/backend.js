// Everything that talks to Supabase. Mirrors the Android app's ChatRepository and E2ee classes: the
// same tables, the same encryption contexts, the same key-epoch rules, so both can be in one chat.
import * as c from "./crypto.js";
import { decodeVote, encodeVote } from "./format.js";

const PAGE = 60;
const RECHECK_MS = 20_000;

/** This browser's key is no longer the account's key (a new phone took over): it has to be linked again. */
export class NeedsLink extends Error {
  constructor() { super("Link this browser again to keep chatting"); }
}

/** The data of a Supabase reply, or its error thrown. */
async function must(request) {
  const { data, error } = await request;
  if (error) throw new Error(error.message || "Something went wrong");
  return data;
}

const msgAad = (g, epoch, user, client) => `gng-msg-v1|${g}|${epoch}|${user ?? ""}|${client ?? ""}`;
const reactAad = (g, id, user) => `gng-react-v1|${g}|${id}|${user}`;
const voteAad = (g, id, user) => `gng-vote-v1|${g}|${id}|${user}`;
const mediaAad = (path) => `gng-media-v1|${path}`;
const wrapAad = (g, epoch, user) => `gng-epoch-v1|${g}|${epoch}|${user}`;
const linkAad = (user, id) => `gng-link-v1|${user}|${id}`;

export class Backend extends EventTarget {
  constructor(client, keystore) {
    super();
    this.db = client;
    this.keystore = keystore;
    this.me = null;
    this.identity = null;
    this.epochs = new Map(); // "group:epoch" -> raw key, in memory only
    this.wraps = new Map(); // group -> promise of my wrapped keys
    this.sendKeys = new Map(); // group -> {at, key}
    this.media = new Map(); // sha256 -> promise of an object URL
    this.channels = [];
    this.addEventListener("keys", (e) => this.wraps.delete(e.detail.group_id));
  }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  // --- account ---------------------------------------------------------------------------

  async session() {
    const { data } = await this.db.auth.getSession();
    this.me = data.session?.user?.id ?? null;
    return this.me;
  }
  async signIn(email, password) {
    await must(this.db.auth.signInWithPassword({ email, password }));
    return this.session();
  }
  /** False if the account still has to be confirmed from an email. */
  async signUp(email, password) {
    const data = await must(this.db.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } }));
    await this.session();
    return !!data.session;
  }
  async signOut() {
    await this.stop();
    if (this.me) await this.keystore.remove(this.me).catch(() => {});
    // Only this browser: the phone stays signed in.
    await this.db.auth.signOut({ scope: "local" });
  }
  myProfile() { return must(this.db.from("profiles").select("*").eq("id", this.me).maybeSingle()); }
  async saveProfile(p) {
    try {
      await must(this.db.from("profiles").upsert({ ...p, id: this.me }));
    } catch (e) {
      throw /profiles_username/.test(e.message) ? new Error("That username is taken") : e;
    }
  }
  async uploadAvatar(blob) {
    const path = `${this.me}/${crypto.randomUUID()}.jpg`;
    await must(this.db.storage.from("avatars").upload(path, blob, { contentType: "image/jpeg" }));
    return this.db.storage.from("avatars").getPublicUrl(path).data.publicUrl;
  }

  // --- this browser's key ------------------------------------------------------------------

  async keyOf(userId) { return must(this.db.from("user_keys").select("*").eq("user_id", userId).maybeSingle()); }

  /**
   * True when this browser can read the account's chats. An account that already has a key (its phone's)
   * is never given a new one from here: that would lock the phone out. It has to be linked instead.
   */
  async unlock() {
    const saved = await this.keystore.get(this.me).catch(() => null);
    const server = await this.keyOf(this.me);
    if (server) {
      if (saved?.keyId !== server.key_id) return false;
      this.identity = saved;
      return true;
    }
    let mine = saved;
    if (!mine) {
      const pair = await c.generatePair();
      const publicKey = c.buildPublicKeyset(pair.publicRaw);
      mine = { ...pair, publicKey, keyId: await c.keyIdOf(publicKey) };
      await this.keystore.set(this.me, mine);
    }
    // A plain insert, so if a phone published its key a moment ago this fails instead of replacing it.
    const { error } = await this.db.from("user_keys").insert({ public_key: mine.publicKey, key_id: mine.keyId });
    if (error) return this.unlock();
    this.identity = mine;
    return true;
  }

  /** Whether this browser still holds the account's current key. */
  async stillLinked() {
    const server = await this.keyOf(this.me);
    return !!server && server.key_id === this.identity?.keyId;
  }

  /** Starts linking: show [code] as a QR code, then wait for the phone with [waitForLink]. */
  async startLink() {
    const pair = await c.generatePair();
    const keyset = c.buildPublicKeyset(pair.publicRaw);
    return { ...pair, id: await c.keyIdOf(keyset), code: "gng://link/" + c.b64url(c.unb64(keyset)) };
  }

  /** True once the phone has sent its key over. Call repeatedly. */
  async finishLink(link) {
    const row = await must(this.db.from("web_links").select("sealed").eq("id", link.id).maybeSingle());
    if (!row) return false;
    await this.db.from("web_links").delete().eq("id", link.id);
    const opened = await c.hpkeOpen(link.privateKey, link.publicRaw, c.unb64(row.sealed), c.utf8(linkAad(this.me, link.id)));
    const { publicKey, privateKeyset } = JSON.parse(c.text(opened));
    const { privateRaw, publicRaw } = c.parsePrivateKeyset(privateKeyset);
    if (c.b64(c.parsePublicKeyset(publicKey)) !== c.b64(publicRaw)) throw new Error("That key doesn't match. Try again.");
    await this.keystore.set(this.me, {
      publicKey, publicRaw, keyId: await c.keyIdOf(publicKey), privateKey: await c.importPrivate(privateRaw),
    });
    if (!await this.unlock()) throw new Error("Your phone sent an old key. Open gng on it, then try again.");
    // Anything remembered was fetched for the key this browser had before.
    this.wraps.clear();
    this.sendKeys.clear();
    return true;
  }

  async safetyCode(otherId) {
    const other = await this.keyOf(otherId);
    return other && c.safetyCode(this.identity.publicKey, other.public_key);
  }

  // --- conversation keys --------------------------------------------------------------------

  async epochKey(group, epoch) {
    const name = `${group}:${epoch}`;
    if (this.epochs.has(name)) return this.epochs.get(name);
    if (!this.wraps.has(group)) {
      this.wraps.set(group, must(this.db.from("conversation_keys").select("epoch,recipient_key_id,wrapped_key")
        .eq("group_id", group).eq("recipient_id", this.me)).catch((e) => { this.wraps.delete(group); throw e; }));
    }
    const row = (await this.wraps.get(group)).find((r) => r.epoch === epoch);
    if (!row || row.recipient_key_id !== this.identity.keyId) return null;
    try {
      const key = await c.hpkeOpen(this.identity.privateKey, this.identity.publicRaw, c.unb64(row.wrapped_key), c.utf8(wrapAad(group, epoch, this.me)));
      this.epochs.set(name, key);
      return key;
    } catch {
      return null;
    }
  }

  async sendingKey(group) {
    const known = this.sendKeys.get(group);
    if (known && Date.now() - known.at < RECHECK_MS) return known.key;
    const key = this.resolveSendingKey(group);
    // Two sends at once share one check, so they can't both start a new epoch.
    this.sendKeys.set(group, { at: Date.now(), key });
    key.catch(() => this.sendKeys.delete(group));
    return key;
  }

  /** The newest epoch if it was made for exactly the current members' current keys, else a new one. */
  async resolveSendingKey(group) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const ids = (await must(this.db.from("group_members").select("user_id").eq("group_id", group))).map((m) => m.user_id);
      const keys = await must(this.db.from("user_keys").select("*").in("user_id", ids));
      if (keys.find((k) => k.user_id === this.me)?.key_id !== this.identity.keyId) {
        this.emit("unlinked");
        throw new NeedsLink();
      }
      const latest = (await must(this.db.from("conversation_keys").select("epoch").eq("group_id", group)
        .order("epoch", { ascending: false }).limit(1)))[0]?.epoch ?? 0;
      if (latest) {
        const rows = await must(this.db.from("conversation_keys").select("recipient_id,recipient_key_id").eq("group_id", group).eq("epoch", latest));
        const made = new Map(rows.map((r) => [r.recipient_id, r.recipient_key_id]));
        if (made.size === keys.length && keys.every((k) => made.get(k.user_id) === k.key_id)) {
          this.wraps.delete(group);
          const key = await this.epochKey(group, latest);
          if (key) return { epoch: latest, key };
        }
      }
      const epoch = latest + 1;
      const secret = c.randomBytes(32);
      const wraps = await Promise.all(keys.map(async (k) => ({
        recipient_id: k.user_id, recipient_key_id: k.key_id, wrapped_key: await c.wrap(k.public_key, secret, wrapAad(group, epoch, k.user_id)),
      })));
      if (await must(this.db.rpc("publish_epoch", { gid: group, p_epoch: epoch, p_wraps: wraps }))) {
        this.epochs.set(`${group}:${epoch}`, secret);
        return { epoch, key: secret };
      }
      // Someone else started this epoch a moment ago: look again and use theirs.
    }
    throw new Error("Couldn't agree on an encryption key, try again");
  }

  /** Passes on keys to members who joined later or have a new phone, so they can read the history. */
  async shareHistory() {
    const needed = await must(this.db.rpc("key_shares_needed"));
    for (const [group, rows] of Map.groupBy ? Map.groupBy(needed, (r) => r.group_id) : groupBy(needed, (r) => r.group_id)) {
      const wraps = [];
      for (const r of rows) {
        const key = await this.epochKey(group, r.epoch);
        if (key) {
          wraps.push({
            epoch: r.epoch, recipient_id: r.recipient_id, recipient_key_id: r.recipient_key_id,
            wrapped_key: await c.wrap(r.public_key, key, wrapAad(group, r.epoch, r.recipient_id)),
          });
        }
      }
      if (wraps.length) await must(this.db.rpc("share_epoch_keys", { gid: group, p_wraps: wraps }));
    }
  }

  // --- messages -------------------------------------------------------------------------------

  async decrypt(row) {
    let payload;
    if (row.deleted_at) payload = { t: "deleted" };
    else if (row.kind !== "text") payload = { t: "event", text: row.body };
    else if (!row.ciphertext || !row.epoch) payload = { t: "legacy", text: row.body };
    else {
      const key = await this.epochKey(row.group_id, row.epoch);
      try {
        payload = key ? JSON.parse(c.text(await c.open(key, c.unb64(row.ciphertext), msgAad(row.group_id, row.epoch, row.user_id, row.client_id)))) : { t: "locked" };
        if (row.edited_at && payload.t !== "locked") payload.edited = true;
      } catch {
        payload = { t: "locked" };
      }
    }
    return { id: row.id, clientId: row.client_id, groupId: row.group_id, userId: row.user_id, kind: row.kind, refId: row.ref_id, at: new Date(row.created_at), payload, state: "sent" };
  }

  /** Up to [limit] messages, oldest first: the newest ones, or the ones before [before]. */
  async messages(group, { before, limit = PAGE } = {}) {
    let q = this.db.from("messages").select("*").eq("group_id", group);
    if (before) q = q.lt("id", before);
    const rows = await must(q.order("id", { ascending: false }).limit(limit));
    return Promise.all(rows.reverse().map((r) => this.decrypt(r)));
  }
  async messagesById(ids) {
    if (!ids.length) return [];
    return Promise.all((await must(this.db.from("messages").select("*").in("id", ids))).map((r) => this.decrypt(r)));
  }

  /** A message to show straight away; [send] delivers it. */
  draft(group, payload) {
    return { id: -Date.now() - Math.random(), clientId: crypto.randomUUID(), groupId: group, userId: this.me, kind: "text", at: new Date(), payload, state: "sending" };
  }
  async send(m) {
    const { epoch, key } = await this.sendingKey(m.groupId);
    const ciphertext = c.b64(await c.seal(key, c.utf8(JSON.stringify(m.payload)), msgAad(m.groupId, epoch, this.me, m.clientId)));
    if (ciphertext.length > 24000) throw new Error("That message is too long");
    const { data, error } = await this.db.from("messages").insert({
      group_id: m.groupId, epoch, ciphertext, client_id: m.clientId, ...(m.payload.mentions?.length && { mentions: m.payload.mentions }),
    }).select().single();
    if (!error) return { ...m, id: data.id, at: new Date(data.created_at), state: "sent" };
    // A retry of one that did arrive, but whose answer got lost.
    if (error.code === "23505") {
      const [row] = await must(this.db.from("messages").select("*").eq("client_id", m.clientId));
      if (row) return this.decrypt(row);
    }
    throw new Error(error.message);
  }
  async edit(m, text, mentions) {
    const { epoch, key } = await this.sendingKey(m.groupId);
    const { edited, ...payload } = { ...m.payload, text };
    if (mentions.length) payload.mentions = mentions; else delete payload.mentions;
    const ciphertext = c.b64(await c.seal(key, c.utf8(JSON.stringify(payload)), msgAad(m.groupId, epoch, this.me, m.clientId)));
    await must(this.db.rpc("edit_message", { p_id: m.id, p_epoch: epoch, p_ciphertext: ciphertext, p_mentions: mentions.length ? mentions : null }));
    return { ...m, payload: { ...payload, edited: true } };
  }
  async deleteForEveryone(m) {
    await must(this.db.rpc("delete_message_for_everyone", { p_id: m.id }));
    if (m.payload.media) await this.db.storage.from("chat-media").remove([m.payload.media.path]).catch?.(() => {});
    return { ...m, payload: { t: "deleted" } };
  }
  receipts(group, id) { return must(this.db.rpc("message_receipts", { gid: group, mid: id })); }
  readStates(group) { return must(this.db.from("read_states").select("*").eq("group_id", group)); }
  markSeen(group, delivered, read) { return must(this.db.rpc("mark_seen", { gid: group, p_delivered: delivered, p_read: read })); }

  // --- tapbacks and votes: one encrypted row per person per message ----------------------------------

  async openSmall(row, aad) {
    if (!row.ciphertext || !row.epoch) return null;
    const key = await this.epochKey(row.group_id, row.epoch);
    try {
      return key && c.text(await c.open(key, c.unb64(row.ciphertext), aad(row.group_id, row.message_id, row.user_id)));
    } catch {
      return null;
    }
  }
  openReaction(row) { return this.openSmall(row, reactAad); }
  async openVote(row) { return decodeVote((await this.openSmall(row, voteAad)) ?? ""); }

  /** Map of messageId -> Map of userId -> value. */
  async collect(table, group, since, open) {
    const out = new Map();
    for (const row of await must(this.db.from(table).select("*").eq("group_id", group).gte("message_id", since))) {
      const value = await open(row);
      if (value == null || value.length === 0) continue;
      if (!out.has(row.message_id)) out.set(row.message_id, new Map());
      out.get(row.message_id).set(row.user_id, value);
    }
    return out;
  }
  reactions(group, since) { return this.collect("reactions", group, since, (r) => this.openReaction(r)); }
  votes(group, since) { return this.collect("poll_votes", group, since, (r) => this.openVote(r)); }

  async putSmall(table, group, messageId, value, aad) {
    const sealed = { epoch: null, ciphertext: null };
    if (value != null) {
      const { epoch, key } = await this.sendingKey(group);
      Object.assign(sealed, { epoch, ciphertext: c.b64(await c.seal(key, c.utf8(value), aad(group, messageId, this.me))) });
    }
    await must(this.db.from(table).upsert({ message_id: messageId, group_id: group, ...sealed, updated_at: new Date().toISOString() }, { onConflict: "message_id,user_id" }));
  }
  react(group, id, emoji) { return this.putSmall("reactions", group, id, emoji, reactAad); }
  vote(group, id, picks) { return this.putSmall("poll_votes", group, id, picks.length ? encodeVote(picks) : null, voteAad); }

  // --- pins ---------------------------------------------------------------------------------------------

  async pins(group) {
    const rows = await must(this.db.from("message_pins").select("*").eq("group_id", group).is("unpinned_at", null).order("pinned_at", { ascending: false }));
    const found = new Map((await this.messagesById(rows.map((r) => r.message_id))).map((m) => [m.id, m]));
    return rows.map((r) => found.get(r.message_id)).filter((m) => m && m.payload.t !== "deleted");
  }
  setPinned(id, on) { return must(this.db.rpc(on ? "pin_message" : "unpin_message", { p_id: id })); }

  // --- attachments ----------------------------------------------------------------------------------------

  async upload(group, bytes, mime, extra = {}) {
    if (bytes.length > 25 * 1024 * 1024) throw new Error("Files can be up to 25 MB");
    const key = c.randomBytes(32);
    const path = `${group}/${crypto.randomUUID()}`;
    await must(this.db.storage.from("chat-media").upload(path, new Blob([await c.seal(key, bytes, mediaAad(path))]), { contentType: "application/octet-stream" }));
    const sha256 = c.hex(await c.sha256(bytes));
    this.media.set(sha256, Promise.resolve(URL.createObjectURL(new Blob([bytes], { type: mime }))));
    return { path, key: c.b64(key), sha256, mime, size: bytes.length, ...extra };
  }
  /** An object URL with the decrypted attachment. */
  mediaUrl(ref) {
    if (!this.media.has(ref.sha256)) {
      const loading = (async () => {
        const blob = await must(this.db.storage.from("chat-media").download(ref.path));
        const plain = await c.open(c.unb64(ref.key), new Uint8Array(await blob.arrayBuffer()), mediaAad(ref.path));
        if (c.hex(await c.sha256(plain)) !== ref.sha256) throw new Error("Attachment was tampered with");
        // Only types that can't run anything keep their type; the rest is only ever downloaded.
        const type = /^(image\/(jpeg|png|webp|gif)|audio\/[\w.+-]+|video\/(mp4|webm))/.exec(ref.mime ?? "")?.[0] ?? "application/octet-stream";
        return URL.createObjectURL(new Blob([plain], { type }));
      })();
      this.media.set(ref.sha256, loading);
      loading.catch(() => this.media.delete(ref.sha256));
    }
    return this.media.get(ref.sha256);
  }

  // --- conversations and people ------------------------------------------------------------------------------

  conversations() { return must(this.db.rpc("my_conversations")); }
  members(group) { return must(this.db.rpc("group_member_profiles", { gid: group })); }
  people() { return must(this.db.from("profiles").select("*").neq("id", this.me)); }
  searchPeople(q) { return must(this.db.rpc("search_people", { q })); }
  group(id) { return must(this.db.from("groups").select("*").eq("id", id).single()); }
  createGang(name, icon) { return must(this.db.rpc("create_group", { p_name: name, p_emoji: icon })); }
  async gangPreview(code) { return (await must(this.db.rpc("gang_preview", { p_code: code })))[0] ?? null; }
  joinGang(code) { return must(this.db.rpc("join_group", { p_code: code })); }
  openDm(userId) { return must(this.db.rpc("request_direct_chat", { p_other: userId })); }
  respond(group, accept) { return must(this.db.rpc("respond_dm_request", { gid: group, p_accept: accept })); }
  leave(group) { return must(this.db.from("group_members").delete().eq("group_id", group).eq("user_id", this.me)); }
  mute(group, until) { return must(this.db.from("group_members").update({ muted_until: until }).eq("group_id", group).eq("user_id", this.me)); }

  // --- plans and exams ----------------------------------------------------------------------------------------

  async plans(group) {
    const since = new Date(Date.now() - 3 * 3600_000).toISOString();
    const [plans, rsvps] = await Promise.all([
      must(this.db.from("plans").select("*").eq("group_id", group).gte("starts_at", since).order("starts_at", { ascending: true })),
      must(this.db.from("plan_rsvps").select("*").eq("group_id", group)),
    ]);
    return plans.map((p) => ({ ...p, rsvps: rsvps.filter((r) => r.plan_id === p.id) }));
  }
  addPlan(plan) { return must(this.db.from("plans").insert(plan)); }
  deletePlan(id) { return must(this.db.from("plans").delete().eq("id", id)); }
  rsvp(plan, answer) { return must(this.db.from("plan_rsvps").upsert({ plan_id: plan.id, group_id: plan.group_id, answer }, { onConflict: "plan_id,user_id" })); }
  exams(group) {
    const yesterday = new Date(Date.now() - 86400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    return must(this.db.from("exams").select("*").eq("group_id", group).gte("exam_date", yesterday).order("exam_date", { ascending: true }));
  }
  addExam(exam) { return must(this.db.from("exams").insert(exam)); }

  // --- live updates ----------------------------------------------------------------------------------------------

  /** Everything new in any of my chats (row-level security filters out the rest). */
  start() {
    const listen = (name, tables) => {
      const channel = this.db.channel(`web-${name}-${crypto.randomUUID()}`);
      for (const [table, event, type] of tables) {
        channel.on("postgres_changes", { event, schema: "public", table }, (p) => p.eventType !== "DELETE" && this.emit(type, p.new));
      }
      channel.subscribe((status) => this.emit("status", { name, status }));
      this.channels.push(channel);
    };
    listen("chat", [
      ["messages", "INSERT", "message"], ["messages", "UPDATE", "changed"], ["reactions", "*", "reaction"],
      ["read_states", "*", "receipt"], ["conversation_keys", "*", "keys"],
    ]);
    // Newer tables on their own channel: on a server without them only this one fails.
    listen("extras", [["message_pins", "*", "pin"], ["poll_votes", "*", "vote"]]);
    listen("plans", [["plans", "*", "plan"], ["plan_rsvps", "*", "plan"]]);
  }
  async stop() {
    await Promise.all(this.channels.splice(0).map((ch) => this.db.removeChannel(ch)));
  }

  /** "typing…" for one chat. */
  typing(group, onTyping) {
    const channel = this.db.channel(`typing:${group}`, { config: { private: true, broadcast: { self: false } } });
    channel.on("broadcast", { event: "typing" }, (m) => onTyping(m.payload.user_id)).subscribe();
    let last = 0;
    return {
      ping: () => {
        if (Date.now() - last < 2500) return;
        last = Date.now();
        channel.send({ type: "broadcast", event: "typing", payload: { user_id: this.me } });
      },
      close: () => this.db.removeChannel(channel),
    };
  }
}

function groupBy(list, key) {
  const out = new Map();
  for (const x of list) out.has(key(x)) ? out.get(key(x)).push(x) : out.set(key(x), [x]);
  return out;
}
