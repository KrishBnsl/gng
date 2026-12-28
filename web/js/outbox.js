// What I've sent that the server doesn't have yet. It belongs to the app, not to the open chat: leaving a chat or
// reloading the page mustn't lose a message, or hide that it never went out.

export class Outbox {
  /** [show] is told about every change; [sent] gets what arrived; [wrong] what went wrong. */
  constructor(be, { show, sent, wrong }, store = globalThis.sessionStorage) {
    Object.assign(this, { be, show, sent, wrong, store, key: `gng:unsent:${be.me}`, all: new Map(), lanes: new Map() });
    try {
      // From before a reload. Whether those were still on their way isn't known, but sending one twice can't happen: the server knows them by clientId.
      for (const m of JSON.parse(store?.getItem(this.key) ?? "[]")) this.all.set(m.clientId, { ...m, at: new Date(m.at), state: "failed" });
    } catch { /* nothing kept */ }
  }
  /** For one chat, oldest first. */
  of(group) { return [...this.all.values()].filter((m) => m.groupId === group); }
  get size() { return this.all.size; }
  keep() { try { this.store?.setItem(this.key, JSON.stringify([...this.all.values()])); } catch { /* full, or not allowed: then only until a reload */ } }
  put(m, change) {
    const now = { ...m, ...change };
    this.all.set(m.clientId, now);
    this.keep();
    this.show(now);
    return now;
  }
  /** In order within a chat, even when written quickly. */
  deliver(m) {
    this.put(m, { state: "sending" });
    const lane = (this.lanes.get(m.groupId) ?? Promise.resolve()).then(async () => {
      if (!this.all.has(m.clientId)) return; // deleted while it waited
      try {
        const sent = await this.be.send(m);
        this.all.delete(m.clientId);
        this.keep();
        this.show(sent);
        this.sent(sent);
      } catch (e) {
        console.error(e);
        if (!this.all.has(m.clientId)) return; // it did arrive, or it was deleted
        this.put(m, { state: "failed" });
        this.wrong(e);
      }
    });
    this.lanes.set(m.groupId, lane);
    return lane;
  }
  /** The server sent it back to me, so it has it. */
  arrived(clientId) { if (this.all.delete(clientId)) this.keep(); }
  discard(m) { this.all.delete(m.clientId); this.keep(); }
  forget() { this.all.clear(); this.store?.removeItem(this.key); }
}
