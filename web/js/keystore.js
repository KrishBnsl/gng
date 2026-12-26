// Where this browser keeps its encryption key: IndexedDB, as a CryptoKey that can be used but not read out.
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
export const browserKeystore = {
  get: (userId) => run("readonly", (s) => s.get(userId)),
  set: (userId, identity) => run("readwrite", (s) => s.put(identity, userId)),
  remove: (userId) => run("readwrite", (s) => s.delete(userId)),
};
export function memoryKeystore() {
  const m = new Map();
  return { get: async (k) => m.get(k), set: async (k, v) => void m.set(k, v), remove: async (k) => void m.delete(k) };
}
