// The data layer on the real Supabase library: every request it makes has to fit the database in supabase/migrations.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { Backend } from "../js/backend.js";
import * as c from "../js/crypto.js";
import { memoryKeystore } from "../js/keystore.js";
import { phoneKey, rejects } from "./people.mjs";

vm.runInThisContext(readFileSync(new URL("../vendor/supabase.js", import.meta.url), "utf8"));
const { createClient } = vm.runInThisContext("supabase");

// --- what the migrations end up with ------------------------------------------------------------------

const dir = new URL("../../supabase/migrations/", import.meta.url);
const sql = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort().map((f) => readFileSync(new URL(f, dir), "utf8")).join("\n").replace(/--.*$/gm, "");
const tables = new Map(), functions = new Map();
for (const [, dropped, name, body] of sql.matchAll(/drop table public\.(\w+);|create table (?:if not exists )?public\.(\w+) \(([\s\S]*?)\n\);/g)) {
  if (dropped) { tables.delete(dropped); continue; }
  const columns = body.split("\n").map((l) => /^\s{2}(\w+)\s/.exec(l)?.[1]).filter((w) => w && !["primary", "unique", "check", "constraint", "foreign"].includes(w));
  if (!tables.has(name)) tables.set(name, new Set(columns));
}
for (const [, name, changes] of sql.matchAll(/alter table (?:only )?public\.(\w+)([\s\S]*?);/g)) {
  for (const [, column] of changes.matchAll(/add column (?:if not exists )?(\w+)/g)) tables.get(name)?.add(column);
}
for (const [, name, args] of sql.matchAll(/create (?:or replace )?function public\.(\w+)\(([^)]*)\)/g)) {
  functions.set(name, args.split(",").map((a) => a.trim().split(/\s+/)[0]).filter(Boolean));
}

// --- a pretend network -----------------------------------------------------------------------------------

const ME = "11111111-1111-4111-8111-111111111111", GROUP = "22222222-2222-4222-8222-222222222222";

async function backend(answer = () => undefined) {
  const requests = [];
  const client = createClient("https://test.supabase.co", "anon-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (url, init = {}) => {
        url = new URL(url);
        const headers = new Headers(init.headers);
        const request = { url, path: url.pathname, method: init.method ?? "GET", headers, body: typeof init.body === "string" ? JSON.parse(init.body) : init.body };
        requests.push(request);
        const reply = answer(request);
        if (reply instanceof Response) return reply;
        const one = headers.get("accept")?.includes("vnd.pgrst.object");
        return Response.json(reply ?? (one ? { id: 1, created_at: "2026-01-01T00:00:00Z" } : []));
      },
    },
  });
  const b = new Backend(client, memoryKeystore());
  b.me = ME;
  const pair = await c.generatePair(), publicKey = c.buildPublicKeyset(pair.publicRaw);
  b.identity = { ...pair, publicKey, keyId: await c.keyIdOf(publicKey) };
  b.sendKeys.set(GROUP, { at: Date.now(), key: { epoch: 1, key: c.randomBytes(32) } });
  b.epochs.set(GROUP + ":1", c.randomBytes(32));
  return { b, requests, last: () => requests.at(-1) };
}

function check({ url, path, method, headers, body }) {
  assert.equal(headers.get("apikey"), "anon-key");
  const rpc = /^\/rest\/v1\/rpc\/(\w+)$/.exec(path)?.[1];
  if (rpc) {
    assert.ok(functions.has(rpc), `no function ${rpc}`);
    for (const arg of Object.keys(body ?? {})) assert.ok(functions.get(rpc).includes(arg), `${rpc} has no argument ${arg}`);
    return "rpc " + rpc;
  }
  const table = /^\/rest\/v1\/(\w+)$/.exec(path)?.[1];
  assert.ok(tables.has(table), `no table ${table}`);
  const columns = tables.get(table);
  const used = Object.keys(body ?? {});
  for (const [k, v] of url.searchParams) {
    if (k === "select" || k === "on_conflict") used.push(...v.split(",").filter((x) => x !== "*"));
    else if (k === "order") used.push(v.split(".")[0]);
    else if (k === "columns") used.push(...v.split(",").map((x) => x.replaceAll('"', "")));
    else if (k !== "limit") used.push(k);
  }
  for (const x of used) assert.ok(columns.has(x), `${table} has no column ${x}`);
  return `${method} ${table}`;
}

test("the migrations were read", () => {
  assert.ok(tables.size > 12 && functions.size > 20);
  assert.ok(tables.get("messages").has("ciphertext") && tables.get("web_links").has("sealed"));
  assert.throws(() => check({ url: new URL("https://x/rest/v1/plans?nope=eq.1"), path: "/rest/v1/plans", method: "GET", headers: new Headers({ apikey: "anon-key" }) }), /no column nope/);
});

test("every request fits the database", async () => {
  const { b, requests } = await backend(({ path, headers }) => {
    if (path.endsWith("/publish_epoch")) return true;
    if (path.endsWith("/user_keys") && !headers.get("accept")?.includes("object")) return [{ user_id: ME, public_key: b.identity.publicKey, key_id: b.identity.keyId }];
    return undefined;
  });
  const m = b.draft(GROUP, { t: "text", text: "hi", mentions: [ME] });
  const calls = {
    "GET profiles": () => b.myProfile(), "POST profiles": () => b.saveProfile({ display_name: "A", username: "a_b", status_text: null, avatar_url: "https://x/y.jpg" }),
    "GET user_keys": () => b.keyOf(ME), "GET web_links": () => b.db.from("web_links").select("sealed").eq("id", "0123456789abcdef").maybeSingle(),
    "GET conversation_keys": () => b.epochKey(GROUP, 7), "rpc publish_epoch": () => b.resolveSendingKey(GROUP), "rpc key_shares_needed": () => b.shareHistory(),
    "GET messages": () => b.messages(GROUP, { before: 9 }), "POST messages": () => b.send(m), "rpc edit_message": () => b.edit({ ...m, id: 1 }, "yo", [ME]),
    "rpc delete_message_for_everyone": () => b.deleteForEveryone({ ...m, id: 1 }), "rpc message_receipts": () => b.receipts(GROUP, 1), "GET read_states": () => b.readStates(GROUP),
    "rpc mark_seen": () => b.markSeen(GROUP, 1, null), "GET reactions": () => b.reactions(GROUP, 1), "POST reactions": () => b.react(GROUP, 1, "🔥"),
    "GET poll_votes": () => b.votes(GROUP, 1), "POST poll_votes": () => b.vote(GROUP, 1, [0]), "GET message_pins": () => b.pins(GROUP),
    "rpc pin_message": () => b.setPinned(1, true), "rpc unpin_message": () => b.setPinned(1, false), "rpc my_conversations": () => b.conversations(), "rpc my_channels": () => b.conversations(),
    "rpc create_channel": () => b.createChannel(GROUP, "lunch", false), "rpc update_group_info": () => b.renameChannel(GROUP, "food"), "rpc delete_channel": () => b.deleteChannel(GROUP),
    "rpc group_member_profiles": () => b.members(GROUP), "GET profiles ": () => b.people(), "rpc search_people": () => b.searchPeople("ri"), "GET groups": () => b.group(GROUP),
    "rpc create_group": () => b.createGang("A", "groups"), "rpc gang_preview": () => b.gangPreview("K7P2QX"), "rpc join_group": () => b.joinGang("K7P2QX"),
    "rpc request_direct_chat": () => b.openDm(ME), "rpc respond_dm_request": () => b.respond(GROUP, true), "DELETE group_members": () => b.leave(GROUP),
    "PATCH group_members": () => b.mute(GROUP, null), "GET plans": () => b.plans(GROUP), "DELETE plans": () => b.deletePlan(GROUP),
    "POST plans": () => b.addPlan({ group_id: GROUP, kind: "lunch", title: "x", place: null, note: null, starts_at: "2026-01-01" }),
    "POST plan_rsvps": () => b.rsvp({ id: GROUP, group_id: GROUP }, "in"), "GET exams": () => b.exams(GROUP),
    "POST exams": () => b.addExam({ group_id: GROUP, subject: "OS", kind: "quiz", exam_date: "2026-01-01" }),
    "GET materials": () => b.notes(GROUP), "GET material_votes": () => b.notes(GROUP), "DELETE materials": () => b.deleteNote({ id: GROUP }),
    "POST materials": () => b.addNote({ group: GROUP, subject: "OS", title: "Unit 3", link: "https://x.co" }),
    "POST material_votes": () => b.voteNote({ id: GROUP, group_id: GROUP }, true), "DELETE material_votes": () => b.voteNote({ id: GROUP, group_id: GROUP }, false),
    "GET timetable_slots": () => b.classes([ME]), "DELETE timetable_slots": () => b.removeClass(GROUP),
    "POST timetable_slots": () => b.addClass({ day: 1, starts: "09:00", ends: "10:00", subject: "OS", room: null }),
    "GET zones": () => b.zones(), "DELETE zones": () => b.removeZone(GROUP), "POST zones": () => b.addZone({ group_id: GROUP, name: "Library", emoji: "local_library", lat: 1, lng: 2, radius_m: 60 }),
    "GET locations": () => b.myLocation(), "POST locations": () => b.shareLocation("zone", { zone: GROUP }), "rpc group_presence": () => b.presence(GROUP),
    "GET stickers": () => b.stickerRows(), "POST stickers": () => b.putSticker(c.randomBytes(32), "a".repeat(32), new Uint8Array(9)), "PATCH stickers": () => b.removeSticker("a".repeat(32)),
    "GET sticker_keys": () => b.stickerKey(), "rpc replace_sticker_key": () => b.db.rpc("replace_sticker_key", { p_old_key_id: "a", p_key_id: "b", p_wrapped_key: "c" }),
    "rpc username_available": () => b.usernameFree("a_b"), "rpc update_group_info ": () => b.updateGang(GROUP, { name: "A", icon: "pets", photo: new Blob(["x"]), noPhoto: true }),
    "rpc update_group_permissions": () => b.setPermissions(GROUP, { edit: "admins", message: "admins" }), "rpc set_member_role": () => b.setRole(GROUP, ME, "admin"),
    "GET key_backups": () => b.canRestore(), "GET key_backups ": () => b.restore("0".repeat(25)).catch(() => {}),
    "GET lunch_logs": () => b.lunchToday(), "POST lunch_logs": () => b.logLunch({ dish: "Rajma", place: "", icon: "set_meal" }),
    "GET plan_rsvps": () => b.upcoming([GROUP]), "POST profiles ": () => b.saveProfile({ college: "DTU", branch: "SE", year: 2, birthday: "2005-01-01" }), "POST materials ": () => b.addNote({ group: GROUP, exam: GROUP, subject: "OS", title: "Unit 3", link: "https://x.co" }),
    "GET calls": () => b.activeCalls(), "rpc start_call": () => b.startCall(GROUP, true), "rpc end_call": () => b.endCall(GROUP), "rpc mark_call_answered": () => b.markAnswered(GROUP),
  };
  for (const [name, call] of Object.entries(calls)) {
    requests.length = 0;
    await call();
    const made = requests.filter((r) => r.path.startsWith("/rest/")).map(check);
    assert.ok(made.includes(name.trim()), `${name}: ${made.join(", ")}`);
  }
});

test("sharing keys and starting a key send what the functions read", async () => {
  const other = await c.generatePair(), publicKey = c.buildPublicKeyset(other.publicRaw);
  const { b, requests } = await backend(({ path }) => (path.endsWith("key_shares_needed")
    ? [{ group_id: GROUP, epoch: 1, recipient_id: ME, recipient_key_id: "k", public_key: publicKey }] : undefined));
  await b.shareHistory();
  const sent = requests.find((r) => r.path.endsWith("share_epoch_keys"));
  check(sent);
  const [w] = sent.body.p_wraps;
  assert.deepEqual(Object.keys(w).sort(), ["epoch", "recipient_id", "recipient_key_id", "wrapped_key"]);
  for (const k of Object.keys(w)) assert.ok(tables.get("conversation_keys").has(k));
});

test("a message is one insert of ciphertext, never the text", async () => {
  const { b, last } = await backend();
  const sent = await b.send(b.draft(GROUP, { t: "text", text: "very secret" }));
  assert.equal(sent.id, 1);
  assert.equal(sent.state, "sent");
  assert.deepEqual(Object.keys(last().body).sort(), ["ciphertext", "client_id", "epoch", "group_id"]);
  assert.ok(!JSON.stringify(last().body).includes("secret"));
  assert.match(last().headers.get("prefer"), /return=representation/);
});

test("changing a reaction replaces it instead of adding one", async () => {
  const { b, last } = await backend();
  await b.react(GROUP, 1, null);
  assert.equal(last().url.searchParams.get("on_conflict"), "message_id,user_id");
  assert.match(last().headers.get("prefer"), /merge-duplicates/);
  assert.equal(last().body.ciphertext, null);
});

test("leaving and muting touch only my own membership", async () => {
  const { b, last } = await backend();
  for (const run of [() => b.leave(GROUP), () => b.mute(GROUP, "2099-01-01")]) {
    await run();
    assert.equal(last().url.searchParams.get("user_id"), "eq." + ME);
    assert.equal(last().url.searchParams.get("group_id"), "eq." + GROUP);
  }
});

test("errors from the server reach the screen; a duplicate send finds the first one", async () => {
  const fail = (body, status = 400) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const broken = await backend(() => fail({ message: "row-level security", code: "42501" }, 403));
  assert.equal(await rejects(broken.b.conversations()), "row-level security");
  assert.equal(await rejects(broken.b.send(broken.b.draft(GROUP, { t: "text", text: "x" }))), "row-level security");
  const twice = await backend(({ method }) => (method === "POST" ? fail({ message: "duplicate key", code: "23505" }, 409)
    : [{ id: 5, group_id: GROUP, kind: "text", deleted_at: "x", created_at: "2026-01-01" }]));
  assert.equal((await twice.b.send(twice.b.draft(GROUP, { t: "text", text: "x" }))).id, 5);
});

test("signing in, signing up and logging out", async () => {
  const user = { id: ME, aud: "authenticated", email: "a@b.co" };
  const jwt = [{ alg: "HS256" }, { sub: ME, exp: 4e9 }].map((x) => Buffer.from(JSON.stringify(x)).toString("base64url")).join(".") + ".x";
  const session = { access_token: jwt, refresh_token: "r", token_type: "bearer", expires_in: 3600, user };
  globalThis.location = { origin: "https://site.test", pathname: "/gng/" };
  let confirm = true, sealed = null;
  const { b, requests } = await backend(({ path, url }) => {
    if (path === "/auth/v1/signup") return confirm ? user : session;
    if (path === "/auth/v1/verify") return session;
    if (path.endsWith("/take_web_login")) return Response.json(sealed);
    if (path === "/auth/v1/token") return url.searchParams.get("grant_type") === "password" ? session : undefined;
    return undefined;
  });
  assert.equal(await b.signUp("a@b.co", "secret1"), false, "has to confirm the email first");
  assert.equal(requests[0].url.searchParams.get("redirect_to"), "https://site.test/gng/");
  confirm = false;
  assert.equal(await b.signUp("a@b.co", "secret1"), true);
  assert.equal(await b.signIn("a@b.co", "secret1"), ME);
  assert.deepEqual([requests.at(-1).body.email, requests.at(-1).body.password], ["a@b.co", "secret1"]);
  // By QR code: the token the phone passed on is what logs in.
  const link = await b.startLink("login"), key = await phoneKey();
  sealed = await c.wrap(c.b64(c.unb64(link.code.slice("gng://login/".length).replaceAll("-", "+").replaceAll("_", "/"))), c.utf8(JSON.stringify({ user: ME, token: "once", ...key })), `gng-login-v1|${link.id}`);
  requests.length = 0;
  assert.equal(await b.finishLogin(link), true);
  assert.equal(check(requests[0]), "rpc take_web_login");
  assert.deepEqual([requests[1].path, requests[1].body.token_hash, requests[1].body.type], ["/auth/v1/verify", "once", "email"]);
  await b.signOut();
  assert.equal(requests.at(-1).path, "/auth/v1/logout");
  assert.equal(requests.at(-1).url.searchParams.get("scope"), "local", "the phone stays signed in");
});

test("files go to the right places", async () => {
  const { b, requests } = await backend(({ path }) => (path.includes("/storage/") ? { Key: "x", Id: "y" } : undefined));
  const ref = await b.upload(GROUP, c.utf8("x"), "image/png");
  assert.equal(requests.at(-1).path, `/storage/v1/object/chat-media/${ref.path}`);
  assert.ok(ref.path.startsWith(GROUP + "/"), "the storage rules go by the chat's folder");
  assert.match(await b.uploadAvatar(new Blob(["x"])), new RegExp(`/storage/v1/object/public/avatars/${ME}/[\\w-]+\\.jpg$`));
  for (const bucket of ["chat-media", "avatars"]) assert.ok(sql.includes(`'${bucket}'`), bucket);
});

test("the clock for rooms", async () => {
  const { b, requests } = await backend(() => Date.now() + 5000);
  assert.ok(Math.abs(await b.clockOffset() - 5000) < 100);
  assert.equal(check(requests.at(-1)), "rpc server_time");
  assert.ok(sql.includes("'room:' || g.id || ':live'"), "the channel's name is the one the rules know");
});

test("live updates only ask for tables the database broadcasts", async () => {
  const { b } = await backend();
  const asked = [];
  b.db.channel = (name) => ({ name, on(type, filter) { asked.push(filter); return this; }, subscribe() { return this; } });
  b.start();
  const published = sql.match(/add table[\s\S]*?;/g).join(" ") + [...sql.matchAll(/foreach tbl in array array\[([^\]]*)\]/g)].map((x) => x[1]).join(" ");
  assert.equal(asked.length, 15);
  for (const { table, schema } of asked) {
    assert.equal(schema, "public");
    assert.match(published, new RegExp(`\\b${table}\\b`), `${table} isn't in the realtime publication`);
  }
  assert.ok(!asked.some((x) => x.table === "exams"), "asking for a table that isn't broadcast would break the whole channel");
});
