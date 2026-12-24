import { fetchText } from '../shared/http.mjs';
import { distanceKm, pincodeInfo } from '../shared/geo.mjs';

export const IOCL_PAGE = 'https://locator.iocl.com/';
export const ioclUrl = (lat, lon, page = 1) => `${IOCL_PAGE}?${new URLSearchParams({
  lat: String(lat), long: String(lon), shared: '', page: String(page),
})}`;

const decode = value => String(value ?? '').replace(/&amp;/g, '&').replace(/&#0?39;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');
const clean = value => String(value ?? '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();

export function parseIocl(html) {
  const out = [];
  for (const chunk of String(html ?? '').split('<div class="store-info-box">').slice(1)) {
    const lat = Number((chunk.match(/outlet-latitude"\s+value="([^"]+)"/) ?? [])[1]);
    const lon = Number((chunk.match(/outlet-longitude"\s+value="([^"]+)"/) ?? [])[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const name = decode((chunk.match(/data-track-event-business-alternate-name="([^"]*)"/) ?? [])[1]).trim();
    const address = clean(decode((chunk.match(/<li class="outlet-address">[\s\S]*?<div class="info-text">([\s\S]*?)<\/div>/) ?? [])[1]
      ?.replace(/<br\s*\/?>/gi, ', ').replace(/<[^>]+>/g, ' ')));
    const pincode = (address.match(/(\d{6})\s*$/) ?? [])[1] ?? null;
    const area = pincode ? pincodeInfo(pincode) : null;
    const state = area?.state ?? (clean(decode((chunk.match(/data-track-event-state="([^"]*)"/) ?? [])[1])) || null);
    const code = (chunk.match(/-(\d+)\/Home\b/) ?? [])[1];
    if (!name) continue;
    out.push({
      id: code ? `iocl-${code}` : `iocl-${lat.toFixed(4)}-${lon.toFixed(4)}`,
      kind: 'fuel', lat, lon, name, brand: 'IndianOil',
      cng: false, connectors: [], power: null, hours: null,
      from: 'IndianOil locator', district: area?.district ?? null, state, pincode,
    });
  }
  return out;
}

export async function ioclNear(place, { get = fetchText, pages = 4 } = {}) {
  if (place?.lat == null || place?.lon == null) return [];
  const found = new Map();
  for (let page = 1; page <= pages; page++) {
    const html = await get(ioclUrl(place.lat, place.lon, page), { ttl: 3600, gap: 1000, timeout: 15000 });
    for (const station of parseIocl(html)) if (!found.has(station.id)) found.set(station.id, station);
    if (!html.includes(`page=${page + 1}`)) break;
  }
  return [...found.values()];
}

export function mergeIocl(stations, additions) {
  const out = [...stations];
  for (const add of additions ?? []) {
    const i = out.findIndex(s => s.kind === 'fuel' && distanceKm(s, add) <= 0.08);
    if (i < 0) { out.push(add); continue; }
    const old = out[i];
    out[i] = { ...old,
      name: old.brand === 'Not listed' ? add.name : old.name,
      brand: old.brand === 'Not listed' ? add.brand : old.brand,
      from: old.from === 'OpenStreetMap' ? 'OpenStreetMap and IndianOil locator' : old.from,
      district: old.district || add.district, state: old.state || add.state };
  }
  return out;
}
