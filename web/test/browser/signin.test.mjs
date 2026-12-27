import assert from "node:assert/strict";
import { inBrowser } from "./driver.mjs";

const login = async (p, password = "secret1") => { await p.fill("#email", "me@x.co"); await p.fill("#password", password); await p.click(".door .primary"); };

inBrowser("logging in, after a wrong password", async (p) => {
  await p.go();
  await p.run(() => T.seed({ signedIn: false }));
  await login(p, "nope-nope");
  await p.see(".error", "Wrong email or password");
  await login(p);
  await p.see(".chat-row", "Chai Club");
  await p.see(".last-line", "Asha: welcome everyone");
});

inBrowser("a new account: profile, its own key, still there after a reload", async (p) => {
  await p.go();
  await p.click(".swap");
  await p.see("h2", "Create your account");
  await p.fill("#email", "new@x.co"); await p.fill("#password", "secret1");
  await p.click(".door .primary");
  await p.see("h1", "What should your friends call you?");
  await p.fill("input[name=name]", "Nina");
  await p.fill("input[name=username]", "Nina_1");
  await p.click("button[type=submit]", "Continue");
  await p.see(".chat-list", "No chats yet");
  const key = () => p.run(async () => {
    const [row] = T.server.table("user_keys"), mine = await T.browserKeystore.get(T.client.userId);
    return { server: row.key_id, here: mine.keyId, extractable: mine.privateKey.extractable, name: T.server.table("profiles")[0].username };
  });
  const first = await key();
  assert.equal(first.server, first.here);
  assert.equal(first.extractable, false);
  assert.equal(first.name, "nina_1");
  await p.reload();
  await p.see(".chat-list", "No chats yet");
  assert.deepEqual(await key(), first);
});

inBrowser("an account that needs its email confirmed", async (p) => {
  await p.go();
  await p.run(() => { T.confirmEmails = true; });
  await p.click(".swap");
  await p.fill("#email", "new@x.co"); await p.fill("#password", "secret1");
  await p.click(".door .primary");
  await p.see(".error", "Check your email");
  await p.see(".door .primary", "Log in");
});

inBrowser("a site without a project still has the demo", async (p) => {
  await p.unconfigured();
  await p.go();
  await login(p);
  await p.see(".error", "aren't connected");
  await p.click(".demo");
  await p.until(() => document.querySelectorAll(".chat-row").length === 3);
  await p.see(".demo-bar", "made-up friends");
});

/** What the phone does once it has scanned the code on screen. */
const scan = (p) => p.run(async () => {
  const { link } = globalThis;
  await T.people.phoneLinks(T.server, "me-id", JSON.parse(sessionStorage.getItem("phone")), link.code);
});
const watchLinks = (p) => p.run(() => { const start = T.Backend.prototype.startLink; T.Backend.prototype.startLink = async function (...a) { return (globalThis.link = await start.apply(this, a)); }; });

inBrowser("an account from the phone has to be linked, and its key is left alone", async (p) => {
  await p.go();
  await p.run(() => T.seed({ signedIn: false, phone: true }));
  await watchLinks(p);
  const before = await p.run(() => JSON.stringify(T.server.table("user_keys")));
  await login(p);
  await p.see("h1", "Link this browser with your phone");
  await p.see("main p", "logged in here as Me Myself (@myself)");
  await p.see("canvas.qr");
  const read = await p.run(async () => {
    if (!globalThis.BarcodeDetector || !(await BarcodeDetector.getSupportedFormats()).includes("qr_code")) return null; // not on every system
    const [hit] = await new BarcodeDetector({ formats: ["qr_code"] }).detect(document.querySelector("canvas.qr"));
    return hit?.rawValue === link.code;
  });
  assert.notEqual(read, false, "the QR code on screen reads back");
  await p.run(() => { globalThis.first = link.code; }); await p.click("button", "New code"); await p.until(() => link.code !== first);
  await scan(p);
  await p.open("Chai Club");
  await p.see(".bubble", "welcome everyone");
  assert.equal(await p.run(() => JSON.stringify(T.server.table("user_keys"))), before);
  assert.equal(await p.run(() => T.server.table("web_links").length), 0);
});

inBrowser("logging in with a QR code instead of a password", async (p) => {
  await p.go();
  await p.run(() => T.seed({ signedIn: false, phone: true }));
  await watchLinks(p);
  const before = await p.run(() => JSON.stringify(T.server.table("user_keys")));
  await p.click(".by-code", "Log in with a QR code");
  await p.see(".door canvas.qr"); await p.gone("#email"); await p.gone(".swap");
  assert.match(await p.run(() => link.code), /^gng:\/\/login\//);
  await p.run(async () => { T.tokens.set("once", "me-id"); await T.people.phoneLogsIn(T.server, "me-id", JSON.parse(sessionStorage.getItem("phone")), link.code, "once"); });
  await p.open("Chai Club");
  await p.see(".bubble", "welcome everyone");
  assert.deepEqual(await p.run(() => [T.server.table("web_logins").length, T.tokens.size]), [0, 0], "picked up and used once");
  assert.equal(await p.run(() => JSON.stringify(T.server.table("user_keys"))), before, "the phone's key is left alone");
  await p.reload();
  await p.see(".chat-row", "Chai Club");
});

inBrowser("a new QR code whenever you ask, and the old one stops working", async (p) => {
  await p.go();
  await p.run(() => T.seed({ signedIn: false, phone: true }));
  await watchLinks(p);
  const picture = () => p.run(() => document.querySelector("canvas.qr").toDataURL());
  const scanned = (code, token) => p.run(async (code, token) => { T.tokens.set(token, "me-id"); await T.people.phoneLogsIn(T.server, "me-id", JSON.parse(sessionStorage.getItem("phone")), code, token); }, code, token);
  await p.click(".by-code"); await p.see(".door canvas.qr");
  const old = await p.run(() => link.code), before = await picture();
  await p.click(".door button", "New code");
  await p.until((old) => link.code !== old, old); await p.until((b) => document.querySelector("canvas.qr").toDataURL() !== b, before);
  await p.until(() => !$t(".door button", "New code").disabled);
  await scanned(old, "late");
  await new Promise((r) => setTimeout(r, 2600)); // longer than it takes to ask again
  assert.equal(await p.run(() => T.client.userId), null);
  await scanned(await p.run(() => link.code), "once");
  await p.see(".chat-row", "Chai Club");
});

inBrowser("back from the QR code to the password: a late scan does nothing", async (p) => {
  await p.go();
  await p.run(() => T.seed({ signedIn: false, phone: true }));
  await watchLinks(p);
  await p.fill("#email", "me@x.co");
  await p.click(".by-code"); await p.see(".door canvas.qr");
  await p.click(".by-code", "Use my email instead");
  await p.gone("canvas.qr"); await p.see(".door .primary", "Log in");
  assert.equal(await p.run(() => document.querySelector("#email").value), "me@x.co", "what was typed is still there");
  await p.run(async () => { T.tokens.set("once", "me-id"); await T.people.phoneLogsIn(T.server, "me-id", JSON.parse(sessionStorage.getItem("phone")), link.code, "once"); });
  await new Promise((r) => setTimeout(r, 2600)); // longer than it takes to ask again
  await p.see(".door .primary", "Log in"); assert.equal(await p.run(() => T.client.userId), null);
  await p.click(".swap"); await p.gone(".by-code"); // only for accounts that exist
});

inBrowser("QR login says so when the token is no good, or the server doesn't have it yet", async (p) => {
  p.expect(/invalid or has expired|take_web_login/);
  await p.go();
  await p.run(() => T.seed({ signedIn: false, phone: true }));
  await watchLinks(p);
  await p.click(".by-code"); await p.see(".door canvas.qr");
  await p.run(() => T.people.phoneLogsIn(T.server, "me-id", JSON.parse(sessionStorage.getItem("phone")), link.code, "wrong"));
  await p.see("#toast", "expired"); assert.equal(await p.run(() => T.client.userId), null);
  await p.click(".by-code", "Use my email instead");
  await p.run(() => { T.client.rpc = async (name) => ({ data: null, error: { message: `Could not find the function public.${name}(p_id) in the schema cache` } }); });
  await p.click(".by-code"); await p.see(".error", "isn't switched on yet"); await p.see("#email");
});

inBrowser("logging out instead of linking", async (p) => {
  await p.go();
  await p.run(() => T.seed({ signedIn: true, phone: true }));
  await p.reload();
  await p.see("canvas.qr");
  await p.click("button", "Log out");
  await p.see("h2", "Log in");
});

inBrowser("a new phone takes over: link again, and nothing is handled twice", async (p) => {
  await p.start("Chai Club");
  await watchLinks(p);
  await p.run(async () => {
    const key = await T.people.phoneKey();
    sessionStorage.setItem("phone", JSON.stringify({ publicKey: key.publicKey, privateKeyset: key.privateKeyset }));
    Object.assign(T.server.table("user_keys").find((k) => k.user_id === "me-id"), { public_key: key.publicKey, key_id: key.keyId });
    T.hide(true); T.hide(false);
  });
  await p.see("h1", "Link this browser");
  await p.see("canvas.qr");
  await scan(p);
  await p.see(".chat-row", "Chai Club");
  await p.says("Asha", "you're back");
  await p.see(".chat-row", "you're back");
  const unread = () => p.run(() => $t(".chat-row", "Chai Club").querySelector(".badge")?.textContent);
  const before = Number(await unread());
  await p.says("Asha", "one more");
  await p.see(".chat-row", "one more");
  assert.equal(Number(await unread()), before + 1);
  await p.open("Chai Club");
  await p.see(".bubble", "one more");
  assert.equal(await p.run(() => [...T.server.channels].filter((c) => c.client === T.client && c.name.startsWith("typing:")).length), 1, "the chat is open once");
});

inBrowser("logging out removes the key from this browser", async (p) => {
  await p.start();
  await p.click(".my-button");
  await p.click(".sheet button", "Log out");
  await p.see(".sheet", "Log out of this browser?");
  await p.click(".sheet .danger", "Log out");
  await p.see("h2", "Log in");
  await p.until(() => globalThis.T); // the page shows before its scripts have loaded
  assert.equal(await p.run(() => T.browserKeystore.get("me-id").then((x) => x === undefined)), true);
});

inBrowser("a browser that can't do the encryption says so", async (p) => {
  await p.early(() => { const make = crypto.subtle.generateKey.bind(crypto.subtle); if (sessionStorage.getItem("world")) crypto.subtle.generateKey = (a, ...r) => (a.name === "X25519" ? Promise.reject(new Error("no")) : make(a, ...r)); });
  await p.go();
  await p.run(() => T.seed());
  await p.reload();
  await p.see("h1", "too old");
});

inBrowser("an invite link: log in, look, join", async (p) => {
  await p.go();
  await p.run(async () => { await T.seed({ signedIn: false }); const g = await (await T.friend("Asha Rao")).createGang("Night Canteen", "restaurant"); Object.assign(T.server.table("groups").find((x) => x.id === g.id), { invite_code: "K7P2QX" }); });
  await p.go("?join=K7P2QX");
  await p.see("h2", "Log in to join the gang");
  await login(p);
  await p.see(".sheet", "Night Canteen");
  await p.see(".sheet", "1 member");
  assert.equal(await p.run(() => location.search), "", "a reload doesn't ask again");
  await p.click(".sheet .primary", "Join");
  await p.see(".chat-title", "Night Canteen");
  assert.equal(await p.run(() => T.server.table("group_members").filter((m) => m.group_id === T.chat("Night Canteen").id).length), 2);
});

inBrowser("when starting fails there's a way to try again", async (p) => {
  p.expect(/server on fire/);
  await p.go();
  await p.run(() => T.seed());
  await p.early(() => { let t; Object.defineProperty(globalThis, "T", { configurable: true, get: () => t, set(v) { t = v; v.client.auth.getSession = async () => { throw new Error("server on fire"); }; } }); });
  await p.reload();
  await p.see("h1", "couldn't start");
  await p.see("p", "server on fire");
  await p.see("button", "Try again");
});

inBrowser("a recovery code opens your chats here without the phone", async (p) => {
  await p.go();
  await p.run(() => T.seed({ phone: true, signedIn: false }));
  // A backup as the phone makes it (KeyBackup.kt).
  await p.run(async () => {
    const c = await import("./js/crypto.js"), secret = sessionStorage.getItem("phone"), aad = "gng-key-backup-v1|me-id";
    const key = await c.sha256(c.utf8(`${aad}|0123456789ABCDEFGHJKMNPQR`));
    T.server.write("key_backups", { key_id: await c.keyIdOf(JSON.parse(secret).publicKey), sealed: c.b64(await c.seal(key, c.utf8(secret), aad)), user_id: "me-id" }, "me-id");
  });
  await p.reload();
  await login(p);
  await p.see("h1", "Link this browser with your phone");
  await p.click("button", "Use my recovery code");
  await p.fill(".sheet [name=recovery]", "99999-99999-99999-99999-99999"); await p.click(".sheet .primary", "Open my chats");
  await p.see("#toast", "not the right code");
  await p.fill(".sheet [name=recovery]", "ol234 56789 abcde fghjk mnpqr"); await p.click(".sheet .primary", "Open my chats");
  await p.see(".chat-row", "Chai Club"); await p.gone(".sheet");
  await p.reload(); await p.see(".chat-row", "Chai Club");
});

inBrowser("no recovery code is asked for when there's no backup, or only of an older phone's key", async (p) => {
  await p.go();
  await p.run(() => T.seed({ phone: true, signedIn: false }));
  await p.run(() => T.server.write("key_backups", { key_id: "0".repeat(16), sealed: "x", user_id: "me-id" }, "me-id"));
  await p.reload();
  await login(p);
  await p.see("h1", "Link this browser with your phone"); await p.gone("button", "Use my recovery code");
});
