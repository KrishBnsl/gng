// Removing someone from a gang, coming back, and blocking.
import assert from "node:assert/strict";
import { inBrowser } from "./driver.mjs";

const C = "Chai Club";
const member = (p, name) => p.run((c, n) => T.server.table("group_members").some((m) => m.group_id === T.chat(c).id && m.user_id === T.find(n).id), C, name);
const lines = (p) => p.run((c) => T.server.table("messages").filter((m) => m.group_id === T.server.table("groups").find((g) => g.name === c).id && m.kind === "system").map((m) => m.body), C);
const asAdmin = async (p) => { await p.start(); await p.run((c) => { T.server.table("group_members").find((m) => m.group_id === T.chat(c).id && m.user_id === "me-id").role = "admin"; }, C); await p.open(C); await p.click(".chat-title"); await p.see(".about.shown"); await p.still(); };
const dayLater = (p) => p.run(() => { for (const r of T.server.table("group_removals")) r.removed_at = new Date(Date.now() - 25 * 3600_000).toISOString(); });

inBrowser("an admin removes someone, and later lets them back in", async (p) => {
  await asAdmin(p);
  await p.click("[aria-label='Options for Bilal Khan']"); await p.click(".menu button", "Remove from gang");
  await p.see(".sheet", "After 24 hours they can ask to come back"); await p.click(".sheet .danger", "Remove");
  await p.gone(".about-person", "Bilal"); await p.see(".messages", "removed Bilal Khan");
  assert.equal(await member(p, "Bilal"), false);
  assert.match(await p.run(async (c) => { const b = await T.friend("Bilal Khan"), code = T.chat(c).invite_code; return Promise.all([b.joinGang(code), b.askToRejoin(code)].map((x) => x.then(() => "fine", (e) => e.message))).then(String); }, C), /You were removed.*can't ask yet/);

  await dayLater(p);
  const ask = () => p.run(async (c) => { await (await T.friend("Bilal Khan")).askToRejoin(T.chat(c).invite_code); }, C);
  await ask();
  await p.see(".about-requests", "Bilal KhanWants to come back");
  await p.click(".about-requests button", "No"); await p.gone(".about-requests");
  assert.equal(await member(p, "Bilal"), false);
  await dayLater(p); await ask();
  await p.click(".about-requests button", "Let in"); await p.see(".about-person", "Bilal"); await p.gone(".about-requests");
  assert.equal(await member(p, "Bilal"), true);
  assert.equal((await lines(p)).filter((l) => /let Bilal Khan back in/.test(l)).length, 1);
});

inBrowser("being removed: the chat closes and says why, and the invite asks instead of joining", async (p) => {
  await p.start(C);
  const code = await p.run((c) => T.chat(c).invite_code, C);
  await p.click(".chat-title"); await p.see(".about.shown"); await p.still();
  await p.gone(".about-requests");
  await p.run(async (c) => { await (await T.friend("Asha Rao")).removeMember(T.chat(c).id, "me-id"); }, C);
  await p.see("#toast", "You were removed from Chai Club"); await p.gone(".composer"); await p.gone(".chat-row", C);
  await p.click("[aria-label='New chat']"); await p.click(".menu button", "Join with a code"); await p.type(code, ".sheet input"); await p.click(".sheet .primary", "Continue");
  await p.see(".sheet", "You can ask to come back in 24 hours"); await p.gone(".sheet button", "Ask to come back"); await p.click(".sheet button", "OK");
});

inBrowser("blocking closes the DM and nothing else, and can be undone", async (p) => {
  p.expect(/This can't be sent/);
  await p.start("Bilal Khan");
  await p.see(".composer textarea");
  await p.click(".chat-title"); await p.see(".about.shown"); await p.still();
  await p.click(".about-button[aria-label^='Block']"); await p.see(".sheet", "Bilal isn't told"); await p.click(".sheet .danger", "Block");
  await p.see(".composer", "You blocked Bilal."); await p.gone(".composer textarea");
  assert.equal(await p.run(async () => { const b = await T.friend("Bilal Khan"); return b.send(b.draft(T.chat("Bilal Khan").id, { t: "text", text: "psst" })).then(() => "sent", (e) => e.message); }), "This can't be sent");
  assert.deepEqual(await p.run(async () => (await T.friend("Bilal Khan")).blocks()), [], "he isn't told");
  await p.run(async (c) => { await T.says("Bilal", "still here", c); }, C);
  await p.open(C); await p.see(".messages", "still here"); await p.see(".composer textarea");
  await p.click(".row .face"); await p.see(".sheet", "You blocked them"); await p.gone(".sheet button", "Message"); await p.click(".sheet button", "Unblock");
  await p.open("Bilal Khan"); await p.see(".composer textarea");
  await p.run(async () => { await T.says("Bilal", "hello again", "Bilal Khan"); }); await p.see(".messages", "hello again");
});

inBrowser("blocking a message request takes it away; the list in Settings has everyone I blocked", async (p) => {
  await p.start();
  await p.run(() => { Object.assign(T.chat("Bilal Khan"), { dm_status: "pending", requested_by: T.find("Bilal").id }); T.hide(true); T.hide(false); });
  await p.see(".chat-list h2", "Message requests"); await p.open("Bilal Khan");
  await p.click(".request button", "Block"); await p.click(".sheet .danger", "Block");
  await p.gone(".chat-row", "Bilal Khan");
  await p.click(".my-button"); await p.click(".sheet .list-item", "Blocked people");
  await p.see(".sheet .answer-row", "Bilal Khan"); await p.click(".sheet .answer-row button", "Unblock"); await p.see(".sheet", "Nobody.");
});
