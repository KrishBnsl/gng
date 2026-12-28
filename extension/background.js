// Keeps track of which browser tab shows which of the room's pages, and passes messages between those tabs, the side
// panel and the gng page. What's remembered here is only for this browser session. Pages that aren't in the room are
// never looked at.

const GNG = chrome.runtime.getManifest().content_scripts[0].matches[0].slice(0, -1);
const REDIRECTS_MS = 8000, TOUCH_MS = 5000;

/**
 * gng: the tab gng is in. shares: page id -> {tab, room: the address everyone's at, at: this tab's address, told: when it
 * was last sent somewhere, strayed: it's on a page that stays private}. follow: whose scrolling I follow.
 */
let s;
const loading = chrome.storage.session.get("s").then((x) => { s = x.s ?? { gng: null, shares: {}, follow: null }; });
const save = () => chrome.storage.session.set({ s });
const touched = {}; // tab -> when I last clicked or typed in it

const toPage = (m) => { if (s.gng != null) chrome.tabs.sendMessage(s.gng, { ...m, to: "page" }, { frameId: 0 }).catch(() => {}); };
const toTab = (tab, m) => chrome.tabs.sendMessage(tab, { ...m, to: "agent" }).catch(() => {});
const toPanel = (m) => chrome.runtime.sendMessage({ ...m, to: "panel" }).catch(() => {});
const shareOf = (tab) => Object.keys(s.shares).find((id) => s.shares[id].tab === tab);

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
chrome.runtime.onInstalled.addListener(async () => {
  // gng may be open already: let it know without a reload.
  for (const tab of await chrome.tabs.query({ url: GNG + "*" })) chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["bridge.js"] }).catch(() => {});
});

/** One thing at a time, in order. */
let turn = loading;
const inTurn = (run) => { turn = turn.then(run).catch((e) => console.warn("gng:", e.message)); return turn; };

chrome.runtime.onMessage.addListener((m, sender) => {
  if (sender.id !== chrome.runtime.id || m.to) return;
  if (m.from === "page" && sender.frameId === 0 && sender.url?.startsWith(GNG)) inTurn(() => page[m.type]?.(m, sender.tab));
  else if (m.from === "panel" && sender.url?.startsWith(chrome.runtime.getURL(""))) inTurn(() => panel[m.type]?.(m));
  else if (m.from === "agent" && sender.tab) {
    if (m.type === "touch") { touched[sender.tab.id] = Date.now(); return; }
    inTurn(() => {
      const id = shareOf(sender.tab.id), share = s.shares[id];
      if (!share) return void toTab(sender.tab.id, { type: "stop" });
      if (m.type === "loaded") toTab(sender.tab.id, { type: "follow", sid: s.follow });
      if (m.type === "unfollow") return follow(null);
      if (m.type === "say-top") return void toTab(sender.tab.id, { type: "note", text: m.text, stays: m.stays });
      if (!share.strayed || m.type === "loaded") toPage({ ...m, id, url: share.room });
    });
  }
});

// --- from the gng page ----------------------------------------------------------------------------------------------

const page = {
  async state(m, tab) {
    if (s.gng !== tab.id) {
      s.gng = tab.id;
      chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => {}); // the room lives there
    }
    if (m.room) chrome.alarms.create("tick", { periodInMinutes: 0.5 });
    else { chrome.alarms.clear("tick"); for (const id of Object.keys(s.shares)) release(id); s.follow = null; }
    await save();
    toPanel({ type: "state", room: m.room, chat: m.chat, follow: s.follow });
  },
  open: (m) => openShare(m.id, m.url, m.front),
  go: (m) => tell(m.id, m.url),
  strayed(m) { if (s.shares[m.id]) { s.shares[m.id].strayed = true; return save(); } },
  async shared(m) {
    const old = shareOf(m.tab);
    if (old && old !== m.id) delete s.shares[old];
    s.shares[m.id] = { tab: m.tab, room: m.url, at: m.url, told: 0, strayed: false };
    await save();
    await inject(m.tab);
    await looking();
  },
  release(m) { release(m.id); return save(); },
  media: (m) => forward(m),
  point: (m) => forward(m),
  note: (m) => forward(m),
  left: (m) => { for (const x of Object.values(s.shares)) toTab(x.tab, m); },
};
function forward(m) { const share = s.shares[m.id]; if (share && !share.strayed) toTab(share.tab, m); }
function release(id) { if (s.shares[id]) { toTab(s.shares[id].tab, { type: "stop" }); delete s.shares[id]; } }

/** [front]: true shows it; "ask" only if I'm looking at gng or another of the room's pages, not at something else. */
async function openShare(id, url, front) {
  const known = s.shares[id], tab = known && await chrome.tabs.get(known.tab).catch(() => null);
  const gng = s.gng != null && await chrome.tabs.get(s.gng).catch(() => null), windowId = tab?.windowId ?? gng?.windowId;
  if (front === "ask") {
    const [now] = await chrome.tabs.query({ active: true, ...(windowId != null ? { windowId } : { lastFocusedWindow: true }) });
    front = !!now && (now.id === s.gng || !!shareOf(now.id));
  }
  if (tab) {
    if (front) { await chrome.tabs.update(tab.id, { active: true }); await chrome.windows.update(tab.windowId, { focused: true }); }
    return;
  }
  const made = await chrome.tabs.create({ url, active: !!front, ...(gng && { windowId: gng.windowId, index: gng.index + 1 }) });
  s.shares[id] = { tab: made.id, room: url, at: null, told: Date.now(), strayed: false };
  await save();
  await looking();
}
/** Everyone goes to [url], this tab too. */
async function tell(id, url) {
  const share = s.shares[id];
  if (!share) return;
  Object.assign(share, { room: url, strayed: false });
  if (share.at !== url) {
    share.told = Date.now();
    delete touched[share.tab];
    await chrome.tabs.update(share.tab, { url }).catch(() => {});
  }
  await save();
}

// --- from the side panel --------------------------------------------------------------------------------------------------

const panel = {
  hello() { if (s.gng == null) toPanel({ type: "state", room: null, chat: null }); else toPage({ type: "panel" }); },
  async share() {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab?.url) toPage({ type: "share", url: tab.url, title: "", tab: tab.id });
    else toPanel({ type: "error", text: "This page can't be shared" });
  },
  open: (m) => openShare(m.id, m.url, true),
  async gng() {
    const tab = s.gng != null && await chrome.tabs.get(s.gng).catch(() => null);
    if (tab) { await chrome.tabs.update(tab.id, { active: true }); await chrome.windows.update(tab.windowId, { focused: true }); }
    else await chrome.tabs.create({ url: GNG });
  },
  follow: (m) => follow(m.sid),
  say: (m) => toPage({ type: "say", text: m.text }),
  together: (m) => toPage({ type: "together", on: m.on }),
  close: (m) => toPage({ type: "close", id: m.id }),
  leave: () => toPage({ type: "leave" }),
};
async function follow(sid) {
  s.follow = sid;
  await save();
  for (const x of Object.values(s.shares)) toTab(x.tab, { type: "follow", sid });
  toPanel({ type: "follow", sid });
}

// --- the tabs themselves ---------------------------------------------------------------------------------------------------

async function inject(tabId, frameId) {
  const target = frameId == null ? { tabId, allFrames: true } : { tabId, frameIds: [frameId] };
  await chrome.scripting.executeScript({ target, files: ["agent.js"], injectImmediately: true }).catch(() => {});
}
chrome.webNavigation.onDOMContentLoaded.addListener((d) => inTurn(async () => {
  if (!shareOf(d.tabId)) return;
  if (/^https:\/\/([\w-]+\.)*netflix\.com\//.test(d.url)) await chrome.scripting.executeScript({ target: { tabId: d.tabId, frameIds: [d.frameId] }, files: ["netflix.js"], world: "MAIN" }).catch(() => {});
  await inject(d.tabId, d.frameId);
}));

/**
 * A shared tab went somewhere. If that was me, everyone follows. If it's the site sending this browser on (to a
 * country's version, say) right after it was told to go there, it isn't: two browsers would chase each other forever.
 */
const moved = (d) => d.frameId === 0 && inTurn(async () => {
  const id = shareOf(d.tabId), share = s.shares[id];
  if (!share || (share.at === d.url && !share.strayed)) return;
  share.at = d.url;
  if (share.room === d.url) { share.strayed = false; return save(); }
  const typed = ["typed", "generated", "auto_bookmark", "keyword"].includes(d.transitionType) || d.transitionQualifiers?.includes("forward_back");
  const mine = Date.now() - (touched[d.tabId] ?? 0) < TOUCH_MS, quiet = Date.now() - share.told < REDIRECTS_MS;
  if (typed || mine || !quiet) {
    Object.assign(share, { room: d.url, strayed: false });
    toPage({ type: "go", id, url: d.url });
  }
  await save();
});
chrome.webNavigation.onCommitted.addListener(moved);
chrome.webNavigation.onHistoryStateUpdated.addListener(moved);
chrome.webNavigation.onReferenceFragmentUpdated.addListener(moved);

/** Tells the others which page I'm looking at. */
async function looking() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab) toPage({ type: "look", id: shareOf(tab.id) ?? null });
}
chrome.tabs.onActivated.addListener(() => inTurn(looking));
chrome.windows.onFocusChanged.addListener((w) => { if (w !== chrome.windows.WINDOW_ID_NONE) inTurn(looking); });
chrome.tabs.onRemoved.addListener((tabId) => inTurn(async () => {
  delete touched[tabId];
  const id = shareOf(tabId);
  if (id) { delete s.shares[id]; toPage({ type: "closed", id }); return save(); }
  if (tabId !== s.gng) return;
  for (const x of Object.keys(s.shares)) release(x);
  Object.assign(s, { gng: null, follow: null });
  chrome.alarms.clear("tick");
  await save();
  toPanel({ type: "state", room: null, chat: null });
}));
// Chrome slows down tabs nobody looks at, and gng's may be one while you're on a shared page.
chrome.alarms.onAlarm.addListener(() => inTurn(() => toPage({ type: "tick" })));
