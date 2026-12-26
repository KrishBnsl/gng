// Where people are on the map, by the same rules as the phone app (core/Geo.kt, core/MapPins.kt, core/Presence.kt).
const rad = (d) => (d * Math.PI) / 180;
export const CAMPUS = { lat: 28.7499, lng: 77.117 };
const STALE_MS = 45 * 60_000, HIDE_MS = 6 * 3600_000;

export function distance(a, b) {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6_371_000 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
/** The pinned spot a point is in. Where they overlap the smallest wins, then the closest. */
export const spotAt = (point, zones) => zones.map((z) => [z, distance(point, z)]).filter(([z, d]) => d <= z.radius_m)
  .sort(([a, x], [b, y]) => a.radius_m - b.radius_m || x - y)[0]?.[0] ?? null;

export function ago(then, now = Date.now()) {
  const m = Math.max(0, Math.floor((now - then) / 60_000));
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 24 * 60 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`;
}
/** Who to draw, and where. Someone sharing only their spot is drawn on the spot, never where they really are. */
export function pins(rows, now = Date.now()) {
  return rows.flatMap((r) => {
    const at = Date.parse(r.updated_at), live = r.lat != null && r.lng != null;
    if (now - at > HIDE_MS || (!live && r.zone_lat == null)) return [];
    return [{ userId: r.user_id, lat: live ? r.lat : r.zone_lat, lng: live ? r.lng : r.zone_lng, live, spot: r.zone_name, ago: ago(at, now), stale: now - at > STALE_MS }];
  });
}
/** People in the same place would hide each other, so they stand in a ring. Offsets in avatar widths. */
export function fanOut(list) {
  const places = new Map(), out = new Map();
  for (const p of list) { const k = `${Math.round(p.lat * 1e4)},${Math.round(p.lng * 1e4)}`; places.set(k, [...(places.get(k) ?? []), p.userId]); }
  for (const ids of places.values()) {
    const n = ids.length, radius = n > 1 ? 0.425 / Math.sin(Math.PI / n) : 0, start = n === 2 ? 0 : -Math.PI / 2;
    ids.sort().forEach((id, i) => out.set(id, [radius * Math.cos(start + (2 * Math.PI * i) / n), radius * Math.sin(start + (2 * Math.PI * i) / n)]));
  }
  return out;
}
export const howFar = (m) => (m < 50 ? "right here" : m < 1000 ? `${Math.floor(m / 10) * 10} m away` : `${(m / 1000).toFixed(1)} km away`);
/** The same place in a maps app or site. */
export const mapsLink = ({ lat, lng }) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
