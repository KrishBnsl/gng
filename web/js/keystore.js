// Where this browser keeps its encryption key: IndexedDB, as a CryptoKey that can be used but not read out.
import { importPrivate } from "./crypto.js";

function db() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open("gng", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("identity");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function run(mode, action) {
  const d = await db();
  try {
    return await new Promise((resolve, reject) => {
      const tx = d.transaction("identity", mode);
      const request = action(tx.objectStore("identity"));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {
    d.close();
  }
}
async function get(userId) {
  const saved = await run("readonly", (s) => s.get(userId));
  if (!saved?.locked) return saved;
  const { locked, iv, lock, ...identity } = saved;
  const raw = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, lock, locked));
  return { ...identity, privateKey: await importPrivate(raw) };
}
/**
 * [privateRaw]: the private half of [identity]. Safari says it has stored an X25519 key, but gives back null (still so in
 * 26.5). There it's kept locked with an AES key instead, which Safari does store and which can't be read out either.
 */
async function set(userId, identity, privateRaw) {
  await run("readwrite", (s) => s.put(identity, userId));
  if ((await get(userId))?.privateKey) return;
  const { privateKey, ...rest } = identity, iv = crypto.getRandomValues(new Uint8Array(12));
  const lock = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const locked = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, lock, privateRaw);
  await run("readwrite", (s) => s.put({ ...rest, locked, iv, lock }, userId));
  if (!(await get(userId))?.privateKey) throw new Error("This browser couldn't save your key. Try another browser.");
}
export const browserKeystore = {
  get, set,
  remove: (userId) => run("readwrite", (s) => s.delete(userId)),
};
export function memoryKeystore() {
  const m = new Map();
  return { get: async (k) => m.get(k), set: async (k, v) => void m.set(k, v), remove: async (k) => void m.delete(k) };
}
