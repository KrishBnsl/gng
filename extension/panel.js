// The side panel: who's in the room, what's open, and the chat, next to whatever you're looking at. It's a page of the
// extension, so the site beside it can't see what you write here.
const app = document.getElementById("app");
const send = (type, more) => chrome.runtime.sendMessage({ from: "panel", type, ...more }).catch(() => {});

function h(spec, props, ...children) {
  const [tag, ...classes] = spec.split("."), el = document.createElement(tag);
  if (classes.length) el.className = classes.join(" ");
  for (const [k, v] of Object.entries(props ?? {})) if (v != null) { if (k === "colour") el.style.setProperty("--c", v); else el[k] = v; }
  el.append(...children.flat().filter((x) => x != null && x !== false));
  return el;
}
const button = (cls, label, onclick, more) => h("button" + cls, { type: "button", onclick, ...more }, label);

const top = h("div.top"), log = h("div.log", { role: "log", ariaLabel: "Chat" }), error = h("p.error", { role: "alert" });
const input = h("input", { type: "text", maxLength: 2000, placeholder: "Message", ariaLabel: "Message", autocomplete: "off" });
const form = h("form", { onsubmit: (e) => { e.preventDefault(); const text = input.value.trim(); if (text) { send("say", { text }); input.value = ""; } } }, input, button(".primary", "Send", null, { type: "submit" }));
let room = null, chat = null, follow = null, seen = "";

function draw() {
  if (!room) {
    seen = "";
    return app.replaceChildren(h("div.empty", {}, h("h1", {}, "You're not in a room"), h("p", {}, "Open a chat in gng and choose Browse together. Then come back here to share the page you're on."), button(".primary", "Open gng", () => send("gng"))));
  }
  if (!top.isConnected) app.replaceChildren(top, log, form);
  const at = [...top.querySelectorAll("button")].indexOf(document.activeElement);
  top.replaceChildren(...[h("header", {}, h("h1", {}, room.title), button(".small", "Leave", () => send("leave"))),
    h("div.actions", {}, button(".primary", "Share this page", () => { error.textContent = ""; send("share"); }), button(".tonal", room.together ? "Go off on my own" : "Back to the others", () => send("together", { on: !room.together }))), error,
    !room.together && h("p.muted", {}, "You're on your own: nothing you do is shared, and nothing moves you."),
    h("h2", {}, room.tabs.length ? "Open pages" : "Nothing's open yet"),
    room.tabs.map((t) => h("div.row" + (t.id === room.here ? ".on" : ""), {}, h("button.main", { type: "button", onclick: () => send("open", { id: t.id, url: t.url }) }, h("strong", {}, t.title), h("small", {}, t.line)), button(".small", "Close", () => send("close", { id: t.id }), { title: "Stops sharing it. Everyone keeps their own tab.", ariaLabel: `Stop sharing ${t.title}` }))),
    h("h2", {}, room.people.length ? "In the room with you" : "You're the only one here"),
    room.people.map((p) => h("div.row", {}, h("i.dot", { colour: p.colour }), h("span.main", {}, h("strong", {}, p.name), h("small", {}, p.where)), button(".small", follow === p.sid ? "Following" : "Follow", () => send("follow", { sid: follow === p.sid ? null : p.sid }), { ariaPressed: String(follow === p.sid), ariaLabel: `Follow ${p.name}`, title: "Scroll along with them" })))].flat().filter(Boolean));
  if (at >= 0) top.querySelectorAll("button")[at]?.focus();
  const now = JSON.stringify(chat);
  if (now === seen) return;
  seen = now;
  const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  log.replaceChildren(...chat.map((m) => h(m.event ? "p.event" : m.mine ? "p.mine" : "p", {}, !m.mine && !m.event && h("b", {}, m.who), m.text, m.failed && " (not sent)")));
  if (stick) log.scrollTop = log.scrollHeight;
}
chrome.runtime.onMessage.addListener((m, sender) => {
  if (sender.id !== chrome.runtime.id || m.to !== "panel") return;
  if (m.type === "state") { ({ room } = m); chat = m.chat ?? []; follow = m.follow ?? null; draw(); }
  if (m.type === "follow") { follow = m.sid; draw(); }
  if (m.type === "error") error.textContent = m.text;
});
draw();
send("hello");
