// Everything that talks to Supabase. Mirrors the Android app's ChatRepository and E2ee classes: the
// same tables, the same encryption contexts, the same key-epoch rules, so both can be in one chat.
import * as c from "./crypto.js";
import { campusDate, decodeVote, encodeVote, recoveryCode } from "./format.js";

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
const stickerAad = (user, id) => `gng-sticker-v1|${user}|${id}`;
const stickerKeyAad = (user) => `gng-sticker-key-v1|${user}`;
const roomAad = (g, epoch) => `gng-room-v1|${g}|${epoch}`;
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
  /** Whether nobody else has it, and it's a valid one. */
  usernameFree(name) { return must(this.db.rpc("username_available", { p_username: name })); }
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
      const { privateRaw, ...pair } = await c.generateIdentity();
      const publicKey = c.buildPublicKeyset(pair.publicRaw);
      mine = { ...pair, publicKey, keyId: await c.keyIdOf(publicKey) };
      await this.keystore.set(this.me, mine, privateRaw);
    }
    // A plain insert, so if a phone published its key a moment ago this fails instead of replacing it.
    const { error } = await this.db.from("user_keys").insert({ public_key: mine.publicKey, key_id: mine.keyId });
    if (error) {
      const published = error.code === "23505" ? await this.keyOf(this.me) : null;
      if (!published) throw new Error(error.message || "Something went wrong");
      if (published.key_id !== mine.keyId) return false;
    }
    this.identity = mine;
    return true;
  }

  /** Whether this browser still holds the account's current key. */
  async stillLinked() {
    const server = await this.keyOf(this.me);
    return !!server && server.key_id === this.identity?.keyId;
  }

  // --- a chat backup made on the phone (KeyBackup.kt, migration 0018) ---

  /** Whether there's a backup of the key this account uses now. */
  async canRestore() {
    const [current, saved] = await Promise.all([this.keyOf(this.me), must(this.db.from("key_backups").select("key_id").eq("user_id", this.me).maybeSingle())]);
    return !!current && saved?.key_id === current.key_id;
  }
  /** False if the code is wrong. */
  async restore(input) {
    const code = recoveryCode(input);
    if (!code) return false;
    const saved = await must(this.db.from("key_backups").select("*").eq("user_id", this.me).maybeSingle());
    if (!saved) throw new Error("There's no backup any more");
    const aad = `gng-key-backup-v1|${this.me}`, key = await c.sha256(c.utf8(`${aad}|${code}`));
    const plain = await c.open(key, c.unb64(saved.sealed), aad).catch(() => null);
    if (!plain) return false;
    const identity = JSON.parse(c.text(plain));
    if (await c.keyIdOf(identity.publicKey) !== saved.key_id) throw new Error("This backup is damaged");
    if (!await this.adopt(identity)) throw new Error("That backup is of an older key. Link this browser with your phone instead.");
    return true;
  }
  /** Starts linking: show [code] as a QR code, then ask [finishLink] whether the phone has answered. For a "login", [finishLogin]. */
  async startLink(kind = "link") {
    const pair = await c.generatePair();
    const keyset = c.buildPublicKeyset(pair.publicRaw);
    return { ...pair, id: await c.keyIdOf(keyset), code: `gng://${kind}/` + c.b64url(c.unb64(keyset)) };
  }

  /** True once the phone has sent its key over. Call repeatedly. */
  async finishLink(link) {
    const row = await must(this.db.from("web_links").select("sealed").eq("id", link.id).maybeSingle());
    if (!row) return false;
    await this.db.from("web_links").delete().eq("id", link.id);
    const opened = await c.hpkeOpen(link.privateKey, link.publicRaw, c.unb64(row.sealed), c.utf8(linkAad(this.me, link.id)));
    if (!await this.adopt(JSON.parse(c.text(opened)))) throw new Error("Your phone sent an old key. Open gng on it, then try again.");
    return true;
  }
  /**
   * Logs in with what the phone left for this browser: a token that works once, and its key. True once that's done; call
   * repeatedly. Nobody is logged in here yet, so the code's id is all there is to ask with (web-login, migration 0021).
   */
  async finishLogin(link) {
    const sealed = await must(this.db.rpc("take_web_login", { p_id: link.id }));
    if (!sealed) return false;
    const { user, token, ...key } = JSON.parse(c.text(await c.hpkeOpen(link.privateKey, link.publicRaw, c.unb64(sealed), c.utf8(`gng-login-v1|${link.id}`))));
    await must(this.db.auth.verifyOtp({ token_hash: token, type: "email" }));
    if (await this.session() !== user) { await this.signOut(); throw new Error("That didn't work. Try again."); }
    // Logged in either way: without a key that fits, the browser is linked as after a password.
    await this.adopt(key).catch((e) => console.error(e));
    return true;
  }
  /** Uses a phone's key here from now on. False if it isn't the account's key any more. */
  async adopt({ publicKey, privateKeyset }) {
    const { privateRaw, publicRaw } = c.parsePrivateKeyset(privateKeyset);
    if (c.b64(c.parsePublicKeyset(publicKey)) !== c.b64(publicRaw)) throw new Error("That key doesn't match. Try again.");
    await this.keystore.set(this.me, {
      publicKey, publicRaw, keyId: await c.keyIdOf(publicKey), privateKey: await c.importPrivate(privateRaw),
    }, privateRaw);
    if (!await this.unlock()) return false;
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
    const files = [m.payload.media, m.payload.once?.media, m.payload.video?.poster].filter(Boolean).map((r) => r.path);
    if (files.length) await this.db.storage.from("chat-media").remove(files).catch?.(() => {});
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

  /** Map of messageId -> Map of userId -> value, including emptied buckets. */
  async collect(table, group, since, open) {
    const out = new Map();
    for (const row of await must(this.db.from(table).select("*").eq("group_id", group).gte("message_id", since))) {
      const value = await open(row);
      if (!out.has(row.message_id)) out.set(row.message_id, new Map());
      if (value?.length) out.get(row.message_id).set(row.user_id, value);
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
  /** The decrypted bytes, not remembered anywhere: for view-once photos. */
  async mediaBytes(ref) {
    const plain = await c.open(c.unb64(ref.key), new Uint8Array(await (await must(this.db.storage.from("chat-media").download(ref.path))).arrayBuffer()), mediaAad(ref.path));
    if (c.hex(await c.sha256(plain)) !== ref.sha256) throw new Error("Attachment was tampered with");
    return plain;
  }
  /** Drops this browser's own copy. */
  forgetMedia(ref) { this.media.get(ref.sha256)?.then((u) => URL.revokeObjectURL(u), () => {}); this.media.delete(ref.sha256); }
  removeMedia(ref) { return must(this.db.storage.from("chat-media").remove([ref.path])); }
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

  /** Gangs, DMs and the gangs' channels (which have a parent_id). A server from before channels just has none. */
  async conversations() {
    const [chats, channels, hidden] = await Promise.all([
      must(this.db.rpc("my_conversations")), must(this.db.rpc("my_channels")).catch((e) => { console.warn("channels:", e.message); return []; }),
      // Hidden on your phone, where the code to open them is: not here at all. If this can't be read, nothing is shown rather than too much,
      // except on a server that has no hidden chats yet.
      must(this.db.from("hidden_chats").select("group_id")).catch((e) => { if (/hidden_chats/.test(e.message)) return []; throw e; }),
    ]);
    const away = new Set(hidden.map((h) => h.group_id));
    return [...chats, ...channels].filter((c) => !away.has(c.id) && !away.has(c.parent_id));
  }
  createChannel(gang, name, adminsOnly) { return must(this.db.rpc("create_channel", { p_gang: gang, p_name: name, p_admins_only: adminsOnly })); }
  renameChannel(id, name) { return must(this.db.rpc("update_group_info", { p_group: id, p_name: name })); }
  // Who may do what is checked by the database (migration 0003), not just hidden here.
  /** [change]: name, icon, photo (a square JPEG), or noPhoto. */
  async updateGang(id, { name, icon, photo, noPhoto }) {
    let url;
    if (photo) {
      const path = `${id}/${crypto.randomUUID()}.jpg`, bucket = this.db.storage.from("group-photos");
      await must(bucket.upload(path, photo, { contentType: "image/jpeg" }));
      url = bucket.getPublicUrl(path).data.publicUrl;
    }
    return must(this.db.rpc("update_group_info", { p_group: id, ...(name && { p_name: name }), ...(icon && { p_icon: icon }), ...(url && { p_photo_url: url }), ...(noPhoto && { p_clear_photo: true }) }));
  }
  setPermissions(id, { edit, message }) { return must(this.db.rpc("update_group_permissions", { p_group: id, ...(edit && { p_edit: edit }), ...(message && { p_message: message }) })); }
  setRole(id, user, role) { return must(this.db.rpc("set_member_role", { p_group: id, p_user: user, p_role: role })); }
  async removeMember(id, user) { await must(this.db.rpc("remove_member", { p_group: id, p_user: user })); this.sendKeys.clear(); }
  /** Set if an admin removed me from this gang. Then I ask to come back instead of joining. */
  removal(id) { return must(this.db.from("group_removals").select("*").eq("group_id", id).eq("user_id", this.me).maybeSingle()).catch((e) => { if (/group_removals/.test(e.message)) return null; throw e; }); }
  askToRejoin(code) { return must(this.db.rpc("ask_to_rejoin", { p_code: code })); }
  /** Who was removed and would like to come back, for admins. */
  rejoinRequests(id) { return must(this.db.rpc("rejoin_requests", { p_group: id })).catch((e) => { console.warn("requests:", e.message); return []; }); }
  answerRejoin(id, user, accept) { return must(this.db.rpc("answer_rejoin", { p_group: id, p_user: user, p_accept: accept })); }
  /** The people I've blocked. Only I can see this. */
  blocks() { return must(this.db.rpc("my_blocks")).catch((e) => { console.warn("blocks:", e.message); return []; }); }
  setBlocked(user, blocked) { return must(this.db.rpc("set_blocked", { p_user: user, p_blocked: blocked })); }
  deleteChannel(id) { return must(this.db.rpc("delete_channel", { p_channel: id })); }
  members(group) { return must(this.db.rpc("group_member_profiles", { gid: group })); }
  people() { return must(this.db.from("profiles").select("*").neq("id", this.me)); }
  searchPeople(q) { return must(this.db.rpc("search_people", { q })); }
  /** Null if it was deleted a moment ago. */
  group(id) { return must(this.db.from("groups").select("*").eq("id", id).maybeSingle()); }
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
  /** What's next in all these gangs, for reminders. */
  async upcoming(groups) {
    if (!groups.length) return { plans: [], exams: [] };
    const today = campusDate();
    const [plans, rsvps, exams] = await Promise.all([
      must(this.db.from("plans").select("*").in("group_id", groups).gte("starts_at", new Date().toISOString())),
      must(this.db.from("plan_rsvps").select("*").in("group_id", groups).eq("user_id", this.me)),
      must(this.db.from("exams").select("*").in("group_id", groups).gte("exam_date", today)),
    ]);
    return { plans: plans.map((p) => ({ ...p, rsvps: rsvps.filter((r) => r.plan_id === p.id) })), exams };
  }
  addPlan(plan) { return must(this.db.from("plans").insert(plan)); }
  /** Everyone's answers stay. */
  updatePlan(id, { title, place, note, starts_at }) { return must(this.db.from("plans").update({ title, place, note, starts_at }).eq("id", id)); }
  deletePlan(id) { return must(this.db.from("plans").delete().eq("id", id)); }
  rsvp(plan, answer) { return must(this.db.from("plan_rsvps").upsert({ plan_id: plan.id, group_id: plan.group_id, answer }, { onConflict: "plan_id,user_id" })); }
  /** What everyone I share a gang with had today; one each. */
  lunchToday() { return must(this.db.from("lunch_logs").select("*").eq("day", campusDate())); }
  logLunch({ dish, place, icon }) { return must(this.db.from("lunch_logs").upsert({ day: campusDate(), dish, place: place || null, emoji: icon }, { onConflict: "user_id,day" })); }
  exams(group) {
    const yesterday = campusDate(new Date(Date.now() - 86400_000));
    return must(this.db.from("exams").select("*").eq("group_id", group).gte("exam_date", yesterday).order("exam_date", { ascending: true }));
  }
  addExam(exam) { return must(this.db.from("exams").insert(exam)); }
  deleteExam(id) { return must(this.db.from("exams").delete().eq("id", id)); }

  // --- attendance (mine alone), shared expenses and "I'm bored" (migration 0018) ---

  attendance() { return must(this.db.from("attendance").select("*").eq("user_id", this.me)); }
  attendanceSubjects() { return must(this.db.from("attendance_subjects").select("*").eq("user_id", this.me)); }
  /** [date] like "2026-12-26"; a null status takes [old], the mark it has now, off. */
  async markClass(slot, date, status, old) {
    if (old) await must(this.db.from("attendance").delete().eq("user_id", this.me).eq("day", old.day).eq("starts", old.starts).eq("subject", old.subject));
    if (status) await must(this.db.from("attendance").upsert({ day: date, starts: slot.starts, subject: slot.subject, status }, { onConflict: "user_id,day,starts,subject" }));
  }
  setAttendanceSubject(row) { return must(this.db.from("attendance_subjects").upsert(row, { onConflict: "user_id,subject" })); }
  async clearAttendance() {
    await must(this.db.from("attendance").delete().eq("user_id", this.me));
    await must(this.db.from("attendance_subjects").delete().eq("user_id", this.me));
  }
  expenses(group) { return must(this.db.from("expenses").select("*, expense_shares(user_id, amount)").eq("group_id", group).order("created_at", { ascending: false })); }
  addExpense(group, { title, amount, paidBy, shares, payment }) {
    return must(this.db.rpc("add_expense", { p_group: group, p_title: title, p_amount: amount, p_paid_by: paidBy, p_shares: shares, p_kind: payment ? "payment" : "expense" }));
  }
  /** Who left, but is still in this chat's expenses. */
  pastExpensePeople(group) { return must(this.db.rpc("past_expense_people", { p_group: group })).catch((e) => { console.warn("expenses:", e.message); return []; }); }
  deleteExpense(id) { return must(this.db.from("expenses").delete().eq("id", id)); }
  boredNow(group) { return must(this.db.from("bored").select("*").eq("group_id", group).gte("free_until", new Date().toISOString())); }
  imBored(group) { return must(this.db.rpc("im_bored", { gid: group })); }
  stopBored(group) { return must(this.db.from("bored").delete().eq("group_id", group).eq("user_id", this.me)); }

  // --- shared notes: links and files. Unlike chats these aren't end-to-end encrypted (they aren't on the phone either) ---

  async notes(group) {
    const [notes, votes] = await Promise.all([
      must(this.db.from("materials").select("*").eq("group_id", group).order("created_at", { ascending: false })),
      must(this.db.from("material_votes").select("*").eq("group_id", group)),
    ]);
    return notes.map((n) => ({ ...n, votes: votes.filter((v) => v.material_id === n.id).map((v) => v.user_id) }));
  }
  async addNote({ group, subject, title, link, file, exam }) {
    let path = null;
    if (file) {
      if (file.size > 25 * 1024 * 1024) throw new Error("Files can be up to 25 MB");
      path = `${group}/${crypto.randomUUID()}-${file.name.replace(/[^A-Za-z0-9._-]/g, "_").slice(-80)}`;
      await must(this.db.storage.from("materials").upload(path, file, { contentType: file.type || "application/octet-stream" }));
    }
    await must(this.db.from("materials").insert({ group_id: group, exam_id: exam ?? null, subject, title, link_url: link ?? null, storage_path: path }));
  }
  async deleteNote(n) {
    await must(this.db.from("materials").delete().eq("id", n.id));
    if (n.storage_path) await this.db.storage.from("materials").remove([n.storage_path]).catch?.(() => {});
  }
  voteNote(n, on) {
    return must(on ? this.db.from("material_votes").insert({ material_id: n.id, group_id: n.group_id })
      : this.db.from("material_votes").delete().eq("material_id", n.id).eq("user_id", this.me));
  }
  async noteUrl(n) { return n.link_url ?? (await must(this.db.storage.from("materials").createSignedUrl(n.storage_path, 3600))).signedUrl; }

  // --- my stickers on all my devices: encrypted, and named so the server can't recognise them (migration 0016) ----------

  /** The account's sticker key. The first device makes it; after a new phone, whose key can't open it, it starts over. */
  async stickerKey() {
    if (this.stickers?.keyId === this.identity.keyId) return this.stickers.key;
    for (let attempt = 0; attempt < 3; attempt++) {
      const row = await must(this.db.from("sticker_keys").select("*").eq("user_id", this.me).maybeSingle());
      let key = null;
      if (row?.key_id === this.identity.keyId) key = await c.hpkeOpen(this.identity.privateKey, this.identity.publicRaw, c.unb64(row.wrapped_key), c.utf8(stickerKeyAad(this.me)));
      else {
        const fresh = c.randomBytes(32), wrapped = await c.wrap(this.identity.publicKey, fresh, stickerKeyAad(this.me));
        if (row) { if (await must(this.db.rpc("replace_sticker_key", { p_old_key_id: row.key_id, p_key_id: this.identity.keyId, p_wrapped_key: wrapped }))) key = fresh; }
        else if (!(await this.db.from("sticker_keys").insert({ key_id: this.identity.keyId, wrapped_key: wrapped })).error) key = fresh;
      }
      // Otherwise another device got there first: use theirs.
      if (key) { this.stickers = { keyId: this.identity.keyId, key }; return key; }
    }
    throw new Error("Couldn't agree on a sticker key");
  }
  async stickerId(key, name) { return c.hex(await c.mac(key, c.utf8("gng-sticker-v1|" + name))).slice(0, 32); }
  async stickerRows() {
    const rows = () => this.db.from("stickers").select("id,updated_at,deleted_at").eq("user_id", this.me);
    return (await Promise.all([must(rows().is("deleted_at", null)), must(rows().gte("deleted_at", "2000-01-01").order("deleted_at", { ascending: false }).limit(1000))])).flat();
  }
  async putSticker(key, id, bytes) {
    const sealed = new Blob([await c.seal(key, bytes, stickerAad(this.me, id))]);
    await must(this.db.storage.from("stickers").upload(`${this.me}/${id}`, sealed, { contentType: "application/octet-stream", upsert: true }));
    await must(this.db.from("stickers").upsert({ user_id: this.me, id, deleted_at: null }, { onConflict: "user_id,id" }));
  }
  async getSticker(key, id) {
    const blob = await must(this.db.storage.from("stickers").download(`${this.me}/${id}`));
    return c.open(key, new Uint8Array(await blob.arrayBuffer()), stickerAad(this.me, id));
  }
  async removeSticker(id) {
    await must(this.db.from("stickers").update({ deleted_at: new Date().toISOString() }).eq("user_id", this.me).eq("id", id));
    await this.db.storage.from("stickers").remove([`${this.me}/${id}`]);
  }

  // --- classes -----------------------------------------------------------------------------------------------------

  classes(userIds) { return must(this.db.from("timetable_slots").select("*").in("user_id", userIds)); }
  addClass(slot) { return must(this.db.from("timetable_slots").insert(slot)); }
  removeClass(id) { return must(this.db.from("timetable_slots").delete().eq("id", id)); }

  // --- the map: spots by name, coordinates only while sharing live ----------------------------------------------------

  zones() { return must(this.db.from("zones").select("*")); }
  addZone(zone) { return must(this.db.from("zones").insert(zone)); }
  removeZone(id) { return must(this.db.from("zones").delete().eq("id", id)); }
  presence(group) { return must(this.db.rpc("group_presence", { gid: group })); }
  myLocation() { return must(this.db.from("locations").select("*").eq("user_id", this.me).maybeSingle()); }
  /** Always writes every column, so going from live to spot-only wipes the coordinates. */
  shareLocation(mode, { zone = null, lat = null, lng = null, until = null } = {}) {
    const row = { user_id: this.me, mode, zone_id: zone, lat, lng, live_until: until, updated_at: new Date().toISOString() };
    const put = (r) => must(this.db.from("locations").upsert(r, { onConflict: "user_id" }));
    // The phone may have been sharing with one person only: from here it's your gangs.
    return put({ ...row, dm_only: false }).catch((e) => { if (/dm_only/.test(e.message ?? "")) return put(row); throw e; });
  }

  // --- calls: the server only passes the handshake along (see calls.js) --------------------------------------------------

  activeCalls() { return must(this.db.from("calls").select("*").is("ended_at", null).gte("started_at", new Date(Date.now() - 3 * 3600_000).toISOString())); }
  startCall(group, video) { return must(this.db.rpc("start_call", { gid: group, p_video: video })); }
  endCall(id) { return must(this.db.rpc("end_call", { p_call: id })); }
  markAnswered(id) { return must(this.db.rpc("mark_call_answered", { p_call: id })); }
  callChannel(id, { signal, presence, ended }) {
    const channel = this.db.channel(`call:${id}`, { config: { private: true, presence: { key: this.me }, broadcast: { self: false } } });
    channel.on("broadcast", { event: "signal" }, (m) => signal(m.payload))
      .on("presence", { event: "sync" }, () => presence(Object.values(channel.presenceState()).map((all) => all.at(-1))))
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "calls", filter: `id=eq.${id}` }, (p) => p.new.ended_at && ended());
    const ready = new Promise((ok, no) => channel.subscribe((status) => {
      if (status === "SUBSCRIBED") ok(); else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") no(new Error("Couldn't connect"));
    }));
    return {
      ready, send: (payload) => channel.send({ type: "broadcast", event: "signal", payload }), track: (state) => channel.track(state),
      close: () => this.db.removeChannel(channel),
    };
  }

  // --- rooms: the server passes on what it can't read, and keeps nothing (see room.js) --------------------------------------

  /** Who's in the chat's room. [onPeople] gets their ids; [enter] and [exit] are for me. Null once the server says no. */
  roomPresence(group, onPeople) {
    const channel = this.db.channel(`room:${group}`, { config: { private: true, presence: { key: this.me } } });
    let inside = false;
    channel.on("presence", { event: "sync" }, () => onPeople(Object.keys(channel.presenceState())))
      .subscribe((status) => { if (status === "SUBSCRIBED" && inside) channel.track({ user_id: this.me }); if (status === "CHANNEL_ERROR") onPeople([]); });
    return {
      enter: () => { inside = true; return channel.track({ user_id: this.me }); }, exit: () => { inside = false; return channel.untrack(); },
      close: () => this.db.removeChannel(channel),
    };
  }
  /** What people in the room tell each other. [onMessage] gets a promise of each message, or of null if it can't be read. */
  roomChannel(group, onMessage, onBack) {
    const channel = this.db.channel(`room:${group}:live`, { config: { private: true, broadcast: { self: false } } });
    const read = async ({ e, c: sealed }) => {
      const key = Number.isInteger(e) && typeof sealed === "string" && await this.epochKey(group, e);
      try { return key ? JSON.parse(c.text(await c.open(key, c.unb64(sealed), roomAad(group, e)))) : null; } catch { return null; }
    };
    channel.on("broadcast", { event: "room" }, (m) => onMessage(read(m.payload ?? {})));
    let before = false;
    const ready = new Promise((ok, no) => channel.subscribe((status) => {
      if (status === "SUBSCRIBED") { if (before) onBack(); before = true; ok(); } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") no(new Error("Couldn't open the room"));
    }));
    return {
      ready, close: () => this.db.removeChannel(channel),
      send: async (m) => {
        const { epoch, key } = await this.sendingKey(group);
        return channel.send({ type: "broadcast", event: "room", payload: { e: epoch, c: c.b64(await c.seal(key, c.utf8(JSON.stringify(m)), roomAad(group, epoch))) } });
      },
    };
  }
  /** How far this computer's clock is behind the server's, in ms. The quickest of a few answers is the most exact. */
  async clockOffset() {
    let best = { took: Infinity, ms: 0 };
    for (let i = 0; i < 4; i++) {
      const from = Date.now(), server = await must(this.db.rpc("server_time")), to = Date.now();
      if (to - from < best.took) best = { took: to - from, ms: server - (from + to) / 2 };
    }
    return best.ms;
  }
  /** Chrome slows down timers in tabs you aren't looking at, this connection's own too. */
  keepAlive() { this.db.realtime?.sendHeartbeat?.(); }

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
    listen("plans", [["plans", "*", "plan"], ["plan_rsvps", "*", "plan"], ["materials", "*", "note"], ["groups", "*", "group"]]);
    listen("removals", [["group_removals", "*", "removal"]]);
    listen("everyday", [["expenses", "*", "plan"], ["bored", "*", "plan"]]);
    listen("calls", [["calls", "*", "call"]]);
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
