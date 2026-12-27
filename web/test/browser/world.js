// In the page, before the app: a made-up project with accounts and friends, on the demo's in-memory server.
// It survives reloads (in sessionStorage), like a real server would.
import { DemoServer } from "../../js/demo.js";
import { Backend } from "../../js/backend.js";
import { browserKeystore } from "../../js/keystore.js";
import * as people from "../people.mjs";

const saved = JSON.parse(sessionStorage.getItem("world") ?? "null");
const server = new DemoServer();
if (saved) Object.assign(server, { tables: saved.tables, nextId: saved.nextId });
const accounts = saved?.accounts ?? [];
const client = server.client(saved?.signedIn ?? null);
addEventListener("pagehide", () => sessionStorage.setItem("world", JSON.stringify({ tables: server.tables, nextId: server.nextId, accounts, signedIn: client.userId })));

const session = () => (client.userId ? { user: { id: client.userId } } : null);
client.auth = {
  getSession: async () => ({ data: { session: session() } }),
  async signInWithPassword({ email, password }) {
    const a = accounts.find((x) => x.email === email && x.password === password);
    if (!a) return { data: null, error: { message: "Invalid login credentials" } };
    client.userId = a.id;
    return { data: { session: session() }, error: null };
  },
  async signUp({ email, password }) {
    const id = crypto.randomUUID();
    accounts.push({ id, email, password });
    if (T.confirmEmails) return { data: { session: null }, error: null };
    client.userId = id;
    return { data: { session: session() }, error: null };
  },
  async verifyOtp({ token_hash, type }) {
    const id = type === "email" && T.tokens.get(token_hash);
    if (!id) return { data: null, error: { message: "Email link is invalid or has expired" } };
    T.tokens.delete(token_hash);
    client.userId = id;
    return { data: { session: session() }, error: null };
  },
  async signOut() { client.userId = null; return { error: null }; },
};

const friends = new Map();
globalThis.T = {
  tokens: new Map(), // what the web-login function gave out: token -> account
  server, client, accounts, people, Backend, browserKeystore,
  /** Me (me@x.co / secret1), Asha and Bilal; a gang and a direct chat. */
  async seed({ signedIn = true, phone = false, messages = 0, chats = true } = {}) {
    const me = await people.person(server, "Me Myself", "me-id");
    Object.assign(server.table("profiles")[0], { username: "myself" });
    accounts.push({ id: "me-id", email: "me@x.co", password: "secret1" });
    let key;
    if (phone) {
      key = await people.phoneKey();
      server.write("user_keys", { public_key: key.publicKey, key_id: key.keyId }, me.me);
      sessionStorage.setItem("phone", JSON.stringify({ publicKey: key.publicKey, privateKeyset: key.privateKeyset }));
    } else {
      me.keystore = browserKeystore;
      await me.unlock();
    }
    const asha = await T.friend("Asha Rao"), bilal = await T.friend("Bilal Khan");
    if (chats) {
      const g = await asha.createGang("Chai Club", "coffee");
      await me.joinGang(g.invite_code);
      await bilal.joinGang(g.invite_code);
      for (let i = 1; i <= messages; i++) await people.say(asha, g, `note ${i}`);
      await people.say(asha, g, "welcome everyone");
      const dm = await bilal.openDm(me.me);
      await people.say(bilal, dm, "hey there");
    }
    if (signedIn) client.userId = "me-id";
  },
  /** Someone else, by name. Their key is kept in this browser too, so they're the same person after a reload. */
  async friend(name) {
    if (friends.has(name)) return friends.get(name);
    const old = server.table("profiles").find((p) => p.display_name === name);
    const b = await people.person(server, name, old?.id);
    Object.assign(server.table("profiles").find((p) => p.id === b.me), { username: name.split(" ")[0].toLowerCase() });
    b.keystore = browserKeystore;
    await b.unlock();
    friends.set(name, b);
    return b;
  },
  find: (name) => server.table("profiles").find((p) => p.display_name.startsWith(name)),
  chat(name) { return server.table("groups").find((g) => (g.kind === "dm" ? g.dm_key.includes(T.find(name)?.id) && g.dm_key.includes("me-id") : g.name === name)); },
  async says(who, content, chat) {
    const b = await T.friend(T.find(who).display_name);
    return (await people.say(b, T.chat(chat), content)).id;
  },
  /** What a friend sees in a chat. */
  async seenBy(who, chat) { return people.texts(await T.friend(T.find(who).display_name), T.chat(chat)); },
  /** Makes the next write to [table] fail, as if offline. */
  failOnce(table) {
    const write = server.write;
    server.write = function (t, ...rest) { if (t !== table) return write.call(server, t, ...rest); server.write = write; throw { message: "Failed to fetch" }; };
  },
  hide(hidden) { Object.defineProperty(document, "hidden", { value: hidden, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); },
};
