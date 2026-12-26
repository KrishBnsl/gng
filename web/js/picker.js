// Emojis, stickers and GIFs, above the message box. Loaded the first time it's opened.
import { EMOJI } from "./emoji.js";
import { searchWords, matches } from "./format.js";
import { find, online } from "./giphy.js";
import * as library from "./library.js";
import { isSticker, makeSticker } from "./media.js";
import { attempt, friendly, h, icon, iconButton, toast } from "./ui.js";

const RECENT = "gng:emoji", TABS = [["emoji", "Emojis"], ["sticker", "Stickers"], ["gif", "GIFs"]];
let last = "emoji";

const recent = () => { try { return JSON.parse(localStorage.getItem(RECENT) ?? "[]"); } catch { return []; } };
/** A search box and all the emojis: [input, list]. */
export function emojiPicker(onpick) {
  const pick = (e) => { localStorage.setItem(RECENT, JSON.stringify([e, ...recent().filter((x) => x !== e)].slice(0, 24))); onpick(e); };
  const grid = (list) => h("div.emojis", list.map(([e, words]) => h("button", { type: "button", ariaLabel: words, title: words, onclick: () => pick(e) }, e)));
  const all = EMOJI.flatMap(([, list]) => list), names = new Map(all);
  const list = h("div.picker-list");
  const draw = () => {
    const words = searchWords(search.value), used = recent().filter((e) => names.has(e)).map((e) => [e, names.get(e)]);
    if (words.length) { const hits = all.filter(([, w]) => matches(words, w)); return list.replaceChildren(hits.length ? grid(hits) : h("p.note", "No emoji like that")); }
    list.replaceChildren(...(used.length ? [h("h4", "Recent"), grid(used)] : []), ...EMOJI.flatMap(([name, l]) => [h("h4", name), grid(l)]));
  };
  const search = h("input", { type: "search", id: "emoji-search", placeholder: "Search emojis", ariaLabel: "Search emojis", oninput: draw });
  draw();
  return [search, list];
}

/** Opens above [composer]. [on] has emoji(text), sticker(blob), gif(blob), online(payload) and changed() (my stickers did). Returns a function that closes it. */
export function openPicker(composer, button, user, on) {
  const body = h("div.picker-body"), urls = [];
  const tabs = h("div.segments", { role: "group", ariaLabel: "Kind" }, TABS.map(([id, label]) => h("button", { type: "button", "data-tab": id, onclick: () => show(id) }, label)));
  const el = h("div.picker", { role: "dialog", ariaLabel: "Emojis, stickers and GIFs" }, h("header", tabs, iconButton("close", "Close", () => close())), body);

  function emoji() {
    const parts = emojiPicker(on.emoji);
    body.replaceChildren(...parts);
    if (matchMedia("(hover: hover)").matches) parts[0].focus();
  }

  /** Your own, and GIPHY's below a search box when there's a key for it. */
  async function pictures(kind) {
    const sticker = kind === "sticker", list = h("div.picker-list"), own = h("div"), found = h("div");
    const here = () => last === kind && el.isConnected && list.isConnected;
    let editing = false;
    const files = h("input", { type: "file", hidden: true, multiple: sticker, accept: sticker ? "image/*,.wastickers,.zip" : "image/gif", onchange: () => attempt(async () => {
      const chosen = [...files.files];
      files.value = ""; // so the same one can be chosen again
      if (sticker && chosen.length) return addStickers(chosen);
      for (const f of chosen) await library.keep(user, kind, f);
      if (chosen.length) choose(chosen[0]);
    }) });
    /** One picture is framed first; several, a pack, or what's a sticker already go straight in. */
    async function addStickers(chosen) {
      const maker = await import("./sticker-maker.js"), [only] = chosen;
      if (chosen.length === 1 && !maker.isPack(only) && !await isSticker(only)) {
        return maker.openMaker(only, async (blob, send) => {
          if (send) return choose(blob);
          await library.keep(user, kind, blob);
          on.changed();
          await drawOwn();
        });
      }
      let n = 0;
      for (const f of chosen) for (const s of maker.isPack(f) ? await maker.readPack(f) : [await makeSticker(f)]) { await library.keep(user, kind, s); n++; }
      on.changed();
      toast(n === 1 ? "1 sticker added" : `${n} stickers added`);
      await drawOwn();
    }
    const choose = (blob) => { on[kind](blob); library.keep(user, kind, blob).catch(() => {}); close(); };
    const edit = h("button.text", { type: "button", hidden: true, onclick: () => { editing = !editing; mark(); } }, "Remove some");
    const mark = () => {
      edit.textContent = editing ? "Done" : "Remove some";
      own.querySelector(".pictures")?.classList.toggle("editing", editing);
      for (const b of own.querySelectorAll(".pictures button")) b.ariaLabel = editing ? "Remove" : sticker ? "Send sticker" : "Send GIF";
    };
    const cell = (item) => {
      const url = URL.createObjectURL(item.blob);
      urls.push(url);
      return h("button", { type: "button", onclick: async (e) => {
        if (!editing) return choose(item.blob);
        const gone = e.currentTarget;
        await library.forget(user, item);
        gone.remove();
        if (sticker) on.changed();
      } }, h("img", { src: url, alt: "" }));
    };
    async function drawOwn() {
      const items = await attempt(() => library.saved(user, kind)) ?? [];
      if (!here()) return;
      edit.hidden = !items.length;
      own.replaceChildren(...(items.length ? [...(online() ? [h("h4", "Yours")] : []), h("div.pictures", { class: kind }, items.map(cell))]
        : online() && !sticker ? [] : [h("div.empty", icon(sticker ? "mood" : "image"), h("p", sticker ? "Turn any picture into a sticker, open a .wastickers pack, or save one a friend sends from its menu. They show up on your phone too."
          : "Choose a GIF from your computer, or paste or drop one into the chat. The ones you send are kept here."))]));
      mark();
    }

    let run = 0, next = 0, busy = false;
    async function more() {
      if (busy || next === null) return;
      const mine = run, q = search.value.trim();
      busy = true;
      try {
        const hits = await find(kind, q, next);
        if (mine !== run || !here()) return;
        next = hits.length < 12 ? null : next + 24;
        if (!found.children.length) found.append(h("h4", q ? "From GIPHY" : "Popular on GIPHY"), h("div.pictures", { class: kind }));
        found.lastChild.append(...hits.map((g) => h("button", { type: "button", ariaLabel: g.title, title: g.title, onclick: () => { on.online(g.payload); close(); } }, h("img", { src: g.look, alt: "", loading: "lazy" }))));
        if (!found.lastChild.children.length) found.replaceChildren(h("p.note", "Nothing like that on GIPHY"));
      } catch (e) {
        if (mine === run && here()) { next = null; found.replaceChildren(h("p.note", friendly(e))); }
      } finally {
        if (mine === run) busy = false;
      }
    }
    let timer;
    const search = h("input", { type: "search", id: "giphy-search", placeholder: "Search GIPHY", ariaLabel: "Search GIPHY", oninput: () => {
      clearTimeout(timer);
      timer = setTimeout(() => { run++; next = 0; busy = false; found.replaceChildren(); own.hidden = !!search.value.trim(); list.scrollTop = 0; more(); }, 400);
    } });
    if (online()) list.onscroll = () => { if (list.scrollHeight - list.scrollTop - list.clientHeight < 300) more(); };
    list.append(own, found);
    body.replaceChildren(...(online() ? [search] : []), list, h("div.picker-foot", edit, online() && h("small.powered", "Powered by GIPHY"), files,
      h("button", { type: "button", class: online() ? "tonal" : "primary", onclick: () => files.click() }, sticker ? "Make a sticker" : "Choose a GIF")));
    if (online()) { more(); if (matchMedia("(hover: hover)").matches) search.focus(); }
    await drawOwn();
    // Whatever was added or removed on the phone meanwhile.
    if (sticker && await on.changed() && here() && !editing) await drawOwn();
  }

  function show(id) {
    last = id;
    for (const b of tabs.children) b.ariaPressed = String(b.dataset.tab === id);
    if (id === "emoji") emoji(); else pictures(id);
  }
  const outside = (e) => { if (!el.contains(e.target) && !button.contains(e.target) && !e.target.closest("textarea, dialog, #toast")) close(); };
  const key = (e) => { if (e.key === "Escape" && !document.querySelector("dialog[open]")) { e.preventDefault(); e.stopPropagation(); close(); button.focus(); } };
  function close() {
    el.remove();
    urls.forEach((u) => URL.revokeObjectURL(u));
    removeEventListener("pointerdown", outside, true);
    removeEventListener("keydown", key, true);
    button.ariaExpanded = "false";
    on.closed();
  }
  composer.append(el);
  button.ariaExpanded = "true";
  addEventListener("pointerdown", outside, true);
  addEventListener("keydown", key, true);
  show(last);
  return close;
}
