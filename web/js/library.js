// Your stickers and the GIFs you've sent from files, kept in this browser (IndexedDB), newest first.
// Stickers also follow your account, encrypted, to your phone and other browsers (see syncStickers).
// Logging out clears them here.
import { hex, sha256 } from "./crypto.js";

const open = () => new Promise((ok, no) => {
  const r = indexedDB.open("gng-library", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("items", { keyPath: ["user", "id"] });
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
async function run(mode, action) {
  const db = await open();
  try {
    return await new Promise((ok, no) => {
      const tx = db.transaction("items", mode), r = action(tx.objectStore("items"));
      tx.oncomplete = () => ok(r?.result);
      tx.onerror = tx.onabort = () => no(tx.error);
    });
  } finally {
    db.close();
  }
}
const mine = (user) => IDBKeyRange.bound([user, ""], [user, "\uffff"]);
/** The phone names its sticker files the same way. */
const nameOf = async (bytes) => hex(await sha256(bytes)).slice(0, 24);
const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());

/** [kind] is "sticker" or "gif" (or "gone": a removed sticker the server hasn't heard about yet). */
export async function saved(user, kind) { return (await run("readonly", (s) => s.getAll(mine(user)))).filter((x) => x.kind === kind).sort((a, b) => b.at - a.at); }
/** Keeping something again moves it to the front. */
export async function keep(user, kind, blob, at = Date.now()) {
  const name = await nameOf(await bytesOf(blob));
  await run("readwrite", (s) => { s.delete([user, "gone" + name]); return s.put({ user, id: kind + name, name, kind, blob, at }); });
}
/** The saved item with this name (the start of its SHA-256), if there is one. */
export const find = (user, kind, name) => run("readonly", (s) => s.get([user, kind + name]));
export const forget = (user, item) => run("readwrite", (s) => {
  if (item.kind === "sticker") s.put({ user, id: "gone" + item.name, name: item.name, kind: "gone", at: Date.now() });
  return s.delete([user, item.id]);
});
export const clear = (user) => run("readwrite", (s) => s.delete(mine(user)));

/**
 * What has to happen for this device and the server to agree (core/StickerMerge.kt does the same on the phone).
 * [local]: id -> when it was added here. [remote]: {id, updated_at, deleted_at} rows. [removed]: ids removed here.
 * Whichever happened last wins: adding a sticker again after removing it elsewhere brings it back.
 */
export function syncPlan(local, remote, removed) {
  const plan = { upload: [], download: [], drop: [], remove: [] }, there = new Set();
  for (const r of remote) {
    there.add(r.id);
    if (r.deleted_at) { if (local.has(r.id)) plan[local.get(r.id) > Date.parse(r.deleted_at) ? "upload" : "drop"].push(r.id); }
    else if (removed.has(r.id)) plan.remove.push(r.id);
    else if (!local.has(r.id)) plan.download.push(r.id);
  }
  for (const id of local.keys()) if (!there.has(id)) plan.upload.push(id);
  return plan;
}

let turn = Promise.resolve();
/** Brings stickers in line with the account's. True if something changed here. One at a time. */
export function syncStickers(be, user) { return (turn = turn.catch(() => {}).then(() => sync(be, user))); }
async function sync(be, user) {
  const key = await be.stickerKey();
  const byId = async (items) => new Map(await Promise.all(items.map(async (x) => [await be.stickerId(key, x.name), x])));
  const [stickers, gone, remote] = await Promise.all([saved(user, "sticker").then(byId), saved(user, "gone").then(byId), be.stickerRows()]);
  const plan = syncPlan(new Map([...stickers].map(([id, x]) => [id, x.at])), remote, gone);
  for (const id of plan.remove) await be.removeSticker(id);
  for (const x of gone.values()) await run("readwrite", (s) => s.delete([user, x.id]));
  for (const id of plan.drop) await run("readwrite", (s) => s.delete([user, stickers.get(id).id]));
  for (const id of plan.upload) await be.putSticker(key, id, await bytesOf(stickers.get(id).blob));
  let added = 0;
  for (const id of plan.download) {
    try {
      const bytes = await be.getSticker(key, id);
      if (await be.stickerId(key, await nameOf(bytes)) !== id) throw new Error("not the sticker it says it is");
      const type = bytes[0] === 0x89 ? "image/png" : "image/webp";
      await keep(user, "sticker", new Blob([bytes], { type }), Date.parse(remote.find((r) => r.id === id).updated_at));
      added++;
    } catch (e) { console.warn("sticker:", e.message); } // the others can still come
  }
  return added + plan.drop.length > 0;
}
