// Title search over the index that build-titles.mjs writes.
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const IMAGE_HOSTS = new Set(['img.manoramamax.com', 'd229kpbsb5jevy.cloudfront.net', 'sund-images.sunnxt.com', 'static.tvmaze.com',
  'd3rplojb8vfpe9.cloudfront.net', 'dxkcfokobeg0u.cloudfront.net', 'commons.wikimedia.org', 'i.ytimg.com']);
export const imageOK = url => {
  try { const u = new URL(url); return u.protocol === 'https:' && IMAGE_HOSTS.has(u.hostname); } catch { return false; }
};

export const norm = s => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/&/g, 'and').replace(/[^\p{L}\p{M}\p{N}]+/gu, '');

export function loadRows(dir = new URL('data/titles/', import.meta.url)) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(f => f.endsWith('.json')).flatMap(f => {
    const { service, read, rows } = JSON.parse(readFileSync(new URL(f, dir)));
    return rows.map(([name, year, type, lang, basis, url, image, alts, qid]) => ({ name, year, type, lang, basis, url, image, alts, qid, service, read }));
  });
}

const BEST = { listed: 0, page: 1, tvmaze: 2, origin: 2, known: 3 };
const langsOf = r => (r.lang ? r.lang.split(', ') : []);
// Rows can be one title only if neither years nor languages disagree.
const fits = (c, r) => (!r.year || !c.year || Math.abs(r.year - c.year) <= 1)
  && (!r.lang || !c.langs.size || langsOf(r).some(l => c.langs.has(l)));

// A Wikidata id is one title; a row without one joins only when a single title fits it.
function split(list) {
  const clusters = [];
  const open = (r, more) => { const c = { qid: r.qid, year: r.year, langs: new Set(), rows: [], ...more }; clusters.push(c); return c; };
  for (const r of [...list].sort((a, b) => !a.qid - !b.qid || (a.year ?? 1e4) - (b.year ?? 1e4))) {
    let c;
    if (r.qid) c = clusters.find(x => x.qid === r.qid) ?? open(r);
    else {
      const hit = clusters.filter(x => !x.vague && fits(x, r));
      c = hit.length === 1 ? hit[0] : hit.length ? clusters.find(x => x.vague && fits(x, r)) ?? open(r, { vague: true }) : open(r);
    }
    c.year ??= r.year;
    for (const l of langsOf(r)) c.langs.add(l);
    c.rows.push(r);
  }
  return clusters;
}

// One entry per title: same name and type, years no more than one apart.
export function group(rows) {
  const byName = new Map();
  for (const r of rows) {
    // A serial is a series; either word may be what a source used.
    // "Anupama" and "Anupamaa" are one serial; films keep their exact spelling.
    const tv = r.type === 'serial' || r.type === 'series';
    const k = `${tv ? norm(r.name).replace(/([aeiou])\1+/g, '$1') : norm(r.name)}~${tv ? 'series' : r.type ?? ''}`;
    if (!byName.has(k)) byName.set(k, []);
    byName.get(k).push(r);
  }
  const out = [];
  for (const [k, list] of byName) {
    if (k.startsWith('~')) continue;
    for (const [i, c] of split(list).entries()) {
      const listings = new Map();
      for (const r of c.rows.sort((a, b) => BEST[a.basis] - BEST[b.basis])) {
        if (r.service === 'unplaced') continue;
        if (!listings.has(r.service)) listings.set(r.service, { service: r.service, basis: r.basis, url: r.url, read: r.read, langs: new Set() });
        const l = listings.get(r.service);
        // Only the service's own catalogue says what it offers a title in.
        if (r.basis === 'listed') for (const x of langsOf(r)) l.langs.add(x);
      }
      const names = [...new Set(c.rows.flatMap(r => [r.name, ...(r.alts ?? [])]))];
      out.push({
        key: `${k}~${c.year ?? ''}~${c.qid ?? i}`, name: c.rows[0].name, year: c.year, type: c.rows.some(r => r.type === 'serial') ? 'serial' : c.rows[0].type, qid: c.qid ?? null,
        lang: [...c.langs].sort().join(', ') || null, source: c.rows[0].url, image: c.rows.find(r => r.image && imageOK(r.image))?.image ?? null,
        listings: [...listings.values()].map(l => ({ ...l, langs: [...l.langs].sort() })), norms: [...new Set(names.map(norm).filter(Boolean))],
      });
    }
  }
  return out;
}

const grams = s => { const g = new Set(); for (let i = 0; i < s.length - 1; i++) g.add(s.slice(i, i + 2)); return g; };

// Edit distance with swaps, giving up once it passes `max`.
export function distance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let two = [], prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, two[j - 2] + 1);
      row.push(v);
      low = Math.min(low, v);
    }
    if (low > max) return max + 1;
    two = prev;
    prev = row;
  }
  return prev[b.length];
}

export function makeIndex(groups) {
  const byKey = new Map(groups.map(g => [g.key, g]));
  const names = [], post = new Map();
  groups.forEach((g, gi) => {
    for (const n of g.norms) {
      const id = names.push([n, gi]) - 1;
      for (const gram of grams(n)) {
        if (!post.has(gram)) post.set(gram, []);
        post.get(gram).push(id);
      }
    }
  });
  return { groups, byKey, names, post };
}

export function search(index, query, limit = 8) {
  const q = norm(query);
  if (q.length < 2) return [];
  const want = grams(q), max = q.length <= 3 ? 0 : q.length <= 6 ? 1 : 2;
  const shared = new Uint16Array(index.names.length), touched = [];
  for (const g of want) for (const id of index.post.get(g) ?? []) if (!shared[id]++) touched.push(id);
  // Each typo can break at most three letter pairs.
  const need = Math.max(1, want.size - 3 * max);
  const best = new Map();
  for (const id of touched) {
    if (shared[id] < need) continue;
    const [n, gi] = index.names[id];
    let score = null;
    if (n === q) score = 0;
    else if (n.startsWith(q)) score = 1 + (n.length - q.length) / 1000;
    else if (q.length >= 4 && n.includes(q)) score = 3 + (n.length - q.length) / 1000;
    else if (max) {
      const d = distance(q, n, max);
      if (d <= max) score = 1.5 + d;
    }
    if (score != null && (!best.has(gi) || score < best.get(gi))) best.set(gi, score);
  }
  // Exact names, then names starting this way; within each, titles someone lists come first.
  const tier = score => (score === 0 ? 0 : score < 1.5 ? 1 : 2);
  const listed = gi => (index.groups[gi].listings.length ? 0 : 1);
  return [...best].sort(([a, x], [b, y]) => tier(x) - tier(y) || listed(a) - listed(b) || x - y
    || index.groups[b].listings.length - index.groups[a].listings.length
    || (index.groups[b].year ?? 0) - (index.groups[a].year ?? 0))
    .slice(0, limit).map(([gi]) => index.groups[gi]);
}
