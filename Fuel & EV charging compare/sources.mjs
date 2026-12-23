import { readFileSync } from 'node:fs';
import zlib from 'node:zlib';
import { fetchJSON, fetchText, UserError } from '../shared/http.mjs';
import { distanceKm } from '../shared/geo.mjs';
import { norm } from '../shared/places.mjs';

const read = name => JSON.parse(readFileSync(new URL(`./data/${name}.json`, import.meta.url)));
const osm = read('stations'), cng = read('cng');
export const brandPrices = read('brand-prices');
export const PRIVATE = ['Nayara', 'Jio-bp', 'Shell'];

export const PPAC_PAGE = 'https://ppac.gov.in/retail-selling-price-rsp-of-petrol-diesel-and-domestic-lpg/rsp-of-petrol-and-diesel-in-metro-cities-since-16-6-2017';
export const GUJGAS_PAGE = 'https://www.gujarat-energy.com/check-gas-price/';
const GUJGAS_API = 'https://www.gujarat-energy.com/page-cng-png-price-data.php';
const METROS = ['Delhi', 'Mumbai', 'Chennai', 'Kolkata'];
const UA = { 'user-agent': 'New-Compares/0.1 (local prototype)' };
export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

function inflate(chunk) {
  try { return zlib.inflateSync(chunk, { finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString('latin1'); } catch { return ''; }
}

// Each date appears twice in the table: petrol for the four metros, then diesel.
export function parsePpac(pdf) {
  const days = new Map();
  for (const [, stream] of pdf.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)endstream/g)) {
    const text = [...inflate(Buffer.from(stream, 'latin1')).matchAll(/BT([\s\S]*?)ET/g)]
      .map(([, block]) => [...block.matchAll(/\(((?:\\.|[^\\)])*)\)/g)].map(m => m[1]).join('').trim())
      .filter(Boolean).join(' ');
    for (const m of text.matchAll(/(\d{2}-[A-Z][a-z]{2}-\d{2})((?:\s+\d{2,3}\.\d{2}){4})/g)) {
      const prices = m[2].trim().split(/\s+/).map(Number);
      const row = days.get(m[1]) ?? [];
      if (row.length < 2) days.set(m[1], [...row, prices]);
    }
  }
  const latest = [...days].filter(([, r]) => r.length === 2).sort((a, b) => Date.parse(b[0].replaceAll('-', ' ')) - Date.parse(a[0].replaceAll('-', ' ')))[0];
  if (!latest) throw new Error('PPAC table not readable');
  const [date, [petrol, diesel]] = latest;
  return { date, petrol: Object.fromEntries(METROS.map((c, i) => [c, petrol[i]])), diesel: Object.fromEntries(METROS.map((c, i) => [c, diesel[i]])) };
}

export const ppacLink = html => html.match(/https:\/\/ppac\.gov\.in\/uploads\/page-images\/[^"'\s]*DailyPriceMSHSD_Metro[^"'\s]*\.pdf/)?.[0] ?? null;

let ppacCache;
// The shared fetcher decodes text, which would corrupt a PDF.
async function ppac() {
  if (ppacCache && ppacCache.until > Date.now()) return ppacCache.value;
  const url = ppacLink(await fetchText(PPAC_PAGE, { ttl: 3600 }));
  if (!url) throw new Error('PPAC price file not found');
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`ppac.gov.in answered ${res.status}`);
  const value = { ...parsePpac(Buffer.from(await res.arrayBuffer())), url };
  ppacCache = { value, until: Date.now() + 3600_000 };
  return value;
}

export function metroOf(place) {
  if (place.state === 'Delhi') return 'Delhi';
  const names = [place.city, place.district].map(s => String(s ?? '').replace(/ (City|Suburban|District|Corporation).*$/i, ''));
  return ['Mumbai', 'Chennai', 'Kolkata'].find(m => names.includes(m)) ?? null;
}

export function parseGujaratGas(json) {
  const price = Number(json?.data?.price);
  if (!(price > 30 && price < 300)) throw new Error('Gujarat Gas gave no price');
  return { price, wef: json.data.wef ?? null };
}

// Ahmedabad and Vadodara are mainly served by other sellers.
export const gujGasApplies = place => place.state === 'Gujarat' && !/ahmedabad|ahmadabad|vadodara/i.test(`${place.city} ${place.district}`);

async function gujGas() {
  const post = fields => fetchJSON(GUJGAS_API, { method: 'POST', ttl: 3600, gap: 500, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: String(new URLSearchParams(fields)) });
  const states = await post({ segment: 'cng' });
  const location = states.data.find(s => s.name === 'Gujarat').id;
  const districts = await post({ segment: 'cng', location });
  return parseGujaratGas(await post({ segment: 'cng', location, district: districts.data[0].id }));
}

export const CORE_PAGE = 'https://energy.thecore.in/fuel/prices';
const core = () => fetchJSON('https://energy.thecore.in/api/india-state-prices', { ttl: 3600 });
const trim = s => String(s ?? '').replace(/\s*\(.*\)/, '').replace(/ (tehsil|tahsil|taluk|district|city|city corporation|municipal corporation)$/i, '');
const spots = place => [place.city, place.district].map(s => norm(trim(s))).filter(Boolean);

// The city, else the district, else the state's own figure.
export function fromCore(feed, place) {
  const state = norm(place.state), usable = c => c.petrol > 50 && c.diesel > 50;
  const near = feed.allCities.filter(c => norm(c.state) === state && usable(c));
  const hit = spots(place).map(n => near.find(c => norm(c.name) === n)).find(Boolean);
  const whole = Object.values(feed.states).find(c => norm(c.name) === state && usable(c));
  const found = hit ?? whole;
  return {
    found: found && { petrol: found.petrol, diesel: found.diesel, where: hit ? hit.name : `${whole.name} as a whole` },
    region: near.map(c => ({ name: c.name, petrol: c.petrol, diesel: c.diesel, here: c === hit })).sort((a, b) => a.petrol - b.petrol),
    date: feed.fetchedAt.slice(0, 10),
  };
}

export function cngFor(place, list = cng.areas) {
  const names = spots(place), state = norm(place.state);
  const here = list.filter(a => norm(a.state) === state && names.includes(norm(trim(a.district))));
  if (!here.length) return null;
  const first = here.find(a => names.some(n => norm(a.area).includes(n))) ?? here[0];
  const others = here.filter(a => a.seller !== first.seller).map(a => `${a.seller} ₹${a.price}`);
  return { ...first, others: [...new Set(others)] };
}

// Fetches only the sources that these places need.
export async function priceBook(places, get = { ppac, gujGas, core }) {
  const metro = places.some(metroOf), guj = places.some(gujGasApplies);
  const [p, g, c] = await Promise.allSettled([metro ? get.ppac() : null, guj ? get.gujGas() : null, get.core()]);
  const unavailable = [];
  if (metro && p.status === 'rejected') unavailable.push({ name: 'The government price file', reason: p.reason.message, url: PPAC_PAGE });
  if (c.status === 'rejected') unavailable.push({ name: 'The city price feed', reason: c.reason.message, url: CORE_PAGE });
  return { ppac: p.value ?? null, gas: g.value ?? null, core: c.value ?? null, unavailable };
}

// The published figure for a town or district, never for one pump.
export function areaPrice(place, fuel, book) {
  const unknown = (reason, url) => ({ price: null, reason, url });
  if (fuel === 'cng') {
    if (book.gas && gujGasApplies(place)) return { price: book.gas.price, basis: 'live', where: 'Gujarat Gas', label: `Gujarat Gas, in force from ${book.gas.wef}`, source_url: GUJGAS_PAGE, checked_on: today() };
    const filed = cngFor(place);
    if (!filed) return unknown('The gas regulator lists no CNG seller for this district.', cng.source_url);
    return { price: filed.price, basis: 'published', where: `${filed.district.replace(/ district$/i, '')} district`, label: `${filed.seller}, filed with the gas regulator, last changed ${filed.since}${filed.others.length ? `. Also sold here by ${filed.others.join(', ')}` : ''}`, source_url: cng.source_url, checked_on: cng.checked_on };
  }
  const metro = metroOf(place);
  if (metro && book.ppac) return { price: book.ppac[fuel][metro], basis: 'live', where: `${metro} city`, label: `${metro}, government figure for ${book.ppac.date}`, source_url: book.ppac.url, checked_on: today() };
  const found = book.core && fromCore(book.core, place);
  if (!found?.found) return unknown('No price found today. Type the price on the pump.', CORE_PAGE);
  const whole = found.found.where.endsWith(' as a whole');
  return { price: found.found[fuel], basis: 'live', where: whole ? `${place.state} state` : `${found.found.where} city`, label: `${found.found.where}, from The Core's India Energy Tracker`, source_url: CORE_PAGE, checked_on: found.date };
}

const longDate = iso => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

// kind: 'area' is the state-run town or district figure; private brands are only 'reported' or 'estimate'.
export function stationPrice(station, fuel, book, list = brandPrices) {
  const area = areaPrice({ state: station.state, district: station.district, city: station.district }, fuel, book);
  if (!PRIVATE.includes(station.brand)) {
    if (!area.price) return { price: null, kind: 'unknown', label: 'No price is published for this district.' };
    const { price, basis, source_url, checked_on } = area;
    return { price, kind: 'area', label: `${area.where} price`, basis, source_url, checked_on };
  }
  const gap = price => (area.price ? Math.round((price - area.price) * 100) / 100 : null);
  const rows = list.prices.filter(r => r.brand === station.brand && r.state === station.state && r[fuel] != null);
  const own = rows.find(r => r.district && norm(r.district) === norm(station.district)) ?? rows.find(r => !r.district);
  if (own) return { price: own[fuel], kind: 'reported', basis: 'published', gap: gap(own[fuel]), source_url: own.source_url, checked_on: own.checked_on,
    label: `Reported on ${longDate(own.reported_on)} by ${own.by}, may have changed`, note: own.note ?? null };
  const rise = list.changes.find(r => r.brand === station.brand && r[fuel] != null);
  if (rise && area.price && fuel !== 'cng') {
    const price = Math.round((area.price + rise[fuel]) * 100) / 100;
    return { price, kind: 'estimate', basis: 'estimated', gap: gap(price), source_url: rise.source_url, checked_on: rise.checked_on,
      label: `Our estimate: ₹${area.price} state-run price here, ${rise.sum.replace('{n}', rise[fuel])}`, note: null };
  }
  return { price: null, kind: 'unknown', label: `${station.brand} sets its own price. None has been reported for this district.` };
}

export async function prices(place, get) {
  const book = await priceBook([place], get);
  const out = Object.fromEntries(['petrol', 'diesel', 'cng'].map(fuel => [fuel, areaPrice(place, fuel, book)]));
  const cities = book.core && fromCore(book.core, place);
  return { prices: out, unavailable: book.unavailable, region: cities && { state: place.state, places: cities.region, source_url: CORE_PAGE, checked_on: cities.date, basis: 'live' } };
}

const BRANDS = [['IndianOil', /indian ?oil|india oil|\bioc(l)?\b|^io$|\bibp\b/i], ['BPCL', /bharath?(?![a-z])|bharath? ?petr|\bbpcl?\b/i],
  ['HPCL', /hindusth?an ?pe|\bhpc?l?\b|\bh[ .]p\b/i], ['Nayara', /nayara|essar/i], ['Jio-bp', /\bjio|reliance/i], ['Shell', /\bshell\b/i]];
export const brandOf = text => BRANDS.find(([, re]) => re.test(text ?? ''))?.[0] ?? null;

const LPG = /\blpg\b|auto ?lpg|auto ?gas|go ?gas\b|gogas|aegis|elf gas|super ?gas|\bindane\b(?! oil)|gas (agency|godown)/i;
const CNG_ONLY = /\b(igl|mgl|mngl|gail|hcg)\b|indraprastha|mahanagar gas|adani (total )?gas|gujarat gas|torrent|sabarmati|\bcng\b/i;
const LIQUID = /petrol|petroleum|diesel|indian ?oil|bharat|hindustan|\bhp\b/i;

// Tidies one stored station: its brand, a plain name, and whether it sells LPG or CNG only.
export function tidy(s) {
  if (s.kind !== 'fuel') return s;
  const text = `${s.name} ${s.brand === 'Not listed' ? '' : s.brand}`;
  const known = brandOf(s.brand === 'Not listed' ? s.name : s.brand) ?? brandOf(s.name);
  // Neither sells petrol under these names in India; they are usually a mistyped Bharat Petroleum or a lubricant sign.
  const brand = known ?? (/^(bp|petronas)$/i.test(s.brand) ? 'Not listed' : s.brand);
  const only = LPG.test(text) && !/petrol|diesel/i.test(text.replace(LPG, '')) ? 'lpg' : CNG_ONLY.test(text) && !LIQUID.test(text) ? 'cng' : null;
  const name = brand === 'Not listed' && /^(fuel|petrol|gas)?[ -]*(pump|pumb|bunk|station)?$/i.test(s.name.trim()) ? 'Pump, brand not known' : s.name;
  return { ...s, brand, name, only, cng: s.cng || only === 'cng' };
}
export const sells = (s, fuel) => s.kind === 'fuel' && s.only !== 'lpg' && (fuel === 'cng' ? Boolean(s.cng) : s.only !== 'cng');
const stored = osm.stations.map(tidy);

const SOCKETS = { type2: 'Type 2', type2_combo: 'CCS2', chademo: 'CHAdeMO', type1: 'Type 1', type1_combo: 'CCS1', bs1363: '3-pin socket', typee: 'Domestic socket', type2_cable: 'Type 2 cable', 'gb_dc': 'GB/T DC', gb_ac: 'GB/T AC' };

export function parseStations(json) {
  if (!Array.isArray(json?.elements)) throw new Error('OpenStreetMap sent no station list');
  return json.elements.flatMap(el => {
    const t = el.tags ?? {}, lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
    if (lat == null || !['fuel', 'charging_station'].includes(t.amenity)) return [];
    const kind = t.amenity === 'fuel' ? 'fuel' : 'charger';
    // Brand and operator outrank the name: a charger at a BPCL pump may be run by someone else.
    const owner = t.brand ?? t.operator ?? null;
    const known = brandOf(owner ?? t.name);
    const connectors = Object.keys(t).flatMap(k => {
      const m = k.match(/^socket:([a-z0-9_]+)$/);
      if (!m || t[k] === 'no') return [];
      return [{ type: SOCKETS[m[1]] ?? m[1], count: /^\d+$/.test(t[k]) ? Number(t[k]) : null, power: t[`${k}:output`] ?? null }];
    });
    return [{
      id: `${el.type}-${el.id}`, kind, lat, lon,
      name: t['name:en'] ?? t.name ?? owner ?? (kind === 'fuel' ? 'Fuel pump' : 'EV charger'),
      brand: known ?? owner ?? 'Not listed',
      cng: t['fuel:cng'] === 'yes',
      connectors,
      power: t['charging_station:output'] ?? connectors.find(c => c.power)?.power ?? null,
      hours: t.opening_hours ?? null,
      from: 'OpenStreetMap',
    }];
  });
}

export function mergeOcm(stations, ocm) {
  const out = [...stations];
  for (const poi of Array.isArray(ocm) ? ocm : []) {
    const a = poi.AddressInfo ?? {};
    const point = { lat: a.Latitude, lon: a.Longitude };
    if (typeof point.lat !== 'number' || typeof point.lon !== 'number') continue;
    const connectors = (poi.Connections ?? []).map(c => ({ type: c.ConnectionType?.Title ?? 'Not listed', count: c.Quantity ?? null, power: c.PowerKW ? `${c.PowerKW} kW` : null }));
    const operator = poi.OperatorInfo?.Title && !/unknown/i.test(poi.OperatorInfo.Title) ? poi.OperatorInfo.Title : null;
    const i = out.findIndex(s => s.kind === 'charger' && distanceKm(s, point) <= 0.05);
    if (i >= 0) {
      const s = out[i];
      out[i] = { ...s, brand: s.brand === 'Not listed' && operator ? brandOf(operator) ?? operator : s.brand,
        connectors: s.connectors.length ? s.connectors : connectors, power: s.power ?? connectors.find(c => c.power)?.power ?? null, from: 'OpenStreetMap and Open Charge Map' };
    } else {
      out.push({ id: `ocm-${poi.ID}`, kind: 'charger', ...point, name: a.Title ?? 'EV charger', brand: operator ? brandOf(operator) ?? operator : 'Not listed',
        cng: false, connectors, power: connectors.find(c => c.power)?.power ?? null, hours: null, from: 'Open Charge Map' });
    }
  }
  return out;
}

export const nearby = (stations, you, radius) => stations
  .map(s => ({ ...s, km: Math.round(distanceKm(you, s) * 100) / 100 }))
  .filter(s => s.km <= radius).sort((a, b) => a.km - b.km);

export const allStations = () => stored;

// Stations come from a stored copy of OpenStreetMap; refresh.mjs renews it.
export async function stations(place, radius, key = process.env.OPENCHARGEMAP_KEY) {
  if (place.lat == null) throw new UserError('That pincode has no map position. Try an address or latitude and longitude.');
  const unavailable = [];
  let list = stored;
  if (key) {
    try {
      list = mergeOcm(nearby(list, place, radius), await fetchJSON(`https://api.openchargemap.io/v3/poi?countrycode=IN&latitude=${place.lat}&longitude=${place.lon}&distance=${radius}&distanceunit=KM&maxresults=200`, { ttl: 86400, headers: { 'X-API-Key': key } }));
    } catch (err) { unavailable.push({ name: 'Open Charge Map', reason: err.message, url: 'https://openchargemap.org' }); }
  }
  return { stations: nearby(list, place, radius), unavailable, ocm: Boolean(key), asOf: osm.checked_on };
}
