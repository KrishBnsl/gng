// Made-up people on the in-memory server, using the real data layer and encryption.
import { Backend } from "../js/backend.js";
import * as c from "../js/crypto.js";
import { DemoServer } from "../js/demo.js";
import { memoryKeystore } from "../js/keystore.js";

/** Signed in, but without a key until unlock(). */
export async function person(server, name, id = crypto.randomUUID()) {
  if (!server.table("profiles").some((p) => p.id === id)) server.write("profiles", { id, display_name: name, username: name }, id);
  const b = new Backend(server.client(id), memoryKeystore());
  await b.session();
  return b;
}
export async function gangOf(...names) {
  const server = new DemoServer();
  const people = [];
  for (const n of names) { const p = await person(server, n); await p.unlock(); people.push(p); }
  const g = await people[0].createGang("Gang", "groups");
  for (const p of people.slice(1)) await p.joinGang(g.invite_code);
  return { server, people, g };
}
export const text = (t) => ({ t: "text", text: t });
export const say = (b, g, t) => b.send(b.draft(g.id, typeof t === "string" ? text(t) : t));
export const texts = async (b, g) => (await b.messages(g.id)).filter((m) => m.kind === "text").map((m) => m.payload.text ?? m.payload.t);
export const rejects = (promise) => promise.then(() => { throw new Error("should have failed"); }, (e) => e.message);

/** A phone's key, which unlike a browser's can be exported. */
export async function phoneKey() {
  const pair = await crypto.subtle.generateKey("X25519", true, ["deriveBits"]);
  const privateRaw = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).slice(-32);
  const publicRaw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const publicKey = c.buildPublicKeyset(publicRaw);
  return { privateKey: pair.privateKey, publicRaw, publicKey, keyId: await c.keyIdOf(publicKey), privateKeyset: privateKeyset(privateRaw, publicRaw) };
}
/** What the phone does after scanning a browser's code (E2ee.linkBrowser). */
export async function phoneLinks(server, userId, key, code, context = "gng-link-v1") {
  const scanned = c.b64(c.unb64(code.replace("gng://link/", "").replaceAll("-", "+").replaceAll("_", "/")));
  const id = await c.keyIdOf(scanned);
  const secret = c.utf8(JSON.stringify({ publicKey: key.publicKey, privateKeyset: key.privateKeyset }));
  server.write("web_links", { id, sealed: await c.wrap(scanned, secret, `${context}|${userId}|${id}`) }, userId);
}
/** What the phone does after scanning the code of a browser that isn't logged in (E2ee.logInBrowser). [token]: from the web-login function. */
export async function phoneLogsIn(server, userId, key, code, token) {
  const scanned = c.b64(c.unb64(code.replace("gng://login/", "").replaceAll("-", "+").replaceAll("_", "/")));
  const id = await c.keyIdOf(scanned);
  const secret = c.utf8(JSON.stringify({ user: userId, token, publicKey: key.publicKey, privateKeyset: key.privateKeyset }));
  server.write("web_logins", { id, sealed: await c.wrap(scanned, secret, `gng-login-v1|${id}`) }, userId);
}
/** A private Tink keyset, laid out the way the app serializes it. */
export function privateKeyset(priv, pub, type = "HpkePrivateKey") {
  const len = (n) => (n < 128 ? [n] : [128 | (n & 127), n >> 7]);
  const field = (n, b) => c.concat(new Uint8Array([(n << 3) | 2, ...len(b.length)]), b);
  const int = (n, v) => new Uint8Array([n << 3, v]);
  const pubMsg = c.concat(field(2, c.concat(int(1, 1), int(2, 1), int(3, 2))), field(3, pub));
  const data = c.concat(field(1, c.utf8("type.googleapis.com/google.crypto.tink." + type)), field(2, c.concat(field(2, pubMsg), field(3, priv))), int(3, 2));
  const key = c.concat(field(1, data), int(2, 1), int(3, 9), int(4, 3));
  return c.b64(c.concat(int(1, 9), field(2, key)));
}
