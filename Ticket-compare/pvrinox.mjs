// PVR INOX. Only these four read paths may ever be requested.
import { distanceKm } from '../shared/geo.mjs';
import { round } from '../shared/money.mjs';

export const PVR_HOME = 'https://www.pvrcinemas.com/';
export const PVR_NAME = 'PVR INOX direct';
const ALLOWED = [/^v1\/booking\/content\/(city|search|msessions)$/, /^v1\/booking\/ticketing\/seatlayout$/];

export function pvrUrl(path) {
  if (!ALLOWED.some(r => r.test(path))) throw new Error(`Path not allowed: ${path}`);
  return `https://api3.pvrcinemas.com/api/${path}`;
}

export const pvrChainOf = cinemaName => (/(^|\b)(pvr|inox)\b/i.test(String(cinemaName ?? '')) ? 'pvrinox' : null);

export const pvrHeaders = city => ({
  'content-type': 'application/json', chain: 'PVR', city, appVersion: '1.0', platform: 'WEBSITE', country: 'INDIA', Authorization: 'Bearer',
});

export function pvrCity(data) {
  const cc = data?.output?.cc;
  const name = String(cc?.name ?? '').trim();
  if (!name) return null;
  const lat = Number(cc.lat), lon = Number(cc.lng);
  return Number.isFinite(lat) && Number.isFinite(lon) ? { name, lat, lon } : { name };
}

const flat = s => String(s ?? '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9]/g, '');
const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const languages = entry => [...new Set((entry?.films ?? []).map(f => String(f.language ?? '').trim().toLowerCase()).filter(Boolean))];
const titleOf = entry => entry?.films?.[0]?.filmCommonName || entry?.films?.[0]?.filmNameWeb || entry?.filmName;

export function matchPvrFilm(data, movie, show) {
  const entries = Array.isArray(data?.output?.ns) ? data.output.ns : [];
  const want = flat(movie), language = String(show?.language ?? '').trim().toLowerCase();
  let hits = entries.filter(e => flat(titleOf(e)) === want);
  if (language) {
    hits = hits.filter(e => {
      const langs = languages(e);
      if (langs.length) return langs.includes(language);
      return new RegExp(`(^|[^a-z])${language.replace(/[^a-z0-9]/g, '')}([^a-z]|$)`, 'i').test(String(e?.filmName ?? ''));
    });
  }
  if (!hits.length) return null;
  if (hits.length > 1) {
    const format = flat(show?.format);
    const exact = hits.filter(e => (e.films ?? []).some(f => flat(f.format) === format) || flat(e.format) === format);
    if (exact.length) hits = exact;
  }
  if (hits.length !== 1) return null;
  return String(hits[0].id ?? '').trim() || null;
}

const pvrTime = s => {
  const m = String(s ?? '').trim().match(/^(\d{1,2}):(\d{2})\s*([AP])M$/i);
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if (m[3].toUpperCase() === 'P') h += 12;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
};
const FORMAT_WORDS = ['4dx', 'imax', 'atmos', 'dtsx', 'insignia', 'laser', 'gold', '3d'];

// Nearest cinema within 1 km, then date, start minute, screen and format; one candidate or null.
export function matchPvrShow(data, cinema, show) {
  const rawLat = cinema?.lat ?? cinema?.latitude, rawLon = cinema?.lon ?? cinema?.longitude;
  if (rawLat == null || rawLon == null) return null;
  const lat = Number(rawLat), lon = Number(rawLon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const entries = Array.isArray(data?.output?.movieCinemaSessions) ? data.output.movieCinemaSessions : [];
  const located = entries.map(entry => {
    const c = entry?.cinema ?? {};
    const clat = Number(c.latitude), clon = Number(c.longitude);
    return { entry, km: Number.isFinite(clat) && Number.isFinite(clon) ? distanceKm({ lat, lon }, { lat: clat, lon: clon }) : Infinity };
  }).filter(x => Number.isFinite(x.km)).sort((a, b) => a.km - b.km);
  if (!located.length || located[0].km > 1) return null;
  const cinemas = located.filter(x => x.km <= located[0].km + 0.05).map(x => x.entry);
  let hits = cinemas.flatMap(entry => (entry?.experienceSessions ?? []).flatMap(es => (es?.shows ?? []).map(s => ({ ...s, experience: es?.experience ?? '' }))))
    .filter(s => s.showDateStr === show.date && pvrTime(s.showTime) === show.time && [1, 2].includes(Number(s.status)));
  if (hits.length > 1) {
    const screen = norm(show.screen), byScreen = screen ? hits.filter(s => norm(s.screenName) === screen) : [];
    if (byScreen.length) hits = byScreen;
  }
  if (hits.length > 1) {
    const want = FORMAT_WORDS.filter(w => String(show.format ?? '').toLowerCase().includes(w)), byFormat = hits.filter(s => {
      const hay = [s.filmFormat, s.movieFormat, s.soundFormat, s.screenType, s.experience].filter(Boolean).join(' ').toLowerCase();
      return want.every(w => hay.includes(w));
    });
    if (byFormat.length) hits = byFormat;
  }
  if (hits.length > 1) {
    const language = String(show.language ?? '').toLowerCase(), byLanguage = hits.filter(s => String(s.language ?? '').toLowerCase() === language);
    if (byLanguage.length) hits = byLanguage;
  }
  if (hits.length !== 1 || !String(hits[0].encrypted ?? '').trim()) return null;
  return { encrypted: String(hits[0].encrypted), cinemaId: hits[0].theatreId != null ? String(hits[0].theatreId) : null, showTime: hits[0].showTime, screen: hits[0].screenName ?? null };
}

const areaLabel = s => {
  const raw = String(s ?? '').trim();
  return raw.replace(/\s*\(\s*\d[\d,]*(?:\.\d+)?\s*\)\s*$/, '').trim() || raw || 'Seats';
};

// PVR's seat rows: 0 gap, 1 selectable, 2 already sold. The screen is above the rows.
export function parsePvrLayout(data) {
  const out = data?.output && typeof data.output === 'object' ? data.output : data;
  if (!out || !Array.isArray(out.rows)) return null;
  const prices = out.priceList && typeof out.priceList === 'object' ? out.priceList : {};
  const sections = [];
  let current = null;
  const finish = () => {
    if (!current || !current.rows.length) return;
    const [code] = [...current.codes.entries()].sort((a, b) => b[1] - a[1])[0] ?? [];
    const fallback = Object.keys(prices).find(k => flat(prices[k]?.description) === flat(current.label));
    const info = (code && prices[code]) || (fallback && prices[fallback]) || null;
    const price = Number(info?.price), tax = Number(info?.totalGstPerTkt);
    const feePart = x => (x == null || x === '' ? null : Number(x));
    const conv = feePart(info?.convFee), cgst = feePart(info?.cgst), sgst = feePart(info?.sgst);
    const fee = [conv, cgst, sgst].every(Number.isFinite) ? round(conv + cgst + sgst) : null;
    sections.push({
      label: current.label, price: Number.isFinite(price) && price > 0 ? price : null,
      tax: Number.isFinite(tax) && tax > 0 ? tax : null, fee, rows: current.rows,
    });
  };
  for (const row of out.rows) {
    if (row?.t === 'area') {
      finish();
      current = { label: areaLabel(row.n), rows: [], codes: new Map() };
      continue;
    }
    if (row?.t !== 'seats' || !current) continue;
    const seats = [];
    (Array.isArray(row.s) ? row.s : []).forEach((cell, i) => {
      const state = Number(cell?.s), code = String(cell?.pc ?? cell?.c ?? '').trim();
      if (state === 0) return;
      const n = String(cell?.displaynumber ?? cell?.sn ?? '').trim();
      if (!code && !n) return;
      if (code) current.codes.set(code, (current.codes.get(code) ?? 0) + 1);
      seats.push({ col: i + 1, n: n || String(seats.length + 1), status: state === 1 ? 'free' : state === 2 ? 'sold' : 'unknown' });
    });
    if (seats.length) current.rows.push({ name: String(row.n ?? ''), blank: 0, seats });
  }
  finish();
  const cols = sections.flatMap(s => s.rows.flatMap(r => r.seats.map(x => x.col)));
  if (!cols.length) return null;
  return { screen: 'top', min: Math.min(...cols), max: Math.max(...cols), sections };
}

// The direct movie list, used when District refuses our server.
export const isPvrMovie = value => /^pvr:\d{1,9}$/.test(String(value ?? ''));

const unique = list => [...new Set(list.filter(Boolean))];
const filmName = entry => String(entry?.films?.[0]?.filmCommonName || entry?.filmName || '').trim();
const pvrMinutes = value => {
  const text = String(value ?? '').trim(), h = /^(\d+)\s*h\s*(\d+)\s*m$/i.exec(text), m = /^(\d+)\s*m$/i.exec(text);
  if (h) return Number(h[1]) * 60 + Number(h[2]);
  return m ? Number(m[1]) : null;
};
const MONTHS = { Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06', Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12' };
const pvrDate = value => {
  const m = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{4})$/.exec(String(value ?? '').trim());
  return m && MONTHS[m[1]] ? `${m[3]}-${MONTHS[m[1]]}-${m[2].padStart(2, '0')}` : null;
};
const pvrCertificate = value => {
  const text = String(value ?? '').trim();
  return text && !/^t\.?b\.?a\.?$/i.test(text) ? text : null;
};

export function pvrMovieList(data) {
  const entries = data?.output?.ns;
  if (!Array.isArray(entries)) throw new Error('PVR INOX’s film list changed shape.');
  const movies = new Map();
  for (const entry of entries) {
    const id = String(entry?.id ?? '').trim(), name = filmName(entry);
    if (!/^\d{1,9}$/.test(id) || !name || movies.has(id)) continue;
    const languages = unique((entry.films ?? []).map(f => String(f?.language ?? '').trim()));
    const poster = /^https:\/\//.test(entry.miv ?? '') ? entry.miv : null;
    const cast = String(entry.starring ?? '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 8);
    const genres = Array.isArray(entry.grs) ? entry.grs.map(g => String(g ?? '').trim()).filter(Boolean) : [];
    movies.set(id, { id: `pvr:${id}`, name, url: PVR_HOME, poster, certificate: pvrCertificate(entry.certificateLk),
      minutes: pvrMinutes(entry.mlength), running_time: String(entry.mlength ?? '').trim() || null, languages,
      release_date: pvrDate(entry.releaseDate), cast, genres });
  }
  return [...movies.values()];
}

export const pvrShowId = (theatreId, date, encrypted) =>
  `pvr:${theatreId}:${date}:${Buffer.from(String(encrypted)).toString('base64url')}`;

export function pvrShowKey(value) {
  const m = /^pvr:(\d{1,10}):(\d{4}-\d{2}-\d{2}):([A-Za-z0-9_-]{8,300})$/.exec(String(value ?? ''));
  if (!m) return null;
  const encrypted = Buffer.from(m[3], 'base64url').toString();
  return encrypted ? { theatreId: m[1], date: m[2], encrypted } : null;
}

export function pvrCinemas(data, after = 0) {
  const entries = data?.output?.movieCinemaSessions;
  if (!Array.isArray(entries)) throw new Error('PVR INOX’s show list changed shape.');
  const found = new Map();
  for (const entry of entries) {
    const c = entry?.cinema ?? {}, tid = String(c.theatreId ?? '').trim();
    if (!/^\d{1,10}$/.test(tid)) continue;
    let cinema = found.get(tid);
    if (!cinema) {
      const lat = Number(c.latitude), lon = Number(c.longitude);
      cinema = { id: `pvr:${tid}`, name: String(c.name ?? '').trim(),
        lat: Number.isFinite(lat) ? lat : null, lon: Number.isFinite(lon) ? lon : null, shows: [] };
      found.set(tid, cinema);
    }
    for (const es of entry?.experienceSessions ?? []) {
      for (const s of es?.shows ?? []) {
        if (![1, 2].includes(Number(s?.status))) continue;
        const time = pvrTime(s?.showTime), date = String(s?.showDateStr ?? '');
        const encrypted = String(s?.encrypted ?? '').trim(), theatre = String(s?.theatreId ?? tid).trim();
        if (!time || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !encrypted || !/^\d{1,10}$/.test(theatre)) continue;
        const clock = Number(s?.showTimeStamp);
        const starts = Number.isFinite(clock) && clock > 0 ? clock : Date.parse(`${date}T${time}:00+05:30`);
        if (after && Number.isFinite(starts) && starts <= after) continue;
        const id = pvrShowId(theatre, date, encrypted);
        if (cinema.shows.some(s => s.id === id)) continue;
        const format = unique([s?.filmFormat, s?.movieFormat, s?.soundFormat, s?.screenType, es?.experience]
          .map(v => String(v ?? '').trim())).join(', ');
        cinema.shows.push({ id, date, time, language: String(s?.language ?? '').trim() || null, format,
          screen: String(s?.screenName ?? '').trim() || null, link: PVR_HOME, areas: [], starts: Number.isFinite(starts) ? starts : null });
      }
    }
  }
  const cinemas = [...found.values()].filter(c => c.name && c.shows.length);
  for (const c of cinemas) c.shows.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  return { cinemas, languages: unique(cinemas.flatMap(c => c.shows.map(s => s.language))) };
}

export function pvrSections(map) {
  return map.sections.map((section, i) => {
    const seats = section.rows.flatMap(row => row.seats);
    return { code: `pvr${i}`, label: section.label, price: section.price,
      left: seats.filter(s => s.status === 'free').length, total: seats.length, tax: section.tax, fee: section.fee };
  });
}

export function pvrDays(data) {
  const days = data?.output?.days;
  if (!Array.isArray(days)) return [];
  const seen = new Set(), out = [];
  for (const d of days) {
    const date = String(d?.dt ?? '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || d?.enable === false || seen.has(date)) continue;
    seen.add(date);
    out.push({ date, wd: String(d?.wd ?? '').trim() || null });
  }
  return out;
}
