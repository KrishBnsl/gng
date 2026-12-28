// Nothing I wrote gets lost, photos side by side, and settling up with someone who left.
import assert from "node:assert/strict";
import { inBrowser } from "./driver.mjs";

const C = "Chai Club";

inBrowser("a message that failed is still there after going to another chat, and after a reload", async (p) => {
  p.expect(/Failed to fetch/);
  await p.start(C);
  await p.run(() => T.failOnce("messages"));
  await p.write("don't lose me"); await p.see(".when", "Not sent");
  await p.open("Bilal Khan"); await p.gone(".bubble", "don't lose me");
  await p.open(C); await p.see(".bubble", "don't lose me"); await p.see(".when", "Not sent");
  await p.reload(); await p.see(".bubble", "don't lose me"); await p.see(".when", "Not sent");
  await p.click(".failed button", "Try again"); await p.see(".when", "Sent");
  assert.equal((await p.texts(".bubble.mine")).length, 1);
  await p.reload(); await p.see(".bubble", "don't lose me"); await p.gone(".failed");
});

inBrowser("leaving the chat while something is being sent doesn't hide that it failed", async (p) => {
  p.expect(/Failed to fetch/);
  await p.start(C);
  await p.run(() => { const w = T.client.from; T.client.from = function (t) { const q = w.call(T.client, t); if (t !== "messages") return q; const then = q.then.bind(q); q.then = (ok, no) => (q.action === "insert" ? new Promise((r) => { globalThis.fail = () => r({ data: null, error: { message: "Failed to fetch" } }); }).then(ok, no) : then(ok, no)); return q; }; });
  await p.write("on its way"); await p.see(".when", "Sending");
  await p.open("Bilal Khan"); await p.until(() => !!globalThis.fail); await p.run(() => fail()); await p.see("#toast", "offline");
  await p.open(C); await p.see(".when", "Not sent"); await p.see(".bubble", "on its way");
});

inBrowser("an edit that couldn't be saved goes back into the box, also from another chat", async (p) => {
  p.expect(/Failed to fetch/);
  await p.start(C); await p.write("teh plan"); await p.see(".when", "Sent");
  await p.type("half a thought", ".composer textarea");
  const down = (on) => p.run((on) => { globalThis.rpc ??= T.client.rpc; T.client.rpc = !on ? globalThis.rpc : function (n, a) { return n === "edit_message" ? new Promise((r) => { setTimeout(() => r({ data: null, error: { message: "Failed to fetch" } }), 300); }) : globalThis.rpc.call(T.client, n, a); }; }, on);
  const edit = async () => { await p.run(() => { [...document.querySelectorAll(".bubble.mine")].at(-1).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 500, clientY: 300 })); }); await p.click(".menu button", "Edit"); await p.see(".context", "Editing"); };
  const box = () => p.run(() => document.querySelector(".composer textarea").value);
  await down(true); await edit(); await p.fill(".composer textarea", "the plan"); await p.key("Enter");
  await p.see("#toast", "offline"); await p.see(".context", "Editing"); assert.equal(await box(), "the plan");
  // Gone to another chat before it failed.
  await p.key("Enter"); await p.open("Bilal Khan"); await p.see("#toast", "offline");
  await p.open(C); await p.see(".context", "Editing"); assert.equal(await box(), "the plan");
  await down(false); await p.run(() => document.querySelector(".composer textarea").focus()); await p.key("Enter");
  await p.see(".bubble.mine", "the plan"); await p.see(".when", "Edited"); assert.equal(await box(), "half a thought", "what was in the box before");
});

inBrowser("a file that couldn't be uploaded waits to be tried again", async (p) => {
  p.expect(/Failed to fetch/);
  await p.start(C);
  await p.run(() => { const b = T.client.storage.from; T.client.storage.from = (n) => { const x = b(n); return { ...x, upload: (...a) => { if (globalThis.up) return x.upload(...a); return Promise.resolve({ data: null, error: { message: "Failed to fetch" } }); } }; }; });
  await p.run(() => { const d = new DataTransfer(); d.items.add(new File(["hello"], "notes.txt", { type: "text/plain" })); const i = document.querySelector(".composer input[type=file]"); i.files = d.files; i.dispatchEvent(new Event("change")); });
  await p.see(".stuck", "notes.txt wasn't sent");
  await p.open("Bilal Khan"); await p.gone(".stuck"); await p.open(C); await p.see(".stuck", "notes.txt wasn't sent");
  await p.run(() => { globalThis.up = true; }); await p.click(".stuck button", "Try again"); await p.see(".bubble.mine", "notes.txt"); await p.gone(".stuck");
});

inBrowser("photos: the buttons, the arrow keys and a swipe go to the others", async (p) => {
  await p.start(C);
  await p.run(async (c) => {
    const b = await T.friend("Asha Rao"), g = T.chat(c).id;
    for (const [i, colour] of ["red", "green", "blue"].entries()) {
      const x = Object.assign(document.createElement("canvas"), { width: 300, height: 200 }), d = x.getContext("2d"); d.fillStyle = colour; d.fillRect(0, 0, 300, 200);
      const blob = await new Promise((r) => x.toBlob(r)), media = await b.upload(g, new Uint8Array(await blob.arrayBuffer()), "image/png", { w: 300, h: 200, name: `p${i}` });
      await b.send(b.draft(g, { t: "image", media }));
    }
  }, C);
  await p.until(() => document.querySelectorAll(".bubble .photo").length === 3);
  await p.run(() => { document.querySelectorAll(".bubble .photo")[1].click(); });
  const colour = () => p.until(async () => { const i = document.querySelector(".zoom img"); if (!i?.src.startsWith("blob:")) return false; await i.decode(); const x = document.createElement("canvas").getContext("2d"); x.drawImage(i, 0, 0); const [r, g, b] = x.getImageData(5, 5, 1, 1).data; return r > 200 ? "red" : g > 100 ? "green" : b > 200 ? "blue" : false; });
  await p.see(".zoom-bar .count", "2 of 3"); assert.equal(await colour(), "green");
  await p.click("[aria-label='Next photo']"); await p.see(".zoom-bar .count", "3 of 3"); assert.equal(await colour(), "blue");
  assert.ok(await p.run(() => document.querySelector("[aria-label='Next photo']").disabled));
  await p.run(() => { const z = document.querySelector(".zoom"); z.focus(); for (let i = 0; i < 2; i++) document.querySelector(".zoom").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true })); });
  await p.see(".zoom-bar .count", "1 of 3"); assert.equal(await colour(), "red");
  const drag = (from, to) => p.run(([a, b]) => { const z = document.querySelector(".zoom"), at = (t, x) => z.dispatchEvent(new PointerEvent(t, { pointerId: 1, clientX: x, clientY: 300, bubbles: true })); z.setPointerCapture = () => {}; at("pointerdown", a); at("pointermove", (a + b) / 2); at("pointermove", b); at("pointerup", b); }, [from, to]);
  await drag(600, 400); await p.see(".zoom-bar .count", "2 of 3");
  await drag(400, 430); await p.see(".zoom-bar .count", "2 of 3");
  await p.click("[aria-label='Zoom in']"); await drag(600, 300); await p.see(".zoom-bar .count", "2 of 3"); // looking around in it
});

inBrowser("photos far apart in the chat: the ones that aren't loaded are found too", async (p) => {
  p.expect(/Not found/); // the made-up server forgets files when the page is reloaded
  await p.start(C);
  await p.run(async (c) => {
    const b = await T.friend("Asha Rao"), g = T.chat(c).id;
    const photo = async () => { const x = Object.assign(document.createElement("canvas"), { width: 300, height: 200 }); x.getContext("2d").fillRect(0, 0, 300, 200); const media = await b.upload(g, new Uint8Array(await (await new Promise((r) => x.toBlob(r))).arrayBuffer()), "image/png", { w: 300, h: 200 }); await b.send(b.draft(g, { t: "image", media })); };
    for (const texts of [70, 250, 0]) { await photo(); for (let i = 0; i < texts; i++) await b.send(b.draft(g, { t: "text", text: "m" + i })); }
  }, C);
  await p.reload(); await p.see(".bubble .photo"); await p.still();
  assert.equal(await p.run(() => document.querySelectorAll(".bubble .photo").length), 1, "just the last one is loaded");
  await p.run(() => { document.querySelector(".bubble .photo").click(); });
  await p.see(".zoom-bar .count", "3 of 3");
  await p.click("[aria-label='Previous photo']"); await p.click("[aria-label='Previous photo']"); await p.see(".zoom-bar .count", "1 of 3");
  assert.ok(await p.run(() => document.querySelector("[aria-label='Previous photo']").disabled));
  await p.click(".sheet.wide [aria-label=Close]"); await p.gone(".sheet.wide");
  assert.equal(await p.run(() => document.querySelectorAll(".bubble .photo").length), 1, "and the chat is where it was");
});

inBrowser("settling up with someone who left the gang", async (p) => {
  await p.start(C);
  await p.run(async (c) => {
    const g = T.chat(c), bilal = T.find("Bilal").id, me = "me-id", asha = await T.friend("Asha Rao");
    await asha.addExpense(g.id, { title: "Lunch", amount: 20000, paidBy: me, shares: { [me]: 10000, [bilal]: 10000 } });
    await asha.removeMember(g.id, bilal);
  }, C);
  await p.tool("Plans"); await p.click(".panel .money");
  await p.see(".sheet .owes", "Bilal owes you ₹100Bilal left");
  await p.click(".sheet .owes button", "Paid"); await p.click(".sheet .danger", "Mark as paid"); await p.see(".sheet .note", "Everyone's square");
});
