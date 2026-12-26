// Hidden chats: kept off the list, search, notifications and everything else until the code is typed. Only in this
// browser, and only from someone looking over your shoulder: it isn't encryption on top of the encryption.
import { attempt, h, icon, iconButton, sheet, toast } from "./ui.js";

const LENGTH = 4, TRIES = 5, WAIT = 30_000;
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
async function stretch(code, salt) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(code), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: 300_000 }, key, 256));
}

export class Hidden {
  constructor(who) {
    this.key = `gng:hidden:${who}`;
    this.saved = JSON.parse(localStorage.getItem(this.key) ?? "{}");
    this.saved.chats ??= {}; // chat -> whether it stays silent
    this.inside = false;
  }
  save() {
    // Nothing hidden any more: the code goes too, so the next one can be a new one.
    if (!Object.keys(this.saved.chats).length) this.saved = { chats: {} };
    localStorage.setItem(this.key, JSON.stringify(this.saved));
  }
  /** Its channels are hidden with a gang. */
  has(v) { return (v.parent_id ?? v.id) in this.saved.chats; }
  silent(v) { return this.saved.chats[v.parent_id ?? v.id] === true; }
  get any() { return Object.keys(this.saved.chats).length > 0; }
  hide(id, silent) { this.saved.chats[id] = silent; this.save(); }
  show(id) { delete this.saved.chats[id]; this.save(); }
  /** Kept once something is hidden: see save(). */
  async setCode(code) { this.saved.salt = hex(crypto.getRandomValues(new Uint8Array(16))); this.saved.code = await stretch(code, this.saved.salt); }
  /** Seconds until another try is allowed. */
  get wait() { return Math.max(0, Math.ceil(((this.saved.until ?? 0) - Date.now()) / 1000)); }
  async check(code) {
    if (this.wait) return false;
    const ok = await stretch(code, this.saved.salt) === this.saved.code;
    this.saved.tries = ok ? 0 : (this.saved.tries ?? 0) + 1;
    if (this.saved.tries >= TRIES) { this.saved.tries = 0; this.saved.until = Date.now() + WAIT; }
    this.save();
    return ok;
  }
  forget() { localStorage.removeItem(this.key); this.saved = { chats: {} }; }
}

/** Four digits, tapped or typed. [onCode] gets them; what it returns is said instead, for another go. */
function pad(title, say, onCode) {
  sheet(title, (close) => {
    let code = "", busy = false;
    const line = h("p.pad-say", { role: "status" }, say), dots = h("div.pad-dots", { ariaHidden: "true" });
    const draw = () => dots.replaceChildren(...Array.from({ length: LENGTH }, (_, i) => h("i", { class: i < code.length ? "on" : "" })));
    const press = async (d) => {
      if (busy || code.length >= LENGTH) return;
      code += d; draw();
      if (code.length < LENGTH) return;
      busy = true;
      const again = await attempt(() => onCode(code, close));
      code = ""; busy = false; draw();
      if (again) { line.textContent = again; dots.classList.remove("shake"); void dots.offsetWidth; dots.classList.add("shake"); }
    };
    const erase = () => { if (!busy) { code = code.slice(0, -1); draw(); } };
    draw();
    const keys = h("div.pad", { tabIndex: -1, onkeydown: (e) => { if (/^\d$/.test(e.key)) press(e.key); else if (e.key === "Backspace") erase(); } },
      [..."123456789"].map((d) => h("button", { type: "button", onclick: () => press(d) }, d)), h("span"), h("button", { type: "button", onclick: () => press("0") }, "0"), iconButton("arrow_back", "Delete", erase));
    setTimeout(() => keys.focus());
    return [line, dots, keys];
  }, { cls: "dark" });
}

export function hideSheet(app, v) {
  const { hidden } = app, name = app.convName(v);
  const done = (silent) => { hidden.hide(v.id, silent); if (app.chat?.gangId === v.id) app.closeChat(); app.drawChats(); toast("Hidden. Hold the gng logo to find it."); };
  sheet(`Hide ${name}?`, (close) => {
    const silent = h("input", { type: "checkbox", checked: true });
    return [h("p", "It disappears from your chats, search, notifications and sharing in this browser. To see it, hold the gng logo or go to Settings, then type your code."),
      h("p.muted", "They won't know, and messages still arrive. It still shows in the app on your phone."),
      h("label.switch", h("span", h("strong", "No notifications or ringing"), h("small", "Off: just “New message”, no name")), silent),
      h("div.actions", h("button.primary", { type: "button", onclick: () => {
        close();
        if (hidden.saved.code) return done(silent.checked);
        let first = null;
        pad("Choose a code", "Four digits you'll remember", async (code, shut) => {
          if (!first) { first = code; return "Once more, to be sure"; }
          if (first !== code) { first = null; return "Those weren't the same. Choose a code."; }
          await hidden.setCode(code); shut(); done(silent.checked);
        });
      } }, icon("visibility_off"), "Hide chat"))];
  });
}

export function unlockSheet(app, then) {
  const { hidden } = app;
  if (hidden.inside) return then?.();
  if (!hidden.any) return sheet("Hidden chats", () => [h("p", "Nothing's hidden. Hold or right-click a chat in the list, then choose Hide chat.")]);
  pad("Hidden chats", "Type your code", async (code, close) => {
    if (await hidden.check(code)) { close(); hidden.inside = true; app.onLock(); then?.(); return; }
    return hidden.wait ? `Too many tries. Wait ${hidden.wait} seconds.` : "Wrong code. Try again.";
  });
}
