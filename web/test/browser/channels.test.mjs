import assert from "node:assert/strict";
import { inBrowser } from "./driver.mjs";

const C = "Chai Club";
/** Asha (the gang's admin) makes a channel, and maybe says something in it. */
const make = (p, name, says) => p.run(async (c, n, t) => { const a = await T.friend("Asha Rao"), ch = await a.createChannel(T.chat(c).id, n, false); if (t) await T.people.say(a, ch, t); return ch.id; }, C, name, says);
const post = (p, id, text, who = "Asha Rao") => p.run(async (i, t, w) => { await T.people.say(await T.friend(w), { id: i }, t); }, id, text, who);

inBrowser("every gang has announcements: everyone reads, only admins write", async (p) => {
  await p.start(C);
  assert.deepEqual(await p.texts(".channel span"), ["General", "Announcements"]);
  await p.see(".channel[aria-current=page]", "General");
  const news = await p.run((c) => T.server.table("groups").find((g) => g.parent_id === T.chat(c).id && g.announcements).id, C);
  await post(p, news, "mess is closed on Sunday");
  await p.see(".channel .badge", "1");
  await p.see(".channel small", "Asha: mess is closed on Sunday");
  await p.click(".channel", "Announcements");
  await p.see(".bubble", "mess is closed on Sunday");
  await p.see(".chat-title", "Chai Club · 3 members");
  await p.see(".composer .note", "Only admins can post announcements");
  await p.gone("[aria-label=Call]");
  await p.gone(".channel .badge");
});

inBrowser("topic channels: making one, writing in it, and its unread messages count on the gang", async (p) => {
  await p.start(C);
  await p.click("[aria-label='New channel']");
  await p.gone(".sheet .switch"); // only admins can keep others from posting
  await p.fill(".sheet input[type=text]", "#lunch"); await p.click(".sheet .primary", "Make channel");
  await p.see(".chat-title", "#lunch");
  await p.see(".event", "Me Myself made this channel");
  await p.write("rajma today?");
  await p.see(".when", "Sent");
  assert.equal(await p.run((c) => T.server.table("messages").filter((m) => m.group_id === T.chat(c).id && m.kind === "text").length, C), 1, "not in the gang's main chat");
  await p.see(".channel[aria-current] small", "You: rajma today?");
  const id = await p.run(() => T.server.table("groups").find((g) => g.name === "lunch").id);
  await p.open("Bilal Khan");
  await p.gone(".channel");
  const before = Number(await p.run((c) => $t(".chat-row", c).querySelector(".badge")?.textContent ?? 0, C));
  await post(p, id, "yes!!");
  await p.see(".chat-row", "#lunch · Asha: yes!!");
  assert.equal(Number(await p.run((c) => $t(".chat-row", c).querySelector(".badge").textContent, C)), before + 1);
  assert.equal(await p.run(() => document.title), `(${before + 1}) gng`);
  await p.open(C);
  await p.click(".channel", "#lunch");
  await p.see(".bubble", "yes!!");
  await p.reload();
  await p.see(".chat-title", "#lunch");
  await p.still(); await p.click("[aria-label='New channel']"); await p.fill(".sheet input[type=text]", "LUNCH"); await p.click(".sheet .primary");
  p.expect(/already a channel/);
  await p.see("#toast", "already a channel called that");
});

inBrowser("plans and notes are the gang's, whichever channel you're in", async (p) => {
  await p.start(C);
  await make(p, "trips");
  await p.click(".channel", "#trips");
  await p.tool("Plans and exams"); await p.click(".kinds button", "Outing");
  await p.fill(".sheet [name=title]", "Murthal?"); await p.click(".sheet .primary");
  await p.see(".plan", "Murthal?");
  assert.ok(await p.run((c) => T.server.table("plans")[0].group_id === T.chat(c).id, C));
  await p.click(".channel", "General");
  await p.see(".plan", "Murthal?");
});

inBrowser("renaming, muting and deleting: by the right people, and on everyone's screen", async (p) => {
  await p.start(C);
  const id = await make(p, "trips", "Manali?");
  await p.see(".channel", "#trips");
  await p.click(".channel", "#trips");
  await p.click(".chat-title"); await p.see(".about.shown"); await p.still(); await p.see(".chat-title", "#trips");
  await p.see(".about-person", "Bilal");
  await p.gone(".about-button[aria-label^='Leave gang']"); await p.gone(".about-button[aria-label^='Delete channel']");
  await p.click(".about-button[aria-label^='Rename']"); await p.fill(".sheet input", "road trips"); await p.click(".sheet .primary", "Save");
  await p.see(".chat-title", "#road trips"); await p.see(".channel", "#road trips");
  await p.click(".about-button[aria-label^='Mute']"); await p.click(".menu button", "For a week"); await p.see(".about-button[aria-label^='Unmute']");
  await p.click(".channel", "General");
  await post(p, id, "or Kasol");
  await p.see(".channel .badge.quiet", "1");
  await p.click(".channel", "#road trips");
  await p.run(async (i) => { await (await T.friend("Asha Rao")).deleteChannel(i); }, id);
  await p.see(".channel[aria-current=page]", "General");
  await p.see(".event", "Asha Rao deleted the channel #road trips");
  await p.gone(".channel span", "#road trips");
});

inBrowser("a phone: channels fit, scroll sideways, and are big enough to tap", async (p) => {
  await p.size(360, 740, true);
  await p.start(C);
  for (const n of ["lunch", "trips", "os lab", "memes"]) await make(p, n);
  await p.see(".channel", "#memes");
  assert.ok(await p.run(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll(".channel")].every((e) => e.getBoundingClientRect().height >= 40)));
  await p.click(".channel", "#memes");
  await p.see(".chat-title", "#memes");
});

inBrowser("a server from before channels: gangs work as they did", async (p) => {
  p.expect(/channels:/);
  await p.early(() => { let t; Object.defineProperty(globalThis, "T", { configurable: true, get: () => t, set(v) { t = v; const rpc = v.client.rpc.bind(v.client); v.client.rpc = (n, a) => (n === "my_channels" ? Promise.resolve({ data: null, error: { message: "no such function" } }) : rpc(n, a)); } }); });
  await p.start(C);
  await p.gone(".channels");
  await p.write("hello");
  await p.see(".when", "Sent");
});
