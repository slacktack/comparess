import { readFileSync } from 'node:fs';
import { bill, percent, round } from '../shared/money.mjs';
import { UserError } from '../shared/http.mjs';
import { norm } from '../shared/places.mjs';
import { bsnlCircleOf } from './bsnl.mjs';

const read = name => JSON.parse(readFileSync(new URL(`./data/${name}`, import.meta.url)));
export const data = { plans: read('plans.json'), excitelPins: read('excitel_pincodes.json') };

export const SORTS = ['monthly', 'today', 'speed', 'permbps'];
// Netflix's figure for one stream at each quality.
export const STREAMS = { source_url: 'https://help.netflix.com/en/node/306', checked_on: '2026-12-23', hd: 3, fhd: 5, uhd: 15 };
const PINNED = 'Pincode listed by provider', CITY = 'City listed by provider';
const STATE = 'State listed by provider', NATIONAL = 'Sold nationally, check your address';

const slim = s => String(s ?? '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '');

// Neighbouring places that share a district but are listed separately.
const SEPARATE = new Set(['mumbai', 'navimumbai', 'thane', 'noida', 'greaternoida']);

export function places(place) {
  const state = norm(place.state);
  const city = state === 'delhi' ? 'delhi' : norm(String(place.city ?? '').replace(/ (tehsil|taluk|district)$/i, ''));
  let district = norm(String(place.district ?? '').replace(/ district$/i, ''));
  if (!district || district === city || SEPARATE.has(city) || SEPARATE.has(district)) district = null;
  const localities = ['powai', 'kharghar'].filter(l => slim(place.label).includes(l));
  return { pin: place.pincode ?? null, city, district, state, localities };
}

// First city in `list` that matches the place, keeping the provider's own spelling.
function cityIn(list, at) {
  for (const [key, how] of [...at.localities.map(l => [l, null]), [at.city, null], [at.district, 'district']]) {
    const found = key && list.find(c => norm(c) === key);
    if (found) return { found, how };
  }
  return null;
}

// RailWire splits Uttar Pradesh by telecom circle.
const UP_WEST = new Set(['agra', 'aligarh', 'amroha', 'baghpat', 'bareilly', 'bijnor', 'budaun', 'bulandshahr', 'etah', 'etawah',
  'firozabad', 'gautambuddhanagar', 'noida', 'greaternoida', 'ghaziabad', 'hapur', 'hathras', 'kasganj', 'mainpuri', 'mathura',
  'meerut', 'moradabad', 'muzaffarnagar', 'pilibhit', 'rampur', 'saharanpur', 'sambhal', 'shahjahanpur', 'shamli']);
const RAILWIRE_STATE = { Himachal: 'Himachal Pradesh', 'Jammu Kasmir': 'Jammu and Kashmir', 'Madhya Pradhesh': 'Madhya Pradesh', andhra: 'Andhra Pradesh' };

function railwireState(page, at) {
  if (page === 'Up East' || page === 'Up west') {
    const west = UP_WEST.has(at.city) || UP_WEST.has(at.district);
    return at.state === 'uttarpradesh' && west === (page === 'Up west');
  }
  if (page === 'Maharashtra Goa') return at.state === 'maharashtra' || at.state === 'goa';
  return norm(RAILWIRE_STATE[page] ?? page) === at.state;
}

// Netplus states are from the FAQ on its plan page.
const STATE_ONLY = {
  Netplus: ['Punjab', 'Chandigarh', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir', 'Rajasthan'],
  Asianet: ['Kerala'],
};

export function coverage(row, place) {
  const at = places(place), url = row.source_url;
  if (row.provider === 'Excitel' && at.pin) return data.excitelPins[at.pin] ? { label: PINNED, url } : null;
  if (row.provider === 'RailWire') {
    const page = (row.states ?? [row.state]).find(s => railwireState(s, at));
    return page ? { label: STATE, url: `https://www.railwire.co.in/${page.replaceAll(' ', '_')}.php` } : null;
  }
  if (row.provider === 'BSNL' && row.circle) {
    return bsnlCircleOf(place) === row.circle ? { label: 'BSNL circle listed by provider', url } : null;
  }
  if (STATE_ONLY[row.provider]) return STATE_ONLY[row.provider].some(s => norm(s) === at.state) ? { label: STATE, url } : null;
  if (row.cities) {
    const hit = cityIn(row.cities, at);
    if (!hit) return null;
    return {
      label: CITY,
      note: hit.how ? `Matched on your district, ${place.district}, not your town.` : null,
      url: row.provider === 'Tata Play Fiber' ? `https://www.tataplayfiber.com/broadband-plans/${hit.found}` : url,
      city: hit.found,
    };
  }
  return { label: NATIONAL, url };
}

const OTT_APP = /netflix|prime|hotstar|zee5|xstream|apple tv|sonyliv/i;
export function ott(row) {
  if (row.ott?.some(o => OTT_APP.test(o))) return row.ott.join(', ');
  return /ott/i.test(row.ott_note ?? '') ? row.ott_note : null;
}

function calls(row) {
  if (/unlimited calls/i.test(row.notes ?? '')) return 'Unlimited calls to any network';
  return row.provider === 'Airtel' ? 'Unlimited voice' : null;
}

const termMonths = term => term.months ?? term.days / 30;
function termText(term) {
  if (term.days) return `${term.days} days`;
  return term.months === 1 ? '1 month' : `${term.months} months`;
}

function dataText(row) {
  if (row.data_cap_gb) return `${row.data_cap_gb} GB, then ${row.post_fup_mbps ? `${row.post_fup_mbps} Mbps` : 'a speed not stated'}`;
  return row.unlimited ? 'Unlimited, fair-use limit not stated' : 'Not stated';
}

export function fullSpeedHours(capGB, speed) {
  if (!capGB || !speed) return null;
  const hours = Math.round(capGB * 8000 / speed / 3600);
  return { hours, formula: `${capGB} GB x 8000 / ${speed} Mbps / 3600 = about ${hours} hours` };
}

export const handles = speed => (speed >= STREAMS.hd
  ? `About ${Math.floor(speed / STREAMS.uhd)} 4K, ${Math.floor(speed / STREAMS.fhd)} Full HD or ${Math.floor(speed / STREAMS.hd)} HD streams at once`
  : null);

const airtelAdvance = row => row.provider === 'Airtel' && termMonths(row.term) === 1;

// One scenario: GST either added or not.
function scenario(row, months, addGst) {
  const listed = row.term_total_ex_gst ?? (row.price_unit === 'per_month' ? row.price_inr * months : row.price_inr);
  const lines = [{
    label: row.price_unit === 'per_month' && months > 1 ? `Plan, ${row.price_inr} x ${months} months` : `Plan for ${termText(row.term)}`,
    amount: listed,
  }];
  if (addGst) lines.push({ label: row.gst === 'extra' ? '18% GST' : '18% GST, if extra (not stated)', amount: percent(listed, 18) });
  if (row.term_total_inc_gst != null) {
    const gap = round(row.term_total_inc_gst - bill(lines).total);
    if (gap) lines.push({ label: Math.abs(gap) < 1 ? 'Rounding in the provider total' : 'Difference in the provider total', amount: gap });
  }
  const regular = bill(lines);

  const first = [...regular.lines];
  if (row.installation_inr != null) first.push({ label: row.provider === 'RailWire' ? 'Installation, at most' : 'Installation', amount: row.installation_inr });
  if (airtelAdvance(row)) first.push({ label: 'Installation and hardware advance', note: 'May be adjusted against later bills', amount: 1500 });
  if (row.deposit_inr != null) first.push({ label: 'Refundable deposit', amount: row.deposit_inr });

  const oneOff = row.installation_inr ?? 0;
  const spread = round(months);
  const monthly = bill([{
    label: oneOff ? `(${regular.total} bill + ${oneOff} installation) / ${spread} months` : `${regular.total} bill / ${spread} months`,
    amount: (regular.total + oneOff) / months,
  }]);
  const year = bill([{
    label: `${regular.total} bill x 12 / ${spread} months${oneOff ? ` + ${oneOff} installation` : ''}`,
    amount: regular.total * 12 / months + oneOff,
  }]);
  const two = bill([{
    label: `${regular.total} bill x 24 / ${spread} months${oneOff ? ` + ${oneOff} installation` : ''}`,
    amount: regular.total * 24 / months + oneOff,
  }]);
  return { regular, today: bill(first), monthly, year, two };
}

export function price(row) {
  const months = termMonths(row.term);
  const high = scenario(row, months, row.gst !== 'included');
  const low = row.gst == null ? scenario(row, months, false) : null;
  const leftOut = [];
  if (row.installation_inr == null && !airtelAdvance(row)) leftOut.push('installation');
  if (row.deposit_inr == null) leftOut.push('deposit');
  if (row.router == null) leftOut.push('any router charge');
  return {
    months, ...high,
    low: low && { regular: low.regular.total, today: low.today.total, monthly: low.monthly.total, year: low.year.total, two: low.two.total },
    leftOut,
  };
}

const fromText = row => (row.third_party ? `From ${row.third_party}, not from ${row.brand}` : null);

// A monthly figure with no term behind it, so no bill can be worked out.
function starting(row, cover) {
  const pack = row.value_pack?.[cover.city];
  return {
    provider: row.provider, plan: row.plan, speed: row.speed_mbps, price: row.price_inr, gst: row.gst,
    withGst: row.gst === 'extra' ? round(row.price_inr + percent(row.price_inr, 18)) : null,
    note: [row.notes, pack && `City value pack from Rs ${pack}, speed not reported.`].filter(Boolean).join(' ') || null,
    from: fromText(row), basis: row.basis, source_url: row.source_url, checked_on: row.checked_on,
  };
}

// The provider's own page; two feeds are not pages a person can open.
const PAGE = { Excitel: 'https://www.excitel.com/broadband-plans/', Timbl: 'https://www.timbl.co.in/' };
const CHECK = {
  Airtel: 'https://www.airtel.in/new-connection/broadband/', Jio: 'https://www.jio.com/selfcare/plans/fiber/fiber-prepaid-plans-list/',
  'Jio AirFiber': 'https://www.jio.com/selfcare/interest/airfiber/',
};

// Sentences that repeat what the card already shows.
const REPEATS = /^(T?This plan offers|Terms and Conditions|Taxes Extra|Installation is a standardised|Unlimited calls|Deposit is refundable|Infiniti 500)/i;
const tidy = note => String(note ?? '').split(/(?<=\.) +/).filter(s => s && !REPEATS.test(s)).join(' ');

const inr = n => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const mark = (state, text) => ({ state, text: text ?? { yes: 'Yes', no: 'No', unknown: 'Not stated' }[state] });
const unknown = () => mark('unknown');
const STREAMING = /netflix|prime|hotstar|zee5|xstream|apple tv|sonyliv/i;

// What the plan gives: yes, no, or not stated. A missing fact is never a no.
export function features(row) {
  const cap = row.data_cap_gb ? `${row.data_cap_gb} GB at full speed` : null;
  const streams = ott(row), label = row.ott_note ?? '', advance = airtelAdvance(row);
  const router = !row.router ? unknown() : /not on monthly/i.test(row.router) && termMonths(row.term) <= 1 ? mark('no', 'Not on monthly plans')
    : /unclear/i.test(row.router) ? mark('unknown', 'Unclear on their page') : /free/i.test(row.router) ? mark('yes') : unknown();
  const fee = (value, none, some) => (value == null ? unknown() : value === 0 ? mark('yes', none) : mark('no', some));
  return {
    unlimited: row.unlimited === true || row.post_fup_mbps ? mark('yes', cap ?? 'Yes') : row.unlimited === false ? mark('no', cap ?? 'No') : mark('unknown', cap ? `${cap}, then not stated` : null),
    streaming: streams ? mark('yes', streams) : /live TV/i.test(label) ? mark('no', 'Live TV only') : unknown(),
    router,
    installation: advance ? mark('no', '₹1,500 advance') : fee(row.installation_inr, 'Free', `${row.provider === 'RailWire' ? 'Up to ' : ''}${inr(row.installation_inr ?? 0)}`),
    deposit: fee(row.deposit_inr, 'None', `${inr(row.deposit_inr ?? 0)}, refundable`),
    calls: calls(row) ? mark('yes') : unknown(),
    tv: /TV channels|live TV/i.test(`${row.notes} ${label} ${row.ott?.join()}`) ? mark('yes') : unknown(),
    gstIn: row.gst == null ? unknown() : row.gst === 'included' ? mark('yes') : mark('no', '18% on top'),
    payMonthly: termMonths(row.term) <= 1 ? mark('yes') : mark('no', `${termText(row.term)} at once`),
    symmetric: unknown(),
    live: row.basis === 'live' ? mark('yes') : mark('no', 'Stored copy'),
  };
}

// Short points worked out from the plan's own facts.
export function prosCons(it) {
  const f = it.features, is = (key, state) => f[key].state === state;
  const good = [
    it.ott && 'Streaming apps included', is('installation', 'yes') && 'No installation fee', is('deposit', 'yes') && 'No deposit',
    is('payMonthly', 'yes') && 'Pay month to month', is('router', 'yes') && 'Free router', is('calls', 'yes') && 'Calls included',
    is('gstIn', 'yes') && 'GST already in the price',
  ].filter(Boolean).slice(0, 3);
  const watch = [
    it.from,
    it.eligibility,
    f.installation.state === 'no' && `${f.installation.text}${/advance/.test(f.installation.text) ? '' : ' installation'} on day one`,
    !is('payMonthly', 'yes') && `${inr(it.today.total)} due up front for ${it.term}`,
    it.deposit > 0 && `${inr(it.deposit)} deposit, refundable`,
    it.after && it.hours && `Slows to ${it.after} Mbps after ${it.cap} GB`,
    it.gst == null && 'GST not stated, may add 18%',
    is('installation', 'unknown') && 'Installation fee not stated',
    it.national && 'Check they serve your address',
  ].filter(Boolean).slice(0, 3);
  return { good, watch };
}

export const ROWS = [
  ['unlimited', 'Unlimited data'], ['streaming', 'Streaming apps'], ['router', 'Free router'], ['installation', 'Free installation'],
  ['deposit', 'No deposit'], ['calls', 'Calls included'], ['tv', 'TV channels'], ['gstIn', 'GST in the price'],
  ['payMonthly', 'Pay monthly'], ['symmetric', 'Same speed up and down'], ['live', 'Live price'],
  ['speed', 'Speed'], ['today', 'Cash today'], ['year', 'Cost over 1 year'], ['two', 'Cost over 2 years'],
  ['perMbps', 'Per Mbps a month'], ['after', 'Speed after data limit'], ['contract', 'Paid ahead'],
];

const values = it => {
  const or = n => (it.low ? `${inr(n)}, GST not stated` : inr(n));
  const value = text => ({ state: 'value', text });
  return {
    speed: value(`${it.speed} Mbps`), today: value(or(it.today.total)), year: value(or(it.year.total)), two: value(or(it.two.total)),
    perMbps: value(inr(it.perMbps)), after: it.after ? value(`${it.after} Mbps`) : unknown(), contract: value(it.term),
  };
};

const lowest = (list, get) => list.reduce((a, b) => (a && get(a) <= get(b) ? a : b), null);

// One column a provider, its cheapest matching plan; third-party and unpriced last.
export function table(plans, unpriced) {
  const cheapest = new Map();
  for (const it of [...plans].sort((a, b) => a.rural - b.rural || a.monthly.total - b.monthly.total)) {
    if (!cheapest.has(it.provider)) cheapest.set(it.provider, it);
  }
  const columns = [...cheapest.values()].sort((a, b) => Boolean(a.from) - Boolean(b.from) || a.monthly.total - b.monthly.total)
    .map(it => ({
      provider: it.provider, plan: it.plan, id: it.id, speed: it.speed, monthly: it.monthly.total, low: it.low?.monthly ?? null,
      from: it.from, url: it.page, labels: [], ...prosCons(it), cells: { ...it.features, ...values(it) },
    }));
  // Third-party and rural prices never earn a label.
  const own = plans.filter(it => !it.from && !it.rural), full = own.filter(it => it.rankable);
  const cheap = lowest(own, x => x.monthly.total);
  // "Watch out" under the label says which fees are missing.
  const say = (text, it, unknowns) => [text, unknowns && (it.gst == null || it.features.installation.state === 'unknown') && 'some fees not stated',
    it.national && 'if they serve you'].filter(Boolean).join(', ');
  const add = (text, it, { unknowns = false, top = false } = {}) => {
    const column = it && columns.find(c => c.provider === it.provider);
    if (!column) return;
    const other = column.id === it.id ? '' : `: their ${it.speed} Mbps plan${it.months > 1 ? ` paid for ${it.term}` : ''}`;
    column.labels.push({ text: say(text, it, unknowns) + other, id: it.id, top });
  };
  add('Lowest monthly price', cheap, { unknowns: true, top: true });
  const stated = lowest(full, x => x.monthly.total);
  if (stated && stated.id !== cheap.id && stated.monthly.total <= cheap.monthly.total * 1.25) add('Lowest with every fee stated', stated);
  const year = lowest(own, x => x.year.total);
  if (year && year.provider !== cheap.provider) add('Lowest cost over a year', year, { unknowns: true });
  add('Fastest for the money', lowest(full, x => x.perMbps));
  add('Cheapest with streaming', lowest(full.filter(x => x.ott), x => x.monthly.total));
  for (const u of unpriced) {
    if (cheapest.has(u.name) || columns.some(c => c.provider === u.name)) continue;
    columns.push({ provider: u.name, plan: null, id: null, monthly: null, from: u.from ?? null, url: u.url, reason: u.reason, labels: [], good: [], watch: [], cells: {} });
  }
  for (const c of columns) for (const [key] of ROWS) c.cells[key] ??= unknown();
  const priced = columns.filter(c => c.id);
  const rows = ROWS.map(([key, label]) => ({ key, label, same: new Set(priced.map(c => `${c.cells[key].state}|${c.cells[key].text}`)).size < 2 }));
  return { rows, columns };
}

function item(row, cover) {
  const cost = price(row);
  const notes = [];
  if (airtelAdvance(row)) notes.push('Airtel\'s page disagrees with itself on whether the Rs 1500 comes off later bills.');
  else if (tidy(row.notes)) notes.push(tidy(row.notes));
  if (cover.note) notes.push(cover.note);
  // Some rural tariffs say so only in the plan name.
  const ruralByName = /\brural\b/i.test(row.plan) && row.eligibility !== 'Rural areas only';
  const rural = row.eligibility === 'Rural areas only' || ruralByName;
  const eligibility = [ruralByName ? 'Rural plan, going by its name' : null, row.eligibility].filter(Boolean).join('. ') || null;
  const notStated = [
    ...(row.gst == null ? ['GST'] : []), ...cost.leftOut,
    ...(row.connection ? [] : ['prepaid or postpaid']), ...(row.data_cap_gb ? [] : ['data limit']),
    ...(calls(row) ? [] : ['calls']), ...(ott(row) ? [] : ['OTT apps']),
  ];
  return {
    id: [row.provider, row.plan, row.price_inr, termText(row.term), cost.today.total].join('|'),
    provider: row.provider, plan: row.plan.replace(/\s*\([^)]*_[^)]*\)/, ''), speed: row.speed_mbps,
    data: dataText(row), cap: row.data_cap_gb ?? null, after: row.post_fup_mbps ?? null, hours: fullSpeedHours(row.data_cap_gb, row.speed_mbps),
    handles: handles(row.speed_mbps), ott: ott(row), calls: calls(row),
    term: termText(row.term), connection: row.connection ?? null, eligibility,
    installation: row.installation_inr, deposit: row.deposit_inr, router: row.router, gst: row.gst,
    coverage: cover.label, national: cover.label === NATIONAL, notes, notStated, rural,
    features: features(row), router: row.router, apps: row.ott?.filter(o => STREAMING.test(o)) ?? [],
    page: CHECK[row.provider] ?? PAGE[row.provider] ?? cover.url,
    ...cost,
    perMbps: row.speed_mbps ? round(cost.monthly.total / row.speed_mbps) : null,
    // Only a complete, open-to-anyone price may be called cheapest.
    rankable: row.gst != null && row.installation_inr != null && !rural && !row.third_party,
    from: fromText(row),
    basis: row.basis, source_url: PAGE[row.provider] ?? cover.url, checked_on: row.checked_on,
  };
}

const BY = {
  monthly: (a, b) => a.monthly.total - b.monthly.total,
  today: (a, b) => a.today.total - b.today.total,
  speed: (a, b) => (b.speed ?? 0) - (a.speed ?? 0) || BY.monthly(a, b),
  permbps: (a, b) => (a.perMbps ?? Infinity) - (b.perMbps ?? Infinity),
};

function number(value, name, max) {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!/^\d+(\.\d{1,2})?$/.test(value) || n < 1 || n > max) throw new UserError(`${name} must be a number from 1 to ${max}.`);
  return n;
}

export function filters(params) {
  const sort = params.sort || 'monthly';
  if (!SORTS.includes(sort)) throw new UserError(`Sort must be one of ${SORTS.join(', ')}.`);
  if (!['', 'yes'].includes(params.ott ?? '')) throw new UserError('OTT must be "yes" or empty.');
  const providers = String(params.providers ?? ''), picked = String(params.picked ?? '');
  if (providers.length > 500) throw new UserError('Too many providers.');
  const ids = picked.split('\n').filter(Boolean);
  if (picked.length > 1200 || ids.length > 4) throw new UserError('Tick up to 4 plans.');
  return {
    sort, ott: params.ott === 'yes',
    speed: number(params.speed, 'Minimum speed', 10000),
    months: number(params.months, 'Months paid ahead', 36),
    budget: number(params.budget, 'Monthly budget', 100000),
    providers: providers.split(',').filter(Boolean),
    picked: ids,
  };
}

// 10% slack keeps bonus time (6 months + 15 days, 13 for 12) inside its paid term.
const fits = (it, f) => (!f.speed || it.speed >= f.speed)
  && (!f.months || it.months <= f.months * 1.1)
  && (!f.budget || it.monthly.total <= f.budget)
  && (!f.ott || Boolean(it.ott))
  && (!f.providers.length || f.providers.includes(it.provider));

export function search(rows, place, f) {
  const all = new Map(), startingAt = [];
  for (const row of rows) {
    const cover = coverage(row, place);
    if (!cover) continue;
    // Pages that name no places carry no coverage claim here.
    if (!row.term) { startingAt.push(starting(row, cover)); continue; }
    // Excitel lists 500 Mbps as coming soon.
    if (row.provider === 'Excitel' && row.speed_mbps === 500) continue;
    const it = item(row, cover);
    all.set(it.id, it);
  }
  const every = [...all.values()];
  const plans = every.filter(it => fits(it, f)).sort((a, b) => a.rural - b.rural || BY[f.sort](a, b));
  const unpriced = [
    ...startingAt.filter(x => !f.speed || x.speed >= f.speed).sort((x, y) => x.price - y.price)
      .map(x => ({ name: x.provider, url: x.source_url, from: x.from, reason: `From ${inr(x.price)} a month, but not enough to work out a bill` })),
    ...unlisted(place),
  ].filter(u => !f.providers.length || f.providers.includes(u.name));
  const compare = table(plans, unpriced);
  const top = compare.columns.flatMap(c => c.labels).find(l => l.top);
  const best = plans.find(it => it.id === top?.id);
  if (best) best.best = top.text;
  return {
    plans, table: compare,
    picked: f.picked.map(id => all.get(id)).filter(Boolean),
    providers: [...new Set(every.map(it => it.provider))].sort(),
    total: every.length,
    startingAt: f.providers.length || f.ott || f.months || f.budget ? [] : startingAt.filter(s => !f.speed || s.speed >= f.speed),
  };
}

// Hathway lists this city in its form but has no plan page for it.
const HATHWAY_NO_PAGE = ['navimumbai'];
const CONNECT = ['amritsar', 'chandigarh', 'jalandhar', 'ludhiana', 'patiala', 'mohali'];

export function unlisted(place) {
  const at = places(place);
  const here = list => list.includes(at.city) || list.includes(at.district);
  return [
    !data.plans.some(r => r.provider === 'ACT Fibernet' && coverage(r, place))
      && { name: 'ACT Fibernet', url: 'https://www.actcorp.in/', reason: 'Its site blocks automated reading, and no usable report prices this city' },
    here(HATHWAY_NO_PAGE) && { name: 'Hathway', url: 'https://www.hathway.com/Broadband/ResidentialPlan', reason: 'No plan page for your city; its form asks for a mobile number and OTP' },
    at.state === 'kerala' && { name: 'KFON', url: 'https://kfon.in/', reason: 'Its site did not answer, so no price was checked' },
    here(CONNECT) && { name: 'Connect Broadband', url: 'https://www.connectbroadband.in/ftth-plans/', reason: 'Its plan pages show no prices' },
  ].filter(Boolean);
}
