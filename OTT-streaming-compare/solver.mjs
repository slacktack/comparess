import { readFileSync } from 'node:fs';
import { bill, percent, round } from '../shared/money.mjs';
import { UserError } from '../shared/http.mjs';

const read = f => JSON.parse(readFileSync(new URL(`data/${f}.json`, import.meta.url)));
export const data = { plans: read('plans'), bundles: read('bundles'), sports: read('sports'), offers: read('offers') };

export const SERVICES = {
  netflix: 'Netflix', prime: 'Prime Video', jiohotstar: 'JioHotstar', sonyliv: 'SonyLIV', zee5: 'ZEE5',
  youtube: 'YouTube Premium', appletv: 'Apple TV', hoichoi: 'Hoichoi', manoramamax: 'ManoramaMAX', mubi: 'MUBI',
  stage: 'STAGE', sunnxt: 'Sun NXT', aha: 'aha', etvwin: 'ETV Win', lionsgate: 'Lionsgate Play',
  discovery: 'Discovery+', crunchyroll: 'Crunchyroll', fancode: 'FanCode', chaupal: 'Chaupal',
  planetmarathi: 'Planet Marathi', tarangplus: 'Tarang Plus',
};
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const PLATFORM = { JioHotstar: 'jiohotstar', SonyLIV: 'sonyliv', ZEE5: 'zee5', FanCode: 'fancode' };
export const COMPETITIONS = Object.fromEntries(data.sports.sports.map(s => [slug(s.competition), s]));

const RES = { '480p': 480, '720p': 720, HD: 720, '1080p': 1080, '4K': 2160, '4K HDR': 2160 };
const adsFlag = v => (v == null ? null : v === false || /^ad-free/i.test(v) ? false : true);
const age = (on, today) => (Date.parse(today) - Date.parse(on)) / 86400000;

function warningsFor(e, today) {
  const w = [];
  if (e.source_type === 'press_fallback') w.push('Price is from a press report, not the provider');
  if (/stale|\bold\b|undated|confirm|dated 2025|dated 2024/i.test(e.note ?? '')) w.push(`May be out of date: ${rupeeSign(e.note)}`);
  if (age(e.checked_on, today) > 30) w.push(`Last checked ${e.checked_on}`);
  return w;
}

export const inr = n => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const rupeeSign = s => String(s ?? '').replace(/\bRs\.? ?(?=\d)/g, '₹');

const src = e => ({ source_url: e.source_url, checked_on: e.checked_on, basis: e.basis });
const cover = (service, x = {}) => ({ service, screens: null, res: null, ads: null, sports: null, tv: null, notes: [], ...x });
const PLAN_SERVICE = {
  Netflix: 'netflix', JioHotstar: 'jiohotstar', SonyLIV: 'sonyliv', ZEE5: 'zee5', 'Amazon Prime': 'prime',
  'YouTube Premium': 'youtube', 'Apple TV': 'appletv', Hoichoi: 'hoichoi', ManoramaMAX: 'manoramamax', MUBI: 'mubi', STAGE: 'stage',
  'ETV Win': 'etvwin',
};

// Whether a plan plays on a TV, from the provider's own pages; null where they do not say.
function playsOnTv(service, p) {
  if (p.devices === 'mobile app' || /phone or tablet|Android\/iOS/.test(`${p.note} ${p.devices}`) || p.plan === 'Mobile') return false;
  if (service === 'netflix' || service === 'hoichoi' || service === 'manoramamax' || service === 'zee5' || service === 'etvwin') return true;
  if (service === 'jiohotstar') return p.plan === 'Super' || p.plan === 'Premium' ? true : null;
  if (service === 'sonyliv') return p.plan === 'LIV Premium' ? true : null;
  if (service === 'prime') return p.plan === 'Prime' ? true : null;
  if (service === 'stage') return /TV/.test(p.plan) ? true : null;
  return null;
}

export function planCover(p) {
  const service = PLAN_SERVICE[p.service];
  const c = cover(service, { screens: p.screens, res: RES[p.max_resolution] ?? null, ads: adsFlag(p.ads), tv: playsOnTv(service, p) });
  c.sports = service === 'jiohotstar' || service === 'sonyliv' ? true : service === 'zee5' ? /sports/i.test(p.plan) : false;
  if (c.tv === false) c.notes.push('Phone or tablet only');
  if (service === 'jiohotstar') {
    if (p.plan === 'Mobile') c.notes.push('Hollywood titles need a paid add-on');
    else if (p.plan === 'Premium') c.notes.push('Live sports and shows still carry ads');
  }
  if (typeof p.ads === 'string' && c.ads) c.notes.push(p.ads);
  return c;
}

export function planCandidates(today, plans = data.plans.plans) {
  const out = [];
  for (const p of plans) {
    const service = PLAN_SERVICE[p.service];
    if (!service || p.kind !== 'subscription' || /student|shopping/i.test(p.plan)) continue;
    // Regional, KidZ and Live TV packs are only part of ZEE5.
    if (service === 'zee5' && !p.plan.startsWith('All Access')) continue;
    out.push({
      id: p.id, provider: p.service, name: `${p.service} ${p.plan}`, kind: 'direct', price: p.price_inr, months: p.months,
      covers: [planCover(p)], autoRenew: p.auto_renew, warnings: warningsFor(p, today), ...src(p),
    });
  }
  // Ad-free Prime is Prime plus the add-on of the same length.
  for (const add of plans.filter(p => p.service === 'Amazon Prime' && p.plan === 'Ad-free add-on')) {
    const base = out.find(o => o.name === 'Amazon Prime Prime' && o.months === add.months);
    if (!base) continue;
    out.push({
      ...base, id: `${base.id}-ad-free`, name: 'Amazon Prime with ad-free add-on', price: round(base.price + add.price_inr),
      parts: [{ label: `Prime, ${add.months} month`, amount: base.price }, { label: 'Ad-free add-on', amount: add.price_inr }],
      covers: [{ ...base.covers[0], ads: false, notes: [] }], warnings: [...base.warnings, ...warningsFor(add, today)],
    });
  }
  return out;
}

const APP = {
  'YouTube Premium': 'youtube', 'Prime Video Mobile': 'prime', 'Amazon Prime Lite': 'prime', JioHotstar: 'jiohotstar',
  'Sony LIV': 'sonyliv', 'ZEE 5': 'zee5', 'Lionsgate Play': 'lionsgate', 'Discovery+': 'discovery', 'Sun NXT': 'sunnxt',
  ETVWin: 'etvwin', 'ETV Win': 'etvwin', Chaupal: 'chaupal', Hoichoi: 'hoichoi', FanCode: 'fancode', 'Times Play': null,
  'Tarang Plus': 'tarangplus', 'Netflix(Mobile)': 'netflix', 'Netflix(Basic)': 'netflix', 'Netflix Basic': 'netflix',
  ZEE5: 'zee5', 'ZEE5 Premium': 'zee5', 'JioHotstar Super': 'jiohotstar', 'JioHotstar Mobile': 'jiohotstar',
};

const MOBILE = { screens: 1, tv: false };
function bundleCover(app, b) {
  const name = app.replace(/ \(\d+ days\)$/, '');
  const service = APP[name];
  if (!service) return null;
  const text = b.detail_text ?? '';
  const c = cover(service, { sports: ['jiohotstar', 'sonyliv'].includes(service) ? true : null });
  const stated = app.match(/\((\d+) days\)$/)?.[1]
    ?? (service === 'jiohotstar' && text.match(/JioHotstar[^\n.]*?(\d+) days subscription/i)?.[1])
    ?? (service === 'sonyliv' && text.match(/Sony ?LIV for (\d+) Days/i)?.[1]);
  c.days = stated ? Number(stated) : null;
  if (service === 'netflix') {
    const mobile = /mobile/i.test(name);
    Object.assign(c, { screens: 1, res: mobile ? 480 : 720, ads: false, tv: !mobile });
    c.notes.push(mobile ? 'Netflix Mobile tier, phone or tablet only' : 'Netflix Basic tier');
  } else if (service === 'jiohotstar') {
    if (name === 'JioHotstar Super') Object.assign(c, { screens: 2, ads: true, tv: true });
    else if (name === 'JioHotstar Mobile' || /JioHotstar ?Mobile/i.test(text)) {
      Object.assign(c, MOBILE, { ads: true });
      c.notes.push('JioHotstar Mobile tier, one phone');
    } else c.notes.push('Tier not stated; telecom packs are normally the Mobile tier');
  } else if (service === 'prime') {
    if (/Mobile Edition|PVME/i.test(`${name} ${text}`) || name === 'Prime Video Mobile') {
      Object.assign(c, MOBILE, { ads: true });
      c.notes.push('Prime Video Mobile Edition, one phone');
    } else Object.assign(c, { screens: 1, res: 720, ads: true }) && c.notes.push('Prime Lite tier');
    const years = text.match(/Prime Lite for (\d+) years/i)?.[1];
    if (years) c.notes.push(`Prime Lite is included for ${years} years only`);
  } else if (service === 'youtube') c.ads = false;
  if (b.provider === 'Jio' && /via JioTV/i.test(text) && !['netflix', 'jiohotstar', 'prime', 'youtube'].includes(service)) {
    c.notes.push('Watched inside the JioTV app');
    if (service === 'zee5' && /sports excluded/i.test(text)) c.sports = false;
  }
  return c;
}

export function bundleCandidates(bundles, today) {
  const out = [];
  for (const b of bundles) {
    // Choose-one postpaid plans and aggregators with no app list cannot be counted as cover.
    if (!b.includes || b.includes.some(a => /^choose/i.test(a))) continue;
    const n = parseInt(b.validity, 10);
    const months = /month|cycle/i.test(b.validity ?? '') ? n || 1 : null;
    const days = /day/i.test(b.validity ?? '') ? n : null;
    if (!months && !days) continue;
    const addon = /addon|content_only/.test(b.kind) || (b.provider === 'Jio' && b.kind === 'prepaid' && !/unlimited (voice|calls)/i.test(b.detail_text ?? ''));
    const covers = [], dropped = [];
    for (const app of b.includes) {
      const c = bundleCover(app, b);
      if (!c) continue;
      if (c.days && days && c.days < days) dropped.push(`${SERVICES[c.service]} lasts ${c.days} of the ${days} days, so it is not counted`);
      else {
        if (c.days && days && c.days > days) c.notes.push(`Benefit runs ${c.days} days; cost here assumes you recharge every ${days}`);
        if (!covers.some(x => x.service === c.service)) covers.push(c);
      }
    }
    if (!covers.length) continue;
    out.push({
      id: b.id, provider: b.provider, name: `${b.provider} ${b.kind.startsWith('postpaid') ? 'postpaid' : addon ? 'add-on' : 'recharge'} ${inr(b.price_inr)}`,
      kind: addon ? 'addon' : 'base', price: b.price_inr, months, days, data: b.data ?? null, covers, dropped,
      autoRenew: null, warnings: warningsFor(b, today), ...src(b),
    });
  }
  return out;
}

const int = (v, name, min, max, fallback) => {
  if (v == null || v === '') return fallback;
  const n = Number(v);
  if (!/^\d+$/.test(v) || n < min || n > max) throw new UserError(`${name} must be a whole number from ${min} to ${max}.`);
  return n;
};
const list = (v, known, name) => {
  const items = [...new Set(String(v ?? '').split(',').filter(Boolean))];
  if (items.length > MAX_NEEDS) throw new UserError(`Pick at most ${MAX_NEEDS} ${name}.`);
  const bad = items.find(i => !Object.hasOwn(known, i));
  if (bad) throw new UserError(`Unknown ${name.replace(/s$/, '')}: ${bad.slice(0, 40)}`);
  return items;
};

export function parseRequest(p) {
  const req = {
    services: list(p.services, SERVICES, 'services'),
    sports: list(p.sports, COMPETITIONS, 'competitions'),
    screens: int(p.screens, 'Screens', 1, 4, 1),
    res: int(p.res, 'Resolution', 0, 2160, 0),
    ads: p.ads !== 'no',
    tv: p.tv === 'yes',
    maxMonths: int(p.maxmonths, 'Pay-ahead limit in months', 1, 12, 12),
    network: p.network || null,
    recharge: null,
    card: p.card || null,
  };
  for (const [name, value, ok] of [['Ads', p.ads, ['yes', 'no']], ['TV', p.tv, ['yes', 'no']]]) {
    if (value && !ok.includes(value)) throw new UserError(`${name} must be yes or no.`);
  }
  if (![0, 480, 720, 1080, 2160].includes(req.res)) throw new UserError('Resolution must be 480, 720, 1080 or 2160.');
  if (req.network && !['jio', 'airtel', 'vi', 'none'].includes(req.network)) throw new UserError('Network must be jio, airtel, vi or none.');
  if (p.recharge || p.every) {
    const amount = int(p.recharge, 'Recharge amount', 1, 10000);
    const every = int(p.every, 'Recharge days', 1, 400);
    if (!amount || !every) throw new UserError('Give both your recharge amount and how many days it lasts.');
    if (!['jio', 'airtel', 'vi'].includes(req.network)) throw new UserError('Pick your mobile network so the recharge can be compared with its packs.');
    req.recharge = { amount, every, monthly: round(amount * 30 / every) };
  }
  if (req.card && !data.offers.offers.some(o => o.id === req.card)) throw new UserError('Unknown card.');
  return req;
}

// Returns the names of unstated attributes, or null when a stated one fails.
export function check(c, need, req) {
  const unknown = [];
  const test = (value, wanted, ok, name) => {
    if (!wanted) return true;
    if (value == null) { unknown.push(name); return true; }
    return ok(value);
  };
  if (!test(c.screens, req.screens > 1, v => v >= req.screens, 'screens at once')) return null;
  if (!test(c.res, req.res > 0, v => v >= req.res, 'resolution')) return null;
  if (!test(c.ads, !req.ads, v => v === false, 'ads')) return null;
  if (!test(c.tv, req.tv, v => v === true, 'whether it plays on a TV')) return null;
  if (need.unsure?.includes(c.service)) unknown.push('whether this title streams on it in India');
  if (!test(c.sports, need.sport, v => v === true, 'whether live coverage of this competition is included')) return null;
  return unknown;
}

const months = c => c.months ?? c.days / 30;
const monthlyPrice = c => round(c.months ? c.price / c.months : c.price * 30 / c.days);
const period = c => (c.months ? (c.months === 1 ? '1 month' : `${c.months} months`) : `${c.days} days`);

// Every payment needed to cover 12 months, not the monthly figure times 12.
function yearly(c, req, paid, cashback) {
  const times = c.months ? Math.ceil(12 / c.months) : Math.ceil(365 / c.days);
  const each = c.months ? `every ${c.months === 1 ? 'month' : `${c.months} months`}` : `every ${c.days} days`;
  let amount = round(times * (paid - cashback));
  let note = `${times} payment${times > 1 ? 's' : ''} of ${inr(round(paid - cashback))}, ${each}`;
  if (c.kind === 'base' && req.recharge) {
    const mine = Math.ceil(365 / req.recharge.every);
    amount = Math.max(0, round(times * paid - mine * req.recharge.amount));
    note = `${times} payments of ${inr(paid)}, minus your ${mine} recharges of ${inr(req.recharge.amount)}, never below 0`;
  }
  return { amount, note };
}

// What one candidate costs, with the card applied where its terms are known.
export function cost(c, req, today) {
  const offer = data.offers.offers.find(o => o.id === req.card);
  const today_ = c.parts ? [...c.parts] : [{ label: `${c.name}, ${period(c)}`, amount: c.price }];
  const notes = [];
  let paid = c.price, cashback = 0, per = monthlyPrice(c);
  let formula = c.days ? `${inr(c.price)} x 30 / ${c.days} days` : c.months > 1 ? `${inr(c.price)} / ${c.months} months` : null;
  if (offer && c.kind === 'direct' && (!offer.valid_until || offer.valid_until >= today)) {
    if (offer.id === 'axis-myzone-sonyliv' && c.id === 'sonyliv-liv-premium-12m') {
      today_.push({ label: `${offer.issuer} free annual SonyLIV`, amount: -c.price, note: `${offer.conditions}. First year only` });
      paid = 0; per = 0; formula = 'Free for the first year with the card';
    } else if (offer.id === 'axis-sonyliv-ins25' && c.provider === 'SonyLIV') {
      notes.push(rupeeSign(`${offer.benefit} may apply until ${offer.valid_until}; not subtracted because ${offer.conditions}`));
    } else if (offer.id === 'sbi-cashback-online') {
      cashback = Math.min(percent(paid, offer.percent), offer.cap_inr);
      notes.push(rupeeSign(`${offer.issuer}: about ${inr(cashback)} comes back later on your statement. ${offer.conditions}`));
    }
  }
  if (c.kind === 'base' && req.recharge) {
    const extra = Math.max(0, round(per - req.recharge.monthly));
    formula = `${inr(c.price)} x 30 / ${30 * months(c)} days = ${inr(per)}, minus your ${inr(req.recharge.amount)} x 30 / ${req.recharge.every} = ${inr(req.recharge.monthly)}, never below 0`;
    notes.push('Replaces your current recharge; compare its data and calls with yours');
    per = extra;
  }
  return { today: today_, paid, cashback, monthly: round(Math.max(0, per - cashback / months(c))), year: yearly(c, req, paid, cashback), formula, notes };
}

// `seed` is a pack that must be bought, so that add-ons can sit on top of it.
const bit = i => 1 << i;

// Needs that any cover of another need also meets add nothing to the search.
export function coreNeeds(items, size) {
  const by = Array.from({ length: size }, (_, i) => items.flatMap((it, k) => (it.met[i] ? [k] : [])));
  const inside = (a, b) => a.length <= b.length && a.every(k => items[k].met[b.of]);
  by.forEach((list, i) => { list.of = i; });
  return by.filter(b => !by.some(a => a !== b && inside(a, b) && (a.length < b.length || a.of < b.of))).map(a => a.of);
}

function cheapestCover(items, size, seed) {
  const all = seed ? [...items, seed] : items;
  const core = coreNeeds(all, size);
  const maskOf = it => core.reduce((bits, i, j) => (it.met[i] ? bits | bit(j) : bits), 0);
  const paise = it => Math.round(it.cost.monthly * 100);
  // Only the cheapest candidate for each set of needs can matter.
  const cheapest = new Map();
  for (const it of items) {
    const mask = maskOf(it), had = cheapest.get(mask);
    if (mask && (!had || paise(it) < had.paise || (paise(it) === had.paise && it.cost.paid < had.it.cost.paid))) cheapest.set(mask, { it, mask, paise: paise(it) });
  }
  const byNeed = core.map((_, j) => [...cheapest.values()].filter(x => x.mask & bit(j)));
  const full = bit(core.length) - 1;
  const cost = new Float64Array(full + 1).fill(Infinity), count = new Uint8Array(full + 1), paid = new Float64Array(full + 1);
  const back = new Array(full + 1), from = new Int32Array(full + 1);
  const start = seed ? maskOf(seed) : 0;
  cost[start] = seed ? paise(seed) : 0; count[start] = seed ? 1 : 0; paid[start] = seed ? seed.cost.paid : 0;
  for (let mask = start; mask < full; mask++) {
    if (cost[mask] === Infinity) continue;
    // Order does not matter, so only the first missing need has to be filled here.
    for (const x of byNeed[31 - Math.clz32(~mask & (mask + 1))]) {
      const to = mask | x.mask, c = cost[mask] + x.paise, n = count[mask] + 1, p = paid[mask] + x.it.cost.paid;
      if (c < cost[to] || (c === cost[to] && (n < count[to] || (n === count[to] && p < paid[to])))) {
        cost[to] = c; count[to] = n; paid[to] = p; back[to] = x.it; from[to] = mask;
      }
    }
  }
  if (cost[full] === Infinity) return null;
  const picked = [];
  for (let m = full; m !== start; m = from[m]) picked.unshift(back[m]);
  if (seed) picked.unshift(seed);
  return { paise: cost[full], paid: paid[full], picked };
}

function option(found, needs) {
  const picked = found.picked;
  const covered = new Set();
  const unknowns = [];
  const items = picked.map(it => {
    const covers = needs.flatMap((n, i) => {
      const m = it.met[i];
      if (!m || covered.has(i)) return [];
      covered.add(i);
      if (m.unknown.length) unknowns.push(`${n.label} from ${it.c.name}: ${m.unknown.join(', ')} not stated`);
      const { screens, res, ads, tv, sports, notes } = m.cover;
      const unstated = [screens == null && 'screens', res == null && 'picture quality', ads == null && 'ads', tv == null && 'TV support',
        n.sport && sports == null && 'live coverage', n.unsure?.includes(m.cover.service) && 'whether it streams this title in India'].filter(Boolean);
      return [{ need: n.label, screens, res, ads, tv, notes, unstated }];
    });
    const c = it.c;
    return {
      name: c.name, provider: c.provider, kind: c.kind, price: c.price, billing: period(c), autoRenew: c.autoRenew, data: c.data ?? null,
      covers, monthly: it.cost.monthly, formula: it.cost.formula, notes: [...it.cost.notes, ...(c.dropped ?? [])],
      warnings: c.warnings, source_url: c.source_url, checked_on: c.checked_on, basis: c.basis,
    };
  });
  const cashback = round(picked.reduce((s, it) => s + it.cost.cashback, 0));
  return {
    items,
    today: bill(picked.flatMap(it => it.cost.today)),
    monthly: bill(picked.map(it => ({ label: it.c.name, amount: it.cost.monthly, note: it.cost.formula ?? undefined }))),
    year: bill(picked.map(it => ({ label: it.c.name, amount: it.cost.year.amount, note: it.cost.year.note }))),
    data: picked.flatMap(it => (it.c.data ? [`${it.c.data} with ${it.c.name}`] : [])),
    monthlyBasis: picked.some(it => it.cost.formula) ? 'estimated' : 'published',
    cashbackLater: cashback,
    unknowns,
    tax: 'Tax treatment not stated by the provider',
  };
}

export const MAX_NEEDS = 24;

export function solve(needs, candidates, req, today, only) {
  const usable = candidates.filter(c => (c.months ? c.months <= req.maxMonths : c.days <= req.maxMonths * 31)
    && (c.kind === 'direct' || (req.network !== 'none' && (!req.network || c.provider.toLowerCase() === req.network))));
  const items = usable.map(c => {
    const met = needs.map(n => {
      const tries = c.covers.filter(x => n.anyOf.includes(x.service)).map(x => ({ cover: x, unknown: check(x, n, req) })).filter(t => t.unknown);
      return tries.sort((a, b) => a.unknown.length - b.unknown.length)[0] ?? null;
    });
    return { c, met, cost: cost(c, req, today) };
  }).filter(it => it.met.some(Boolean));

  const run = strict => {
    const pool = items.map(it => {
      const met = it.met.map(m => (m && (!strict || !m.unknown.length) ? m : null));
      return { ...it, met, mask: met.reduce((bits, m, i) => (m ? bits | (1 << i) : bits), 0) };
    }).filter(it => it.mask);
    const reach = pool.reduce((bits, it) => bits | it.mask, 0);
    const idx = needs.map((_, i) => i).filter(i => reach & (1 << i));
    const squeeze = it => ({ ...it, met: idx.map(i => it.met[i]), mask: idx.reduce((bits, i, j) => (it.mask & (1 << i) ? bits | (1 << j) : bits), 0) });
    const wanted = idx.map(i => needs[i]);
    const small = pool.map(squeeze);
    const direct = small.filter(it => it.c.kind === 'direct');
    const bases = small.filter(it => it.c.kind === 'base');
    const addons = small.filter(it => it.c.kind === 'addon');
    // One phone number: at most one base pack. Add-ons need it, or the recharge the user already has.
    const extra = req.recharge ? addons : [];
    const contexts = [[[...direct, ...extra]], ...bases.map(b => [[...direct, b, ...extra]])];
    if (!req.recharge) contexts.push(...bases.map(b => [[...direct, ...addons.filter(a => a.c.provider === b.c.provider)], b]));
    const seen = new Map();
    for (const [pool_, seed] of wanted.length ? contexts : []) {
      const found = cheapestCover(pool_, wanted.length, seed);
      if (found) seen.set(found.picked.map(it => it.c.id).sort().join(), found);
    }
    const ranked = [...seen.values()].sort((a, b) => a.paise - b.paise || a.paid - b.paid || a.picked.length - b.picked.length);
    const sold = wanted.map((_, j) => j).filter(j => direct.some(it => it.mask & (1 << j)));
    const only = it => ({ ...it, met: sold.map(j => it.met[j]), mask: sold.reduce((bits, j, k) => (it.mask & (1 << j) ? bits | (1 << k) : bits), 0) });
    const allDirect = sold.length ? cheapestCover(direct.map(only), sold.length) : null;
    return {
      options: ranked.slice(0, 5).map(f => option(f, wanted)),
      direct: allDirect && option(allDirect, sold.map(j => wanted[j])),
      missing: needs.filter((_, i) => !(reach & (1 << i))).map(n => n.label),
      directMissing: wanted.filter((_, j) => !sold.includes(j)).map(n => n.label),
    };
  };
  return only ? { [only]: run(only === 'strict') } : { strict: run(true), loose: run(false) };
}

// The answer, what each item adds to it, a shorter list that saves, and watching in turn.
export function insights({ needs, candidates, req, today, strict, loose }) {
  const mode = strict.options.length ? 'strict' : 'loose';
  const answer = (mode === 'strict' ? strict : loose).options[0];
  if (!answer) return { answer: null, without: [], fewer: null, turns: null };
  const covered = new Set(answer.items.flatMap(i => i.covers.map(c => c.need)));
  const priced = needs.filter(n => covered.has(n.label));
  const monthlyFor = list => (list.length ? solve(list, candidates, req, today, mode)[mode].options[0].monthly.total : 0);
  const full = answer.monthly.total;
  const without = [];
  let fewer = null;
  if (priced.length > 1) {
    const drop = gone => ({ gone: gone.map(n => n.label), monthly: monthlyFor(priced.filter(n => !gone.includes(n))) });
    const ones = priced.map(n => drop([n]));
    for (const o of ones) if (o.monthly < full) without.push({ label: o.gone[0], saving: round(full - o.monthly) });
    // Worth saying only for a tenth of the bill or ₹50 a month.
    const worth = o => full - o.monthly >= Math.min(50, full / 10);
    const best = list => list.filter(worth).sort((a, b) => a.monthly - b.monthly)[0];
    let found = best(ones);
    if (priced.length > 2) {
      const pairs = priced.flatMap((a, i) => priced.slice(i + 1).map(b => drop([a, b])));
      const two = best(pairs);
      // Dropping two is offered only when it beats dropping one by as much again.
      if (two && (!found || found.monthly - two.monthly >= Math.min(50, full / 10))) found = two;
    }
    if (found) fewer = { without: found.gone, monthly: found.monthly, saving: round(full - found.monthly) };
  }
  return { answer: { ...answer, confirmed: mode === 'strict' }, without: without.sort((a, b) => b.saving - a.saving), fewer, turns: inTurn(answer, needs, req, today) };
}

// One service a month, in rotation, against holding them all. Only for films and series on direct plans.
function inTurn(answer, needs, req, today) {
  const titles = new Set(needs.filter(n => n.title).map(n => n.label));
  const turnable = answer.items.filter(i => i.kind === 'direct' && i.covers.length && i.covers.every(c => titles.has(c.need)));
  if (turnable.length < 2 || turnable.length > 12) return null;
  const monthlies = planCandidates(today).filter(c => c.months === 1);
  const plans = turnable.map(item => {
    const wanted = needs.filter(n => item.covers.some(c => c.need === n.label));
    const fits = monthlies.filter(c => wanted.every(n => c.covers.some(x => n.anyOf.includes(x.service) && check(x, n, req))));
    return fits.sort((a, b) => a.price - b.price)[0];
  });
  if (plans.some(p => !p)) return null;
  const months = plans.map((_, i) => Math.floor(12 / plans.length) + (i < 12 % plans.length ? 1 : 0));
  const turn = round(plans.reduce((sum, p, i) => sum + p.price * months[i], 0));
  const together = round(answer.year.lines.filter(l => turnable.some(i => i.name === l.label)).reduce((sum, l) => sum + l.amount, 0));
  if (turn >= together) return null;
  return {
    turn, together, saving: round(together - turn), plans: plans.map((p, i) => ({ name: p.name, price: p.price, months: months[i] })),
    formula: plans.map((p, i) => `${inr(p.price)} x ${months[i]} months`).join(' + '),
  };
}

export function compare(params, { bundles = data.bundles.bundles, today = new Date().toISOString().slice(0, 10), titleNeeds = [] } = {}) {
  const req = parseRequest(params);
  const free = [];
  const needs = req.services.map(s => ({ label: SERVICES[s], anyOf: [s], key: s }));
  const nobody = [];
  for (const id of req.sports) {
    const s = COMPETITIONS[id];
    if (s.platforms.some(p => /free/i.test(p))) free.push({ name: s.competition, where: s.platforms.join(', '), source_url: s.source_url, checked_on: s.checked_on, basis: s.basis });
    else if (!s.platforms.length) nobody.push({ name: s.competition, reason: s.note, url: s.source_url });
    else needs.push({ label: s.competition, anyOf: s.platforms.map(p => PLATFORM[p]), sport: true, source: s, key: id });
  }
  needs.push(...titleNeeds);
  if (!needs.length && !free.length && !nobody.length) throw new UserError('Pick at least one service, competition or title.');
  if (needs.length > MAX_NEEDS) throw new UserError(`Pick at most ${MAX_NEEDS} things in one search.`);

  const candidates = [...planCandidates(today), ...bundleCandidates(bundles, today)];
  const { strict, loose } = solve(needs, candidates, req, today);
  const unavailable = loose.missing.map(label => {
    const need = needs.find(n => n.label === label);
    const names = need.anyOf.map(s => SERVICES[s]);
    const unpriced = data.plans.unpriced.find(u => names.includes(u.service));
    const kind = need.anyOf.map(s => availability(s, bundles, today));
    return {
      name: label,
      reason: kind.every(k => k === 'none') ? `No price we could verify for ${names.join(' or ')}`
        : kind.every(k => k === 'packs') ? `${names.join(' or ')} is priced only inside telecom packs, and none fits your settings`
          : 'No plan we know meets your screens, quality, ads, TV, network or pay-ahead settings',
      url: unpriced?.source_url ?? need.source?.source_url ?? data.plans.plans.find(p => need.anyOf.includes(PLAN_SERVICE[p.service]))?.source_url ?? null,
    };
  });
  const best = strict.missing.length === loose.missing.length ? strict.options[0]?.monthly.total : undefined;
  unavailable.push(...nobody);
  return {
    request: req,
    ...insights({ needs, candidates, req, today, strict, loose }),
    items: needs.map(n => ({
      label: n.label, key: n.key, kind: n.sport ? 'sport' : n.title ? 'title' : 'service',
      platforms: Object.fromEntries(n.anyOf.map(s => [s, n.unsure?.includes(s) ? 'check' : 'yes'])),
    })),
    needs: needs.map(n => n.label).filter(l => !loose.missing.includes(l)),
    confirmed: strict.options,
    confirmedMissing: strict.missing.filter(m => !loose.missing.includes(m)),
    check: loose.options.filter(o => o.unknowns.length && (best === undefined || o.monthly.total < best)),
    direct: strict.direct,
    directMissing: strict.directMissing.filter(m => !loose.missing.includes(m)),
    free,
    sports: needs.filter(n => n.sport).map(n => ({ competition: n.label, platforms: n.source.platforms, valid_until: n.source.valid_until, source_url: n.source.source_url, checked_on: n.source.checked_on, basis: n.source.basis })),
    unavailable,
  };
}

export function availability(service, bundles = data.bundles.bundles, today = '2026-12-23') {
  if (planCandidates(today).some(c => c.covers[0].service === service)) return 'direct';
  return bundleCandidates(bundles, today).some(c => c.covers.some(x => x.service === service)) ? 'packs' : 'none';
}

// Every plan and telecom pack for one service, cheapest a month first.
export function planBrowser(service, { bundles = data.bundles.bundles, today = new Date().toISOString().slice(0, 10) } = {}) {
  if (!Object.hasOwn(SERVICES, service)) throw new UserError('Pick one service from the list.');
  const byMonth = (a, b) => a.monthly - b.monthly;
  const attrs = ({ screens, res, ads, tv, notes }) => ({ screens, res, ads, tv, notes });
  const direct = data.plans.plans.filter(p => PLAN_SERVICE[p.service] === service).map(p => ({
    name: p.plan, addon: p.kind === 'addon', price: p.price_inr, billing: period(p), monthly: round(p.price_inr / p.months),
    formula: p.months > 1 ? `${inr(p.price_inr)} / ${p.months} months` : null,
    // An add-on has no screen or quality of its own.
    ...(p.kind === 'addon' ? { screens: null, res: null, ads: null, tv: null, notes: ['Added on top of a plan'] } : attrs(planCover(p))),
    autoRenew: p.auto_renew, warnings: warningsFor(p, today), ...src(p),
  })).sort(byMonth);
  const packs = bundleCandidates(bundles, today).flatMap(c => {
    const x = c.covers.find(v => v.service === service);
    return x ? [{ name: c.name, addon: c.kind === 'addon', price: c.price, billing: period(c), monthly: monthlyPrice(c),
      formula: c.days ? `${inr(c.price)} x 30 / ${c.days} days` : null, data: c.data, ...attrs(x), warnings: c.warnings, source_url: c.source_url, checked_on: c.checked_on, basis: c.basis }] : [];
  }).sort(byMonth);
  return { service, name: SERVICES[service], availability: availability(service, bundles, today), direct, packs };
}
