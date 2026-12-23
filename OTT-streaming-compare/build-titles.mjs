// Builds data/titles/<service>.json from published sitemaps, Wikidata (CC0) and TVmaze (CC BY-SA).
// Never add stage.in or netflix.com below: their robots.txt disallows it.
import { mkdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { fetchJSON, fetchText } from '../shared/http.mjs';
import { imageOK } from './titles.mjs';

const GET = { ttl: 0, timeout: 120000, gap: 1000 };

// data/ stays under 15 MB.
const LIMIT = 14e6;

export const BLOCKED = {
  netflix: ['Netflix', 'robots.txt disallows automated reading'],
  zee5: ['ZEE5', 'the site answered 403'],
  sonyliv: ['SonyLIV', 'the sitemap answered 403'],
  hoichoi: ['Hoichoi', 'the sitemap answered 403'],
  crunchyroll: ['Crunchyroll', 'the sitemap answered 403'],
  stage: ['STAGE', 'robots.txt disallows its .xml files'],
  prime: ['Prime Video', 'no sitemap is published'],
  appletv: ['Apple TV', 'the sitemap is worldwide and too large to read politely'],
  mubi: ['MUBI', 'the sitemap is a worldwide film database, not what it streams'],
  discovery: ['Discovery+', 'no sitemap answered'],
  fancode: ['FanCode', 'its sitemaps list matches, not films or series'],
  planetmarathi: ['Planet Marathi', 'its sitemap lists no titles'],
  youtube: ['YouTube', 'its sitemap is not a film catalogue and was not read'],
  mxplayer: ['Amazon MX Player', 'no sitemap was found'],
};

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = s => s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) =>
  (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e] ?? m)).trim();
const tag = (block, name) => { const m = block.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`)); return m ? unxml(m[1]) : null; };
const locs = xml => [...xml.matchAll(/<loc>([\s\S]*?)<\/loc>/g)].map(m => unxml(m[1]));
export const fromSlug = slug => {
  let s = slug;
  try { s = decodeURIComponent(slug); } catch { /* keep as published */ }
  // "don-t-breathe" and "marvel-s-x" lose their apostrophe in slugs.
  return s.replace(/-(t|s|re|ll|ve)(?=-|$)/g, '$1').replace(/-+/g, ' ').trim().replace(/(^|\s)\p{Ll}/gu, c => c.toUpperCase());
};
const LANGS = /^(tamil|telugu|malayalam|kannada|bengali|marathi|hindi|english)$/i;
const cap = s => s[0].toUpperCase() + s.slice(1).toLowerCase();

const PATTERNS = {
  jiohotstar: [/\/in\/(movies|shows)\/([^/]+)\/\d+$/, m => ({ name: fromSlug(m[2]), type: m[1] === 'movies' ? 'film' : 'series' })],
  aha: [/aha\.video\/(movie|webseries)\/([^/]+)$/, m => ({ name: fromSlug(m[2]), type: m[1] === 'movie' ? 'film' : 'series' })],
  etvwin: [/etvwin\.com\/(movies|series)\/(.+)\/[0-9a-f]{24}$/, m => ({ name: fromSlug(m[2]), type: m[1] === 'movies' ? 'film' : 'series' })],
  lionsgate: [/lionsgateplay\.com\/(movies|shows)\/([^/]+)\/[^/]*?(?:_((?:19|20)\d\d))?$/, m => ({ name: fromSlug(m[2]), type: m[1] === 'movies' ? 'film' : 'series', year: m[3] ? Number(m[3]) : null })],
  tarangplus: [/tarangplus\.in\/(tarang-serials|shows|movies?)\/([^/]+)/, m => ({ name: fromSlug(m[2]), type: /movie/.test(m[1]) ? 'film' : 'series' })],
};

export function parseSitemap(service, xml, now = Date.now()) {
  const rows = [];
  for (const [, block] of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const url = tag(block, 'loc');
    if (!url?.startsWith('https://')) continue;
    const expires = tag(block, 'video:expiration_date');
    if (expires && Date.parse(expires) < now) continue;
    const thumb = tag(block, 'video:thumbnail_loc') ?? tag(block, 'image:loc');
    const image = imageOK(thumb) ? thumb : null;
    const title = tag(block, 'video:title');
    let row = null;
    if (PATTERNS[service]) {
      const m = url.match(PATTERNS[service][0]);
      if (m) row = PATTERNS[service][1](m);
    } else if (service === 'manoramamax' && title) {
      const m = url.match(/\/(movies|programs)\/detail\//);
      if (m) row = { name: title, type: m[1] === 'movies' ? 'film' : 'series' };
    } else if (service === 'chaupal' && title) {
      const m = url.match(/\/(movie|tvshow)\//);
      if (m) row = { name: title, type: m[1] === 'movie' ? 'film' : 'series' };
    } else if (service === 'sunnxt' && title) {
      const film = url.match(/\.com\/([a-z]+)-movie-.+?(?:-((?:19|20)\d\d))?\/detail\//);
      if (film) row = { name: title, type: 'film', year: film[2] ? Number(film[2]) : null, lang: LANGS.test(film[1]) ? cap(film[1]) : null };
      else if (/serial|show/i.test(url)) {
        // TV entries are episodes named "Show - Language - date".
        const [show, lang] = title.split(' - ');
        if (lang) row = { name: show, type: 'series', lang: LANGS.test(lang) ? cap(lang) : null };
      }
    }
    if (row?.name) rows.push({ year: null, lang: null, ...row, service, basis: 'listed', url, image });
  }
  return rows;
}

export const SITEMAPS = {
  jiohotstar: ['https://www.hotstar.com/in/new-sitemap-MOVIE-1.xml', 'https://www.hotstar.com/in/new-sitemap-SHOWS-1.xml'],
  sunnxt: ['https://www.sunnxt.com/sitemap/movies.xml', 'https://www.sunnxt.com/sitemap/tvshows.xml'],
  aha: ['https://www.aha.video/sitemap/sitemap-detail.xml'],
  manoramamax: ['https://www.manoramamax.com/movie0.xml', 'https://www.manoramamax.com/shows0.xml'],
  etvwin: ['https://www.etvwin.com/movies-sitemap.xml', 'https://www.etvwin.com/series-sitemap.xml'],
  lionsgate: ['https://lionsgateplay.com/sitemap.xml'],
  chaupal: ['https://www.chaupal.com/movie.xml', 'https://www.chaupal.com/shows.xml'],
  tarangplus: ['https://www.tarangplus.in/sitemap.xml'],
};

async function sitemaps() {
  const rows = [], failed = [];
  for (const [service, urls] of Object.entries(SITEMAPS)) {
    const queue = [...urls];
    for (let i = 0; i < queue.length && i < 30; i++) {
      try {
        const xml = await fetchText(queue[i], GET);
        if (xml.length > 60e6) throw new Error('larger than 60 MB');
        if (xml.includes('<sitemapindex')) queue.push(...locs(xml).filter(u => new URL(u).host === new URL(queue[i]).host));
        else rows.push(...parseSitemap(service, xml));
      } catch (err) { failed.push(`${queue[i]}: ${err.message}`); }
    }
    console.log(service, rows.filter(r => r.service === service).length);
  }
  return { rows, failed };
}

async function sparql(query) {
  const url = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`;
  try { return (await fetchJSON(url, { ...GET, gap: 3000 })).results.bindings; }
  catch (err) {
    // A block or rate limit is final; only a server error gets one retry.
    if (/answered 4\d\d/.test(err.message)) throw err;
    await new Promise(r => setTimeout(r, 15000));
    return (await fetchJSON(url, { ...GET, gap: 3000 })).results.bindings;
  }
}

const PLATFORMS = { Q907311: 'netflix', Q4740856: 'prime', Q19758675: 'jiohotstar', Q17021043: 'sonyliv', Q51328854: 'zee5', Q55613841: 'hoichoi', Q96406700: 'sunnxt', Q62446736: 'appletv' };
const WD = [
  { service: 'netflix', prop: 'P1874', url: id => `https://www.netflix.com/title/${id}` },
  { service: 'prime', prop: 'P8055', url: id => `https://www.primevideo.com/detail/${id}` },
  { service: 'prime', prop: 'P14440', url: id => `https://www.primevideo.com/detail/${id}` },
  { service: 'jiohotstar', prop: 'P11049', url: id => `https://hotstar.com/${id}` },
  { service: 'sonyliv', prop: 'P9465', url: id => `https://www.sonyliv.com/shows/${id}` },
  // Apple TV's Wikidata IDs are store pages (rent or buy), not the subscription, so they are left out.
];
const NAMES = '"en","mul","hi","ta","te","ml","bn","mr"';
const qid = v => v.slice(v.lastIndexOf('/') + 1);

export function kindOf(label) {
  if (/episode|season|person|human|song|single|album|franchise|video game|character|trilogy|film series/i.test(label)) return 'skip';
  if (/film|movie/i.test(label)) return 'film';
  if (/series|serial|show|sitcom|program|anime|telenovela|drama/i.test(label)) return 'series';
  return null;
}

async function wikidataSet(where) {
  const meta = await sparql(`SELECT ?i (SAMPLE(?id) AS ?pid) (MIN(YEAR(?d)) AS ?y) (GROUP_CONCAT(DISTINCT ?k;separator=" ") AS ?kinds) (GROUP_CONCAT(DISTINCT ?lc;separator=" ") AS ?langs) WHERE { ${where} OPTIONAL{?i wdt:P577|wdt:P580 ?d} OPTIONAL{?i wdt:P31 ?k} OPTIONAL{?i wdt:P364|wdt:P407 ?o. ?o wdt:P424 ?lc} } GROUP BY ?i`);
  const labels = await sparql(`SELECT ?i ?l (LANG(?l) AS ?g) WHERE { ${where} ?i rdfs:label ?l. FILTER(LANG(?l) IN (${NAMES})) }`);
  const names = new Map();
  for (const b of labels) {
    const k = qid(b.i.value);
    if (!names.has(k)) names.set(k, {});
    names.get(k)[b.g.value] = b.l.value;
  }
  return { meta, names };
}

async function wikidata() {
  const raw = [], failed = [];
  const sources = [
    ...WD.map(w => ({ ...w, basis: 'page', where: `?i wdt:${w.prop} ?id.` })),
    ...Object.entries(PLATFORMS).map(([q, service]) => ({ service, basis: 'origin', where: `?i wdt:P449|wdt:P750 wd:${q}. BIND(?i AS ?id)`, url: id => `https://www.wikidata.org/wiki/${qid(id)}` })),
  ];
  for (const s of sources) {
    try {
      const set = await wikidataSet(s.where);
      raw.push({ ...s, ...set });
      console.log('wikidata', s.service, s.basis, set.meta.length);
    } catch (err) { failed.push(`Wikidata ${s.service} ${s.basis}: ${err.message}`); }
  }
  const kinds = [...new Set(raw.flatMap(r => r.meta.flatMap(b => (b.kinds?.value ?? '').split(' ').filter(Boolean).map(qid))))];
  const kind = new Map();
  for (let i = 0; i < kinds.length; i += 200) {
    const got = await sparql(`SELECT ?k ?l WHERE { VALUES ?k { ${kinds.slice(i, i + 200).map(k => `wd:${k}`).join(' ')} } ?k rdfs:label ?l FILTER(LANG(?l)="en") }`);
    for (const b of got) kind.set(qid(b.k.value), kindOf(b.l.value));
  }
  const rows = [];
  for (const r of raw) for (const b of r.meta) {
    const found = (b.kinds?.value ?? '').split(' ').filter(Boolean).map(k => kind.get(qid(k)));
    if (found.includes('skip')) continue;
    const all = r.names.get(qid(b.i.value)) ?? {};
    const name = all.en ?? all.mul ?? Object.values(all)[0];
    if (!name) continue;
    rows.push({
      name, type: found.find(Boolean) ?? null, year: b.y ? Number(b.y.value) : null, lang: languages(b.langs?.value), qid: qid(b.i.value), service: r.service, basis: r.basis,
      url: r.url(b.pid.value), image: null, alts: [...new Set(Object.values(all))].filter(n => n !== name),
    });
  }
  return { rows, failed };
}

const display = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });
export function languages(codes) {
  const out = (codes ?? '').split(' ').filter(c => /^[a-z]{2,3}$/i.test(c)).map(c => display.of(c)).filter(Boolean);
  return [...new Set(out)].sort().join(', ') || null;
}

// Indian films and series since 1990, so a title nobody lists is still found.
async function indian() {
  const rows = [], failed = [];
  const select = where => `SELECT ?i (MIN(YEAR(?d)) AS ?y) (GROUP_CONCAT(DISTINCT ?lc;separator=" ") AS ?langs) (GROUP_CONCAT(DISTINCT CONCAT(LANG(?l),"=",?l);separator="|") AS ?labels) (SAMPLE(?p) AS ?poster) (SAMPLE(?tv) AS ?onTv) WHERE { ${where} OPTIONAL{?i wdt:P3383 ?p} OPTIONAL{ { ?i wdt:P449/wdt:P31 ?n. VALUES ?n {wd:Q2001305 wd:Q1616075 wd:Q254295} BIND(1 AS ?tv) } UNION { ?i wdt:P31 wd:Q526877. BIND(0 AS ?tv) } UNION { ?i wdt:P31|wdt:P136 wd:Q581714. BIND(1 AS ?tv) } } OPTIONAL{?i wdt:P364|wdt:P407 ?o. ?o wdt:P424 ?lc} ?i rdfs:label ?l FILTER(LANG(?l) IN (${NAMES})) } GROUP BY ?i`;
  const add = (bindings, type) => {
    for (const b of bindings) {
      const all = Object.fromEntries(b.labels.value.split('|').map(x => [x.slice(0, x.indexOf('=')), x.slice(x.indexOf('=') + 1)]));
      const name = all.en ?? all.mul ?? Object.values(all)[0];
      const id = qid(b.i.value);
      rows.push({
        name, type: b.onTv?.value === '1' ? 'serial' : type, year: b.y ? Number(b.y.value) : null, lang: languages(b.langs?.value), qid: id, service: 'unplaced', basis: 'known',
        url: `https://www.wikidata.org/wiki/${id}`, image: commons(b.poster?.value), alts: [...new Set(Object.values(all))].filter(n => n !== name),
      });
    }
  };
  const films = 'VALUES ?k {wd:Q11424 wd:Q24869 wd:Q506240 wd:Q202866} ?i wdt:P495 wd:Q668; wdt:P31 ?k; wdt:P577 ?d.';
  const last = new Date().getFullYear() + 1;
  for (let y = 1990; y <= last; y++) {
    try { add(await sparql(select(`${films} FILTER(?d >= "${y}-01-01"^^xsd:dateTime && ?d < "${y + 1}-01-01"^^xsd:dateTime)`)), 'film'); }
    catch (err) { failed.push(`Wikidata Indian films ${y}: ${err.message}`); }
  }
  try {
    add(await sparql(select('VALUES ?k {wd:Q5398426 wd:Q526877 wd:Q1259759 wd:Q63952888 wd:Q581714} ?i wdt:P495 wd:Q668; wdt:P31 ?k. OPTIONAL{?i wdt:P580|wdt:P577 ?d} FILTER(!BOUND(?d) || YEAR(?d) >= 1990)')), 'series');
  } catch (err) { failed.push(`Wikidata Indian series: ${err.message}`); }
  console.log('wikidata indian titles', rows.length);
  return { rows, failed };
}

// A Commons file as a 240px thumbnail.
const commons = file => (file ? `https://commons.wikimedia.org/wiki/Special:FilePath/${file.split('/').pop()}?width=250` : null);

const CHANNELS = {
  netflix: 'netflix', primevideo: 'prime', amazonprimevideo: 'prime', jiohotstar: 'jiohotstar', hotstar: 'jiohotstar', disneyhotstar: 'jiohotstar', jiocinema: 'jiohotstar',
  sonyliv: 'sonyliv', zee5: 'zee5', appletv: 'appletv', appletvplus: 'appletv', hoichoi: 'hoichoi', aha: 'aha', mubi: 'mubi', sunnxt: 'sunnxt',
  lionsgateplay: 'lionsgate', crunchyroll: 'crunchyroll', discovery: 'discovery', manoramamax: 'manoramamax', chaupal: 'chaupal', planetmarathi: 'planetmarathi', stage: 'stage',
};

export function fromTvmaze(shows) {
  return shows.flatMap(s => {
    // An Indian TV channel's show: a serial, with no word on who streams it.
    if (s.network?.country?.code === 'IN' && !s.webChannel && s.name && /^https:/.test(s.url ?? '')) {
      return [{
        name: s.name, type: 'serial', year: s.premiered ? Number(s.premiered.slice(0, 4)) : null, lang: s.language ?? null,
        service: 'unplaced', basis: 'known', url: s.url, image: imageOK(s.image?.medium) ? s.image.medium : null,
      }];
    }
    const service = CHANNELS[(s.webChannel?.name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')];
    // A channel that exists only in another country says nothing about India.
    if (!service || !s.name || (s.webChannel.country && s.webChannel.country.code !== 'IN' && ['jiohotstar', 'aha', 'stage'].includes(service))) return [];
    const image = s.image?.medium ?? null;
    return [{
      name: s.name, type: 'series', year: s.premiered ? Number(s.premiered.slice(0, 4)) : null, lang: s.language ?? null,
      service, basis: 'origin', url: s.url, image: imageOK(image) ? image : null, tvmaze: true,
    }];
  });
}

async function tvmaze() {
  const rows = [], failed = [];
  for (let page = 0; page < 600; page++) {
    try { rows.push(...fromTvmaze(await fetchJSON(`https://api.tvmaze.com/shows?page=${page}`, { ttl: 0, gap: 600 }))); }
    catch (err) {
      if (!/ 404$/.test(err.message)) failed.push(`TVmaze page ${page}: ${err.message}`);
      break;
    }
  }
  console.log('tvmaze', rows.length);
  return { rows, failed };
}

async function main() {
  const parts = [await sitemaps(), await tvmaze(), await wikidata(), await indian()];
  const failed = parts.flatMap(p => p.failed);
  const seen = new Map();
  // Order matters: the service's own listing beats an ID, which beats an origin claim.
  const rank = { listed: 0, page: 1, origin: 2, known: 3 };
  const placed = new Set();
  for (const r of parts.flatMap(p => p.rows).sort((a, b) => rank[a.basis] - rank[b.basis])) {
    if (r.basis === 'known') { if (placed.has(r.qid)) continue; }
    else if (r.qid) placed.add(r.qid);
    const key = [r.service, r.name.toLowerCase(), r.type, r.year, r.qid, r.basis === 'listed' ? r.lang : ''].join('|');
    const had = seen.get(key);
    if (!had) seen.set(key, r);
    else { had.image ??= r.image; had.lang ??= r.lang; if (r.alts?.length) had.alts ??= r.alts; }
  }
  const read = new Date().toISOString().slice(0, 10);
  const dir = new URL('data/titles/', import.meta.url);
  mkdirSync(dir, { recursive: true });
  const byService = Object.groupBy(seen.values(), r => r.service);
  let bytes = 0;
  // Row: name, year, type, languages, basis, url, image, other names, Wikidata id
  const pack = r => [r.name, r.year, r.type, r.lang, r.tvmaze ? 'tvmaze' : r.basis, r.url, r.image, r.alts?.length ? r.alts : null, r.qid];
  // Unplaced titles go last and newest first, so the size limit drops the oldest of them.
  const { unplaced = [], ...services } = byService;
  unplaced.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
  for (const [service, rows] of [...Object.entries(services), ['unplaced', unplaced]]) {
    let packed = rows.map(pack);
    if (service === 'unplaced') {
      let room = LIMIT - bytes;
      packed = packed.filter(p => (room -= Buffer.byteLength(JSON.stringify(p)) + 1) > 0);
      if (packed.length < rows.length) console.log('size limit dropped', rows.length - packed.length);
    }
    const body = JSON.stringify({ service, read, rows: packed });
    writeFileSync(new URL(`${service}.json`, dir), body);
    bytes += Buffer.byteLength(body);
  }
  console.log('total', seen.size, 'MB', (bytes / 1e6).toFixed(1));
  console.log(Object.fromEntries(Object.entries(byService).map(([s, rows]) => [s, rows.reduce((o, r) => ({ ...o, [r.tvmaze ? 'tvmaze' : r.basis]: (o[r.tvmaze ? 'tvmaze' : r.basis] ?? 0) + 1 }), {})])));
  if (failed.length) console.log('failed:\n' + failed.join('\n'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
