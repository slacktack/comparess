// Facts and pictures looked up only for titles that are on screen.
import { fetchJSON, fetchText } from '../shared/http.mjs';
import { imageOK, norm } from './titles.mjs';

const GET = { ttl: 24 * 3600, timeout: 8000, gap: 500 };
// Services whose own title page carries og:image.
const OG = { aha: /^https:\/\/www\.aha\.video\//, etvwin: /^https:\/\/(www\.)?etvwin\.com\// };
export const YOUTUBE_ID = /^[\w-]{11}$/;

export const ogImage = html => {
  const url = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1];
  return imageOK(url) ? url : null;
};

// Only an exact name and an agreeing year, so a wrong show's poster never appears.
export function matchShow(results, title) {
  const squash = s => norm(s).replace(/([aeiou])\1+/g, '$1');
  const langs = title.lang?.split(', ') ?? [];
  const hits = results.map(r => r.show).filter(s => squash(s.name) === squash(title.name)
    && (!title.year || !s.premiered || Math.abs(Number(s.premiered.slice(0, 4)) - title.year) <= 1)
    && (!langs.length || !s.language || langs.includes(s.language)));
  return hits.length === 1 ? hits[0] : null;
}

async function show(title) {
  if (title.type !== 'series' && title.type !== 'serial') return null;
  return matchShow(await fetchJSON(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(title.name)}`, GET), title);
}

// A poster source takes a title (name, year, qid, listings) and gives { image, credit } or null. Add new ones here.
export const posterSources = [
  async function servicePage(t) {
    const l = t.listings.find(x => x.basis === 'listed' && OG[x.service]?.test(x.url));
    if (!l) return null;
    const image = ogImage(await fetchText(l.url.replace('://etvwin.com', '://www.etvwin.com'), GET));
    return image && { image, credit: { text: `Picture from ${l.name ?? l.service}`, url: l.url } };
  },
  async function tvmaze(t, { tv }) {
    const image = tv?.image?.medium;
    return imageOK(image) ? { image, credit: { text: 'Picture from TVmaze (CC BY-SA)', url: tv.url } } : null;
  },
  async function commons(t, { poster }) {
    if (!poster) return null;
    const file = poster.split('/').pop();
    return { image: `https://commons.wikimedia.org/wiki/Special:FilePath/${file}?width=250`, credit: { text: 'Poster from Wikimedia Commons', url: `https://commons.wikimedia.org/wiki/File:${file}` } };
  },
  async function trailer(t, { video }) {
    return YOUTUBE_ID.test(video ?? '') ? { image: `https://i.ytimg.com/vi/${video}/hqdefault.jpg`, credit: { text: 'Trailer on YouTube', url: `https://www.youtube.com/watch?v=${video}` } } : null;
  },
];

export function wikidataQuery(qids) {
  const values = qids.map(q => `wd:${q}`).join(' ');
  return `SELECT ?i ?p ?v WHERE { VALUES ?i {${values}}
    { VALUES (?p ?prop) {("director" wdt:P57) ("cast" wdt:P161) ("genres" wdt:P136) ("rating" wdt:P6452)} ?i ?prop ?o. ?o rdfs:label ?v FILTER(LANG(?v)="en") }
    UNION { ?i wdt:P2047 ?v BIND("minutes" AS ?p) } UNION { ?i wdt:P2437 ?v BIND("seasons" AS ?p) } UNION { ?i wdt:P3383 ?v BIND("poster" AS ?p) }
    UNION { ?i wdt:P1651 ?v BIND("video" AS ?p) }
    UNION { ?i wdt:P179 ?s. ?j wdt:P179 ?s. FILTER(?j != ?i) ?j rdfs:label ?v FILTER(LANG(?v)="en") BIND("related" AS ?p) } }`;
}

export function readFacts(bindings) {
  const out = {};
  for (const b of bindings) {
    const id = b.i.value.split('/').pop(), p = b.p.value, v = b.v.value;
    const f = (out[id] ??= {});
    if (p === 'minutes' || p === 'seasons') { const n = Math.round(Number(v)); if (n > 0 && n < 600) f[p] = n; }
    else if (p === 'rating' || p === 'poster' || p === 'video') f[p] ??= v;
    else if (!(f[p] ??= []).includes(v) && f[p].length < (p === 'director' ? 2 : p === 'genres' ? 3 : 5)) f[p].push(v);
  }
  return out;
}

async function wikidata(qids) {
  if (!qids.length) return {};
  const url = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(wikidataQuery(qids))}`;
  return readFacts((await fetchJSON(url, GET)).results.bindings);
}

const quiet = err => { console.error('ott/facts', err.message); return null; };

export async function details(titles) {
  const facts = (await wikidata(titles.map(t => t.qid).filter(q => /^Q\d+$/.test(q ?? ''))).catch(quiet)) ?? {};
  return Promise.all(titles.map(async t => {
    const { poster, video, ...known } = facts[t.qid] ?? {};
    const tv = await show(t).catch(quiet);
    const out = { key: t.key, image: t.image, credit: null, video: YOUTUBE_ID.test(video ?? '') ? video : null, facts: {} };
    const fromShow = tv && { genres: tv.genres, minutes: tv.averageRuntime, network: tv.network?.name };
    for (const [k, v] of Object.entries({ ...fromShow, ...known })) if (v && (!Array.isArray(v) || v.length)) out.facts[k] = v;
    for (const source of out.image ? [] : posterSources) {
      const hit = await source(t, { tv, poster, video }).catch(quiet);
      if (hit) { Object.assign(out, hit); break; }
    }
    return out;
  }));
}
