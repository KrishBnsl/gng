// GIFs and stickers from GIPHY. Their rules: ask them straight from the browser, show their files from their
// address, and don't keep copies. So a chosen one is sent as an (encrypted) address, not as a file.
import * as config from "./config.js";

export const online = () => !!config.GIPHY_KEY;
/** Only GIPHY's own files are ever shown this way, so nobody can send an address that tells them who looked. */
export const isGiphy = (url) => { try { const u = new URL(url); return u.protocol === "https:" && /^(media\d*|i)\.giphy\.com$/.test(u.hostname); } catch { return false; } };

/** A page of results for [q], or what's popular. [kind] is "gif" or "sticker". */
export async function find(kind, q, offset = 0) {
  const url = new URL(`https://api.giphy.com/v1/${kind === "sticker" ? "stickers" : "gifs"}/${q ? "search" : "trending"}`);
  url.search = new URLSearchParams({ api_key: config.GIPHY_KEY, limit: "24", offset: String(offset), rating: "pg-13", ...(q && { q: q.slice(0, 50) }) });
  const r = await fetch(url, { credentials: "omit" });
  if (r.status === 429) throw new Error("Too many GIF searches right now. Try again in a while.");
  if (!r.ok) throw new Error("GIPHY isn't answering right now");
  const { data } = await r.json();
  return data.flatMap(({ title, url: page, images: { fixed_width: small, downsized } }) => {
    const full = downsized?.url ? downsized : small, look = small?.webp || small?.url;
    if (!isGiphy(look) || !isGiphy(full.url)) return [];
    return [{ look, w: Number(small.width), h: Number(small.height), title: title || (kind === "sticker" ? "Sticker" : "GIF"),
      // Older versions of the phone app show the text: a link to it.
      payload: { t: "text", text: page, gif: { url: full.url, w: Number(full.width), h: Number(full.height), ...(kind === "sticker" && { sticker: true }) } } }];
  });
}
