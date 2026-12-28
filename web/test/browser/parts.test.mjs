// The building blocks on their own, the invite page, and how it all fits on different screens.
import assert from "node:assert/strict";
import { inBrowser } from "./driver.mjs";

inBrowser("elements: text stays text, and falsy children are skipped", async (p) => {
  await p.go();
  const r = await p.run(async () => {
    const { h, avatar, gangAvatar, icon } = await import("/js/ui.js");
    const el = h("p.a.b", { "data-x": 1, class: "c d", style: { "--w": "3px" }, title: null }, "<b>hi</b>", null, false, [["deep"]], 0);
    const evil = avatar("Riya Rao", "javascript:alert(1)", "k");
    return { html: el.outerHTML, evil: [evil.textContent, evil.querySelector("img")], one: h("p", "just text").textContent, photo: avatar("R", "https://x.co/a.jpg", "k").querySelector("img")?.src,
      odd: [avatar("", null, "k").textContent, avatar("👩‍🚀 Zed", null, "k").textContent.length > 0], unknown: !!gangAvatar({ emoji: "🫶", name: "x", id: "1" }).querySelector("path").getAttribute("d"),
      hue: avatar("a", null, "same").className === avatar("b", null, "same").className, label: icon("search", "Find").getAttribute("aria-label") };
  });
  assert.equal(r.html, '<p class="a b c d" data-x="1" style="--w: 3px;">&lt;b&gt;hi&lt;/b&gt;deep0</p>');
  assert.deepEqual(r.evil, ["RR", null]);
  assert.equal(r.photo, "https://x.co/a.jpg");
  assert.deepEqual([r.one, r.odd, r.unknown, r.hue, r.label], ["just text", ["?", true], true, true, "Find"]);
});

inBrowser("menus and dialogs work from the keyboard", async (p) => {
  await p.go();
  await p.run(async () => {
    const { menu, confirmSheet, h } = await import("/js/ui.js");
    globalThis.did = [];
    const b = h("button", { id: "anchor", type: "button" }, "x");
    document.body.append(b);
    globalThis.ask = () => confirmSheet("Sure?", "Really", "Yes", () => did.push("yes"));
    globalThis.show = () => { b.focus(); menu(b, [["edit", "One", ask], false, ["delete", "Two", () => did.push("two"), true]]); };
    show();
  });
  const focused = () => p.run(() => document.activeElement.textContent);
  assert.equal(await focused(), "One");
  await p.key("ArrowDown"); assert.equal(await focused(), "Two");
  await p.key("ArrowDown"); assert.equal(await focused(), "One");
  await p.key("ArrowUp"); await p.key("Enter");
  assert.deepEqual(await p.run(() => did), ["two"]);
  await p.gone(".menu");
  await p.run(() => show());
  await p.key("Escape");
  await p.gone(".menu");
  assert.equal(await p.run(() => document.activeElement.id), "anchor", "focus goes back");
  await p.run(() => show()); await p.key("Enter"); await p.see(".sheet", "Sure?");
  await p.key("Escape"); await p.gone(".sheet");
  assert.equal(await p.run(() => document.activeElement.id), "anchor", "focus goes back when a menu action's dialog closes");
  await p.run(() => ask()); await p.click(".sheet .text", "Cancel"); await p.gone(".sheet");
  await p.run(() => ask()); await p.click(".sheet .danger", "Yes"); await p.gone(".sheet");
  assert.deepEqual(await p.run(() => did), ["two", "yes"]);
});

inBrowser("what goes wrong is said in plain words", async (p) => {
  p.expect(/boom/);
  await p.go();
  const r = await p.run(async () => {
    const { friendly, attempt } = await import("/js/ui.js");
    const undone = await attempt(async () => { throw new Error("boom"); });
    return [friendly(new Error("Failed to fetch")), friendly(new Error("Invalid login credentials")), friendly(new Error("Only 3 pins")), friendly({}), undone ?? "nothing", document.getElementById("toast").textContent];
  });
  assert.deepEqual(r, ["You're offline. Try again in a moment.", "Wrong email or password", "Only 3 pins", "Something went wrong", "nothing", "boom"]);
});

inBrowser("the browser's key: usable after a reload, never readable, one per person", async (p) => {
  await p.go();
  await p.run(async () => {
    const { browserKeystore: k } = await import("/js/keystore.js"), c = await import("/js/crypto.js");
    const pair = await c.generatePair();
    await k.set("a", { ...pair, keyId: "1" }); await k.set("b", { ...pair, keyId: "2" });
    sessionStorage.setItem("wrapped", await c.wrap(c.buildPublicKeyset(pair.publicRaw), c.utf8("still works"), "ctx"));
  });
  await p.reload();
  const r = await p.run(async () => {
    const { browserKeystore: k } = await import("/js/keystore.js"), c = await import("/js/crypto.js");
    const a = await k.get("a");
    const text = c.text(await c.hpkeOpen(a.privateKey, a.publicRaw, c.unb64(sessionStorage.getItem("wrapped")), c.utf8("ctx")));
    const read = await crypto.subtle.exportKey("pkcs8", a.privateKey).then(() => "readable", () => "refused");
    await k.remove("a");
    return [text, read, await k.get("a") ?? null, (await k.get("b")).keyId, await k.get("nobody") ?? null];
  });
  assert.deepEqual(r, ["still works", "refused", null, "2", null]);
});

inBrowser("photos are shrunk, lose their metadata, and get a white background", async (p) => {
  await p.go();
  const r = await p.run(async () => {
    const { preparePhoto, squareJpeg } = await import("/js/media.js");
    const file = async (w, h) => { const c = Object.assign(document.createElement("canvas"), { width: w, height: h }); return new File([await new Promise((ok) => c.toBlob(ok))], "x.png", { type: "image/png" }); };
    const big = await preparePhoto(await file(1000, 4000)), small = await preparePhoto(await file(30, 20));
    const bitmap = await createImageBitmap(new Blob([big.bytes])), c = Object.assign(document.createElement("canvas"), { width: 1, height: 1 });
    c.getContext("2d").drawImage(bitmap, 0, 0);
    const sq = await createImageBitmap(await squareJpeg(await file(900, 600)));
    return { big: [big.w, big.h, bitmap.width, bitmap.height], small: [small.w, small.h], jpeg: [...big.bytes.slice(0, 3)], exif: new TextDecoder("latin1").decode(big.bytes).includes("Exif"), pixel: [...c.getContext("2d").getImageData(0, 0, 1, 1).data], square: [sq.width, sq.height],
      junk: await preparePhoto(new File(["x"], "x.png")).catch((e) => e.message) };
  });
  assert.deepEqual(r.big, [512, 2048, 512, 2048]);
  assert.deepEqual(r.small, [30, 20], "never enlarged");
  assert.deepEqual(r.jpeg, [255, 216, 255]);
  assert.equal(r.exif, false);
  assert.ok(r.pixel.slice(0, 3).every((v) => v > 250));
  assert.deepEqual(r.square, [512, 512]);
  assert.equal(r.junk, "Couldn't open that image");
});

inBrowser("only one voice note plays at a time", async (p) => {
  await p.go();
  await p.run(async () => {
    const { voicePlayer, record } = await import("/js/media.js");
    const rec = await record(() => {});
    await new Promise((r) => setTimeout(r, 1500));
    const clip = await rec.finish(), url = URL.createObjectURL(new Blob([clip.bytes], { type: clip.mime }));
    const box = document.createElement("div"); box.style = "position:fixed;inset:0;background:#fff;z-index:9";
    box.append(voicePlayer({}, clip.voice, async () => url), voicePlayer({}, clip.voice, async () => url));
    document.body.append(box);
  });
  const labels = () => p.run(() => [...document.querySelectorAll(".play")].map((b) => b.ariaLabel));
  await p.run(() => document.querySelectorAll(".play")[0].click());
  await p.until(() => document.querySelectorAll(".play")[0].ariaLabel === "Pause");
  await p.run(() => document.querySelectorAll(".play")[1].click());
  await p.until(() => document.querySelectorAll(".play")[1].ariaLabel === "Pause");
  assert.deepEqual(await labels(), ["Play voice message", "Pause"]);
  await p.until(() => document.querySelectorAll(".play")[1].ariaLabel === "Play voice message"); // and stops at the end
});

inBrowser("the invite page: the code, the app link, and the way into the web app", async (p) => {
  await p.go("join/?c=k7p2qx");
  assert.equal(await p.text("#code"), "K7P2QX");
  assert.equal(await p.run(() => document.getElementById("open").href), "gng://join/K7P2QX");
  await p.click("#web");
  await p.see("h2", "Log in to join the gang");
  await p.go("join/?c=%3Cb%3E");
  assert.equal(await p.text("#code"), "—");
  await p.gone("#open");
  await p.see("#web");
});

const wide = (p) => p.run(() => [document.documentElement.scrollWidth, innerWidth]);
for (const width of [320, 340, 400, 700, 1000]) {
  inBrowser(`nothing sticks out at ${width} px`, async (p) => {
    await p.size(width, 800);
    const fits = async (where) => {
      const [content, screen] = await wide(p);
      assert.ok(content <= screen, `${where}: ${content} > ${screen}`);
      const cut = await p.run(() => [...document.querySelectorAll("button, input, textarea, .bubble, h1, h2")].filter((e) => e.checkVisibility({ opacityProperty: true }) && !e.closest(".mentions, .channels")) // the channels scroll sideways
        .filter((e) => { const b = e.getBoundingClientRect(); return b.width && (b.left < -1 || b.right > innerWidth + 1); }).map((e) => `${e.className} ${e.ariaLabel}: ${e.textContent.slice(0, 30)}`));
      assert.deepEqual(cut, [], where);
    };
    await p.go();
    await fits("welcome");
    await p.run(() => T.seed());
    await p.run(async () => { await T.says("Asha", "w".repeat(300), "Chai Club"); await T.says("Asha", { t: "text", text: "x", poll: { question: "Where to? ".repeat(8), options: ["A".repeat(80), "B"], multiple: false } }, "Chai Club"); });
    await p.reload();
    await p.see(".chat-row");
    await fits("chat list");
    await p.open("Chai Club");
    await p.write("https://example.com/" + "long".repeat(60));
    await p.see(".bubble.mine");
    await fits("chat");
    await p.run(() => $t("[aria-label='Search this chat']").focus()); await p.key("Enter"); await fits("search");
    assert.equal(await p.run(() => { const input = document.activeElement; return input.id === "chat-search" && getComputedStyle(input).outlineStyle === "solid"; }), true, "the search box shows it has the keyboard");
    await p.key("Escape");
    await p.tool("Plans and exams"); await p.see(".panel"); await fits("plans");
    await p.click(".kinds button", "Lunch"); await fits("new plan"); await p.click(".sheet [aria-label=Close]");
    await p.click(".panel .tonal", "What I ate"); await fits("lunch"); await p.click(".sheet [aria-label=Close]");
    for (const tab of ["Squad", "Notes", "Classes", "Map"]) { await p.click(".panel-tabs button", tab); await p.gone(".panel .note", "Loading"); await fits(tab); }
    await p.click(".panel-tabs button", "Squad"); await p.click(".panel .person", "Asha Rao"); await fits("card"); await p.click(".sheet [aria-label=Close]");
    await p.click(".panel-tabs button", "Plans");
    await p.run(async (c) => { const a = await T.friend("Asha Rao"); await a.addExpense(T.chat(c).id, { title: "Dinner ".repeat(11).trim(), amount: 9999999, paidBy: a.me, shares: { [a.me]: 1, [(await T.friend("Bilal Khan")).me]: 9999998 } }); }, "Chai Club");
    await p.click(".money"); await p.see(".sheet .owes"); await fits("expenses");
    await p.click(".sheet .primary", "Add an expense"); await fits("new expense"); await p.key("Escape"); await p.key("Escape"); await p.gone(".sheet");
    await p.click(".panel [aria-label=Close]");
    if (width < 760) { await p.gone(".sidebar"); await p.click(".back"); await p.see(".sidebar"); } else await p.see(".sidebar");
    await p.click(".my-button"); await fits("settings");
  });
}

inBrowser("on a phone: big enough to tap, a long press opens the menu, Enter is a new line", async (p) => {
  await p.size(390, 844, true);
  await p.start("Chai Club");
  const small = await p.run(() => [...document.querySelectorAll(".chat-head button, .composer button, .composer textarea")].filter((e) => e.checkVisibility()).filter((e) => { const b = e.getBoundingClientRect(); return b.height < 44 || b.width < 44; }).map((e) => e.ariaLabel));
  assert.deepEqual(small, []);
  assert.equal(await p.run(() => getComputedStyle(document.querySelector("textarea")).fontSize), "16px", "smaller makes iPhones zoom in");
  await p.gone(".tools");
  await p.size(320, 640, true);
  await p.run(() => $t(".bubble").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 100, clientY: 300 })));
  await p.see(".menu", "Reply");
  assert.equal(await p.run(() => $t(".menu").getBoundingClientRect().right <= innerWidth), true);
  await p.key("Escape");
  await p.run(() => document.querySelector("textarea").focus());
  await p.type("line"); await p.key("Enter");
  await p.gone(".bubble.mine");
});

/** Whatever text on the page has too little contrast with what's behind it. */
const hardToRead = () => {
  const rgb = (s) => { const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true }); c.fillStyle = s; c.fillRect(0, 0, 1, 1); const d = c.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const light = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const behind = (e) => { for (; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c[3] > 0.99) return c.slice(0, 3); } return [255, 255, 255]; };
  const out = [];
  for (const e of document.querySelectorAll("#app *")) {
    const said = [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
    if (!said || !e.checkVisibility({ opacityProperty: true })) continue;
    const [a, b] = [light(rgb(getComputedStyle(e).color).slice(0, 3)), light(behind(e))].sort((x, y) => y - x), ratio = (a + 0.05) / (b + 0.05);
    if (ratio < 4.5) out.push(`${e.tagName}.${e.className} "${e.textContent.slice(0, 20)}" ${ratio.toFixed(2)}`);
  }
  return out;
};

for (const dark of [false, true]) {
  inBrowser(`text is easy to read in ${dark ? "dark" : "light"} mode`, async (p) => {
    await p.dark(dark);
    await p.go(); await p.see(".door"); assert.deepEqual(await p.run(hardToRead), [], "the landing page");
    await p.start("Chai Club");
    await p.write("mine https://example.com/x");
    await p.see(".when", "Sent");
    await p.click(".chat-title"); await p.see(".about-person"); await p.still();
    assert.deepEqual(await p.run(hardToRead), []);
  });
}

for (const [w, h, phone] of [[1280, 800, false], [820, 1000, false], [600, 900, true], [390, 844, true], [360, 760, true], [320, 760, true]]) {
  inBrowser(`the landing page's cards pile up and leave as one, at ${w} wide`, async (p) => {
    await p.size(w, h, phone);
    await p.go();
    await p.see(".does dt");
    const { least, piled, heights } = await p.run(async () => {
      const cards = [...document.querySelectorAll(".does dl > div")], y = (e) => e.getBoundingClientRect().top;
      const end = document.querySelector(".more").getBoundingClientRect().bottom + scrollY;
      let least = Infinity, piled = Infinity;
      for (let at = 0; at < end; at += 40) {
        scrollTo({ top: at, behavior: "instant" });
        for (let i = 1; i < cards.length; i++) least = Math.min(least, y(cards[i]) - y(cards[i - 1]));
        piled = Math.min(piled, y(cards.at(-1)) - y(cards[0]));
      }
      return { least, piled, heights: cards.map((c) => c.offsetHeight) };
    });
    assert.ok(least >= 46, `every card's title stays in sight: ${least}px (${heights})`);
    assert.ok(piled < 420, `they do pile up: ${piled}px`);
  });
}

for (const safari of [false, true]) {
  inBrowser(`the key is kept and still works after a reload${safari ? ", in a browser that loses X25519 keys (Safari)" : ""}`, async (p) => {
    if (safari) await p.early(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (v, k) { return put.call(this, v?.privateKey instanceof CryptoKey ? null : v, k); };
    });
    await p.go();
    const code = await p.run(async () => {
      const c = await import("/js/crypto.js"), { browserKeystore } = await import("/js/keystore.js");
      const { privateRaw, ...pair } = await c.generateIdentity(), publicKey = c.buildPublicKeyset(pair.publicRaw);
      await browserKeystore.set("me", { ...pair, publicKey, keyId: await c.keyIdOf(publicKey) }, privateRaw);
      return c.wrap(publicKey, c.utf8("hello"), "test");
    });
    await p.reload();
    assert.deepEqual(await p.run(async (sealed) => {
      const c = await import("/js/crypto.js"), { browserKeystore } = await import("/js/keystore.js");
      const mine = await browserKeystore.get("me");
      const said = c.text(await c.hpkeOpen(mine.privateKey, mine.publicRaw, c.unb64(sealed), c.utf8("test")));
      await browserKeystore.remove("me");
      return [said, mine.privateKey.extractable, mine.keyId === await c.keyIdOf(mine.publicKey), (await browserKeystore.get("me")) ?? null];
    }, code), ["hello", false, true, null]);
  });
}
