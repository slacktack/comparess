import { fetchJSON, UserError } from '../shared/http.mjs';
import { data, SERVICES, COMPETITIONS, compare, availability, planBrowser, MAX_NEEDS } from './solver.mjs';
import { details } from './facts.mjs';
import { readFileSync } from 'node:fs';
import { loadRows, group, makeIndex, search, norm } from './titles.mjs';
import { BLOCKED } from './build-titles.mjs';

const JIO = 'https://www.jio.com/api/jio-mdmdata-service/mdmdata/recharge/plans?productType=mobility&billingType=';
const NOT_VIDEO = /^(Jio(TV|AICloud|Cloud|Games|Saavn)|JioTv|Swiggy|Just ?[Dd]ial|Hyperlocal|Digital Diary|JioStar$|Sony Entertainment|Sun TV|Warner|ETV$)/;

export function parseJio(feed, billingType, checked_on) {
  const seen = new Set(), out = [];
  for (const cat of feed.planCategories ?? []) for (const sub of cat.subCategories ?? []) for (const p of sub.plans ?? []) {
    const includes = (p.misc?.subscriptions ?? []).map(s => s.title).filter(t => t && !NOT_VIDEO.test(t));
    const price = Number(p.amount);
    if (seen.has(p.id) || !includes.length || !(price > 0)) continue;
    seen.add(p.id);
    const details = Object.fromEntries((p.misc.details ?? []).map(d => [d.header, d.value]));
    out.push({
      id: `jio-${p.id}`, provider: 'Jio', kind: billingType === 2 ? 'postpaid' : 'prepaid', price_inr: price,
      validity: details['Pack validity'] ?? (billingType === 2 ? 'bill cycle' : null), data: details['Total data'] ?? null, includes,
      detail_text: String(p.description ?? '').replace(/<[^>]+>/g, ' '), source_url: JIO + billingType, checked_on, basis: 'live',
    });
  }
  return out;
}

async function bundles(today) {
  const stored = data.bundles.bundles;
  try {
    const feeds = await Promise.all([1, 2].map(t => fetchJSON(JIO + t, { ttl: 4 * 3600 }).then(f => parseJio(f, t, today))));
    const jio = feeds.flat();
    if (!jio.length) throw new Error('feed had no packs');
    return { list: [...stored.filter(b => b.provider !== 'Jio'), ...jio], note: null };
  } catch (err) {
    const reason = `Jio's live plan feed did not answer, so Jio packs are the published copy checked ${data.bundles.checked_on}`;
    console.error('ott/jio', err.message);
    return { list: stored.map(b => (b.provider === 'Jio' ? { ...b, basis: 'published' } : b)), note: reason };
  }
}

let cache;
const index = () => (cache ??= makeIndex(group(loadRows())));

const HOW = {
  listed: (s, d, langs) => `Listed in ${s}'s catalogue${langs.length ? ` in ${langs.join(', ')}` : ''}, read on ${d}`,
  page: (s, d) => `Has a page on ${s}, India availability not confirmed (Wikidata ID, read on ${d})`,
  origin: (s, d) => `Wikidata names ${s} as its broadcaster or distributor, India availability not confirmed (read on ${d})`,
  tvmaze: (s, d) => `TVmaze lists it as a ${s} series, India availability not confirmed (read on ${d})`,
};
const view = ({ norms, ...g }) => ({
  ...g, listings: g.listings.map(l => ({ ...l, name: SERVICES[l.service], how: HOW[l.basis](SERVICES[l.service], l.read, l.langs) })),
});

const ALIASES = { f1: 'formula 1', formulaone: 'formula 1', epl: 'premier league', ucl: 'champions league', pkl: 'kabaddi', hil: 'hockey india' };
const SPORTS = { football: 'football', soccer: 'football', cricket: 'cricket', tennis: 'tennis', motorsport: 'motorsport', mma: 'mma', kabaddi: 'kabaddi', badminton: 'badminton', hockey: 'hockey' };
const england = ['Premier League 2026/27', 'UEFA Champions League'], spain = ['La Liga', 'UEFA Champions League'];
const germany = ['Bundesliga', 'UEFA Champions League'], tennis = ['ATP Tour', 'Australian Open', 'US Open', 'Wimbledon'];
const TEAMS = [
  ['Chennai Super Kings CSK', ['IPL']], ['Mumbai Indians', ['IPL']], ['Royal Challengers Bengaluru RCB', ['IPL']], ['Kolkata Knight Riders KKR', ['IPL']],
  ['Sunrisers Hyderabad', ['IPL']], ['Rajasthan Royals', ['IPL']], ['Delhi Capitals', ['IPL']], ['Punjab Kings', ['IPL']], ['Gujarat Titans', ['IPL']], ['Lucknow Super Giants', ['IPL']],
  ['Team India cricket', ['ICC events', 'India tours of England']],
  ['Manchester United', england], ['Manchester City', england], ['Liverpool', england], ['Arsenal', england], ['Chelsea', england], ['Tottenham', england],
  ['Real Madrid', spain], ['Barcelona', spain], ['Atletico Madrid', spain], ['Bayern Munich', germany], ['Borussia Dortmund', germany],
  ['Mohun Bagan', ['ISL 2026-27']], ['East Bengal', ['ISL 2026-27']], ['Kerala Blasters', ['ISL 2026-27']], ['Bengaluru FC', ['ISL 2026-27']],
  ['Ferrari', ['Formula 1']], ['McLaren', ['Formula 1']], ['Red Bull Racing', ['Formula 1']], ['Mercedes', ['Formula 1']], ['Verstappen', ['Formula 1']], ['Hamilton', ['Formula 1']],
  ['Djokovic', tennis], ['Alcaraz', tennis], ['Sinner', tennis],
];
export function matchSports(q) {
  const n = norm(q), word = norm(ALIASES[n] ?? n);
  if (word.length < 3) return [];
  const team = TEAMS.find(([name]) => norm(name).includes(word));
  return Object.entries(COMPETITIONS)
    .filter(([, c]) => norm(c.competition).includes(word) || norm(c.sport) === norm(SPORTS[word] ?? '') || team?.[1].includes(c.competition))
    .map(([id, c]) => ({ id, name: c.competition, sport: c.sport, note: c.note, priced: c.platforms.length > 0, via: team?.[1].includes(c.competition) ? team[0] : null }));
}

// A title is a need met by any listing service; only the service's own catalogue counts as confirmed.
export function titleNeed(g) {
  const kind = g.type ?? 'title';
  return {
    title: true,
    key: g.key,
    label: `${g.name} (${[g.year, kind].filter(Boolean).join(' ')})`,
    anyOf: g.listings.map(l => l.service),
    unsure: g.listings.filter(l => l.basis !== 'listed').map(l => l.service),
    source: { source_url: g.listings[0]?.url ?? g.source },
  };
}

function picked(value) {
  const keys = String(value ?? '').split(',').filter(Boolean);
  if (keys.length > MAX_NEEDS) throw new UserError(`Pick up to ${MAX_NEEDS} titles.`);
  return keys.map(k => index().byKey.get(k));
}

const popular = JSON.parse(readFileSync(new URL('data/popular.json', import.meta.url)));

const LANGUAGES = ['Hindi', 'Tamil', 'Telugu', 'Malayalam', 'Kannada', 'Bangla', 'Marathi', 'Punjabi', 'English'];

export default {
  async options() {
    const today = new Date().toISOString().slice(0, 10);
    return {
      services: Object.entries(SERVICES).map(([id, name]) => ({ id, name, availability: availability(id, data.bundles.bundles, today) })),
      competitions: Object.entries(COMPETITIONS).map(([id, s]) => ({ id, name: s.competition, sport: s.sport, platforms: s.platforms })),
      languages: LANGUAGES,
      cards: data.offers.offers.map(o => ({ id: o.id, name: `${o.method}: ${o.benefit}` })),
      unread: Object.values(BLOCKED).map(([name, reason]) => ({ name, reason })),
    };
  },

  async details({ keys }) {
    return { results: await details(picked(keys).filter(Boolean).map(view)) };
  },

  // Something to look at before searching: titles with pictures, newest first.
  async browse({ lang = '', service = '' }) {
    if (lang && !LANGUAGES.includes(lang)) throw new UserError('Pick a language from the list.');
    if (service && !Object.hasOwn(SERVICES, service)) throw new UserError('Pick a service from the list.');
    if (!lang && !service) {
      return {
        results: popular.titles.map(k => index().byKey.get(k)).filter(Boolean).map(view),
        sports: popular.sports.filter(id => COMPETITIONS[id]).map(id => ({ id, name: COMPETITIONS[id].competition, platforms: COMPETITIONS[id].platforms })),
      };
    }
    const year = new Date().getFullYear();
    const hits = index().groups.filter(g => g.image && g.listings.length && (!g.year || g.year <= year)
      && (!lang || g.lang?.split(', ').includes(lang)) && (!service || g.listings.some(l => l.service === service)));
    hits.sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || b.listings.length - a.listings.length);
    return { results: hits.slice(0, 12).map(view), sports: [] };
  },

  // `q` searches; `keys` reloads titles that a shared link had picked.
  async titles({ q, keys }) {
    if (keys) return { results: picked(keys).filter(Boolean).map(view), sports: [] };
    const query = String(q ?? '').trim();
    if (query.length < 2 || query.length > 100) throw new UserError('Type a title between 2 and 100 characters.');
    return { results: search(index(), query).map(view), sports: matchSports(query) };
  },

  async plans({ service }) {
    const today = new Date().toISOString().slice(0, 10);
    const { list, note } = await bundles(today);
    return { ...planBrowser(service, { bundles: list, today }), notes: note ? [note] : [] };
  },

  async compare(params) {
    const today = new Date().toISOString().slice(0, 10);
    const found = picked(params.titles);
    if (found.includes(undefined)) throw new UserError('One of those titles is no longer in our list. Remove it and search again.');
    const placed = found.filter(g => g.listings.length);
    const unplaced = found.filter(g => !g.listings.length).map(g => ({ name: titleNeed(g).label, reason: "We don't know who streams this", url: g.source }));
    if (unplaced.length && !placed.length && !params.services && !params.sports) {
      return { needs: [], items: [], answer: null, without: [], fewer: null, turns: null, confirmed: [], confirmedMissing: [], check: [], direct: null, directMissing: [], free: [], sports: [], unavailable: unplaced, notes: [] };
    }
    const { list, note } = await bundles(today);
    const needs = placed.map(titleNeed);
    // Two titles can share a name and year; need labels must not.
    needs.forEach((n, i) => { if (needs.findIndex(x => x.label === n.label) < i) n.label += `, ${i + 1}`; });
    const result = compare(params, { bundles: list, today, titleNeeds: needs });
    result.unavailable.push(...unplaced);
    return { ...result, notes: note ? [note] : [] };
  },
};
