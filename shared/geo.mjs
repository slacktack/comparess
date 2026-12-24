import { readFileSync } from 'node:fs';
import { fetchJSON, UserError } from './http.mjs';
import { norm } from './places.mjs';

const OSM = 'https://nominatim.openstreetmap.org';
// Nominatim allows one request a second.
const osm = path => fetchJSON(`${OSM}${path}&format=jsonv2&addressdetails=1&accept-language=en`, { ttl: 86400, gap: 1100 });

function fromOSM(place, matched) {
  if (!place?.address) throw new UserError('No place found there. Try a 6-digit pincode.');
  const a = place.address;
  if (a.country_code !== 'in') throw new UserError('That location is outside India.');
  return {
    label: place.display_name,
    matched,
    pincode: a.postcode?.replace(/\s/g, '') ?? null,
    city: a.city ?? a.town ?? a.municipality ?? a.village ?? a.county ?? a.state_district ?? null,
    district: a.state_district ?? a.county ?? null,
    state: a.state ?? null,
    lat: Number(place.lat),
    lon: Number(place.lon),
  };
}

export function parsePoint(text) {
  const m = text.match(/^\s*(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/);
  if (!m) return null;
  const [lat, lon] = [Number(m[1]), Number(m[2])];
  if (lat < 6 || lat > 38 || lon < 68 || lon > 98) throw new UserError('Those coordinates are outside India. Use latitude, longitude.');
  return { lat, lon };
}

// One line a pincode: pin|district|state|place;place. Built by refresh.mjs.
const list = (() => {
  let made;
  return () => made ??= (() => {
    const pins = new Map(), places = [], districts = new Map();
    for (const line of readFileSync(new URL('./pincodes.txt', import.meta.url), 'utf8').trim().split('\n')) {
      const [pin, district, state, names] = line.split('|');
      const row = { pin, district, state, names: names.split(';') };
      pins.set(pin, row);
      districts.set(`${district}, ${state}`, row);
      for (const name of row.names) places.push({ name, row, low: name.toLowerCase(), hay: ` ${name} ${district} ${state}`.toLowerCase().replace(/[(.,-]/g, ' ') });
    }
    return { pins, places, districts };
  })();
})();
const placeText = (name, row) => `${name}, ${name === row.district ? '' : `${row.district} `}${row.pin}`;

async function fromPincode(pin) {
  const [post, places] = await Promise.allSettled([
    fetchJSON(`https://api.postalpincode.in/pincode/${pin}`, { ttl: 86400, timeout: 4000 }),
    osm(`/search?countrycodes=in&limit=1&postalcode=${pin}`),
  ]);
  const row = list().pins.get(pin);
  const office = post.value?.[0]?.PostOffice?.[0] ?? (row && { District: row.district, State: row.state });
  const place = places.value?.[0];
  if (!office && !place) {
    if (post.status === 'rejected' || places.status === 'rejected') throw new Error('Pincode lookup is down');
    throw new UserError(`Pincode ${pin} was not found.`);
  }
  const geo = place ? fromOSM(place, 'pincode') : { label: `${pin}, ${office.District}, ${office.State}`, matched: 'pincode', city: office.District, lat: null, lon: null };
  return { ...geo, pincode: pin, district: office?.District ?? geo.district, state: office?.State ?? geo.state };
}

// Instant suggestions from the stored list: [{ text, main, sub }]. `text` is what locate() takes back.
export function suggest(text) {
  const q = String(text ?? '').trim().toLowerCase().slice(0, 100);
  const { pins, places, districts } = list();
  if (/^\d{2,6}$/.test(q)) {
    const out = [];
    for (const [pin, row] of pins) {
      if (pin.startsWith(q)) out.push({ text: placeText(row.names[0], row), main: pin, sub: `${row.names.slice(0, 3).join(', ')}. ${row.district}, ${row.state}` });
      if (out.length === 8) break;
    }
    return out;
  }
  if (q.length < 2 || /^[\d\s.,-]+$/.test(q)) return [];
  const words = q.split(/[\s,.-]+/).filter(Boolean), city = norm(q), out = [];
  for (const [label, row] of districts) {
    if (row.district.toLowerCase().startsWith(q) || norm(row.district) === city) out.push({ text: label, main: row.district, sub: `${row.state}, whole district` });
  }
  const seen = new Set(), found = [];
  for (const p of places) {
    if (!words.every(w => p.hay.includes(` ${w}`)) || !` ${p.low}`.includes(` ${words[0]}`)) continue;
    const key = `${p.low}|${p.row.district}`;
    if (seen.has(key)) continue;
    seen.add(key);
    found.push({ ...p, score: (p.low === words[0] || p.low === q ? 0 : p.low.startsWith(q) ? 1 : 2) * 100 + p.name.length });
  }
  found.sort((a, b) => a.score - b.score);
  return [...out.slice(0, 2), ...found.slice(0, 6).map(({ name, row }) => ({ text: placeText(name, row), main: name, sub: `${row.district}, ${row.state} ${row.pin}` }))];
}

export function pincodeInfo(pin) {
  const row = list().pins.get(String(pin ?? '').trim());
  return row ? { district: row.district, state: row.state } : null;
}

// Points for labels offered by streets(), so a picked one resolves exactly.
const offered = new Map();

// Streets, buildings and landmarks. Photon allows search-as-you-type; Nominatim does not.
export async function streets(text) {
  const q = String(text ?? '').trim().slice(0, 200);
  if (q.length < 3 || /^[\d\s.,-]+$/.test(q)) return [];
  const found = await fetchJSON(`https://photon.komoot.io/api/?lang=en&limit=8&bbox=68,6,98,38&q=${encodeURIComponent(q)}`, { ttl: 86400, timeout: 5000 });
  if (offered.size > 5000) offered.clear();
  const out = new Map();
  for (const { properties: p, geometry } of found.features ?? []) {
    if (p.countrycode !== 'IN') continue;
    const parts = [...new Set([p.name, p.street, p.district, p.city, p.county, p.state, p.postcode].filter(Boolean))], label = parts.join(', ');
    if (out.has(label)) continue;
    offered.set(label, { lat: geometry.coordinates[1], lon: geometry.coordinates[0] });
    out.set(label, { text: label, main: parts[0], sub: parts.slice(1).join(', ') });
  }
  return [...out.values()].slice(0, 5);
}

const reverse = async point => ({ ...fromOSM(await osm(`/reverse?lat=${point.lat}&lon=${point.lon}`), 'coordinates'), ...point });

// Accepts "560001", "12.97, 77.59", an address, or a `text` from suggest() or streets().
export async function locate(text) {
  const q = String(text ?? '').trim().slice(0, 300);
  if (q.length < 3) throw new UserError('Enter a pincode, an address, or latitude and longitude.');
  if (/^\d{3}\s?\d{3}$/.test(q)) return fromPincode(q.replace(/\s/g, ''));
  const point = parsePoint(q);
  if (point) return reverse(point);
  const pin = q.match(/(?<!\d)\d{6}$/)?.[0], row = list().pins.get(pin);
  if (row?.names.some(name => placeText(name, row) === q)) return { ...await fromPincode(pin), label: q };
  // A hosted copy may answer from a fresh process, so ask Photon again for the label it gave.
  if (!offered.has(q)) await streets(q).catch(() => {});
  if (offered.has(q)) return { ...await reverse(offered.get(q)), label: q, matched: 'address' };
  const [place] = await osm(`/search?countrycodes=in&limit=1&q=${encodeURIComponent(q)}`);
  return !place && row ? fromPincode(pin) : fromOSM(place, 'address');
}

export function distanceKm(a, b) {
  const rad = d => d * Math.PI / 180;
  const s = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(s));
}
