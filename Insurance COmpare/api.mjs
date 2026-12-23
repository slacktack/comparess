import { UserError } from '../shared/http.mjs';
import { locate } from '../shared/geo.mjs';
import { bill, percent, round } from '../shared/money.mjs';
import { load, quality, website, QUALITY_SOURCE } from './quality.mjs';
import extra from './price.mjs';

const tp = load('motor-tp');
const rules = load('motor-rules');
const health = load('health');
const term = load('term').plans[0];
const travel = load('travel');
const accident = load('pa').plans;
const [PMJJBY, PMSBY] = load('schemes').schemes;
const links = load('insurer-links');
const details = load('details');

const NIA = 'The New India Assurance Co. Ltd.';
// Cover amounts New India offers only when renewing with the same amount.
const RENEWAL_ONLY = [400000, 600000, 700000];
const src = ({ source_url, checked_on, basis }) => ({ source_url, checked_on, basis });
const inr = n => `Rs ${n.toLocaleString('en-IN')}`;

function number(value, name, min, max, { whole = true, optional = false } = {}) {
  const text = String(value ?? '').trim();
  if (!text && optional) return null;
  const n = Number(text);
  if (!(whole ? /^\d+$/ : /^\d+(\.\d+)?$/).test(text) || n < min || n > max) {
    throw new UserError(`${name} must be ${whole ? 'a whole number' : 'a number'} from ${min} to ${max.toLocaleString('en-IN')}.`);
  }
  return n;
}

function choice(value, name, allowed, fallback) {
  const v = String(value ?? '') || fallback;
  if (!allowed.includes(v)) throw new UserError(`${name} must be one of: ${allowed.join(', ')}.`);
  return v;
}

// An option this page cannot price keeps its place with a reason instead of a number.
const priced = (option, lines) => ({ ...option, bill: bill(lines), premium: bill(lines).total });
const unpriced = (option, reason) => ({ ...option, bill: null, premium: null, reason });
const premiums = options => Object.fromEntries(options.filter(o => o.premium != null).map(o => [o.insurer, o.premium]));

export const bandFor = (bands, size) => bands.find(b => size > b.over && (b.upto == null || size <= b.upto));

export function thirdParty(base, hybrid) {
  const net = hybrid ? Math.round(base * (1 - tp.hybrid_discount_pct / 100)) : base;
  const lines = [{ label: 'Third-party premium set by the government', amount: base }];
  if (hybrid) lines.push({ label: `Hybrid discount, ${tp.hybrid_discount_pct}%`, amount: net - base, note: 'Rounded to the nearest rupee, as the rules require' });
  lines.push({ label: `GST, ${tp.gst.rate_pct}%`, amount: percent(net, tp.gst.rate_pct) });
  return bill(lines);
}

export function depreciationPct(months) {
  return rules.idv_depreciation.pct_by_age.find(s => months <= s.age_upto_months)?.depreciation_pct ?? null;
}

export function ncbPct(years) {
  const slabs = rules.no_claim_bonus.slabs.filter(s => s.claim_free_years <= years);
  return slabs.at(-1)?.discount_pct ?? 0;
}

function motor(params) {
  const vehicle = choice(params.type, 'Vehicle', ['car', 'two_wheeler'], 'car');
  const fuel = choice(params.fuel, 'Fuel', ['petrol', 'diesel', 'cng', 'hybrid', 'electric'], 'petrol');
  if (vehicle === 'two_wheeler' && (fuel === 'diesel' || fuel === 'hybrid')) throw new UserError('For a two-wheeler choose petrol, CNG or electric.');
  const electric = fuel === 'electric';
  const unit = electric ? 'kW' : 'cc';
  const size = number(params.size, electric ? 'Motor power in kW' : 'Engine size in cc', electric ? 0.1 : 20, electric ? 1000 : 10000, { whole: false });
  const isNew = choice(params.vehicle, 'New or existing', ['new', 'existing'], 'existing') === 'new';
  const price = number(params.price, 'Showroom price', 10000, 100000000, { optional: true });
  const months = isNew ? 0 : number(params.age_months, 'Vehicle age in months', 0, 600, { optional: true });
  const claimFree = number(params.claim_free, 'Claim-free years', 0, 50, { optional: true }) ?? 0;
  const hasPa = choice(params.has_pa, 'Existing accident cover', ['yes', 'no'], 'no') === 'yes';

  const table = tp[`${electric ? 'electric_' : ''}${vehicle === 'car' ? 'private_car' : 'two_wheeler'}`];
  const longYears = vehicle === 'car' ? 3 : 5;
  const longKey = `new_vehicle_${longYears}_year_single`;
  const terms = isNew ? [[longYears, longKey], [1, 'one_year']] : [[1, 'one_year']];
  const policies = terms.map(([years, key]) => {
    const band = bandFor(table[key], size);
    const slip = thirdParty(band.premium, fuel === 'hybrid');
    return {
      years, bill: slip, perYear: round(slip.total / years), ...src(tp),
      band: band.upto == null ? `above ${band.over} ${unit}` : `above ${band.over} and up to ${band.upto} ${unit}`,
    };
  });

  let idv = null;
  if (price != null) {
    const pct = months == null ? null : depreciationPct(months);
    idv = pct == null
      ? { amount: null, reason: months == null ? 'Enter the vehicle age to work this out.' : 'Beyond 5 years the value is agreed between you and the insurer.' }
      : { amount: round(price - percent(price, pct)), formula: `${inr(price)} less ${pct}% depreciation`, ...src(rules.idv_depreciation), basis: 'estimated' };
  }

  const notes = [
    'A third-party premium increase has been proposed, but we found no notification. These are the 2022 gazette rates, checked 2026-12-23.',
    'Own damage cover is not priced here: each insurer sets it for the exact vehicle. Cover for passengers or a pillion rider is optional and also not priced.',
  ];
  if (isNew) notes.push(`A new ${vehicle === 'car' ? 'car' : 'two-wheeler'} is sold with the ${longYears}-year third-party policy. The one-year figure is for comparison and renewals.`);
  if (fuel === 'cng') notes.push('A CNG kit fitted after purchase can carry an extra third-party charge. We have not verified it, so it is not included.');

  return {
    policies, idv, notes,
    ncb: { pct: ncbPct(claimFree), claimFree, ...src(rules.no_claim_bonus) },
    accidentCover: hasPa
      ? { premium: null, status: 'You said you already have accident cover of at least Rs 15 lakh, so you should not need to buy it again. Confirm with the insurer.' }
      : { premium: null, status: 'Compulsory for the owner-driver, Rs 15 lakh cover. The insurer sets this price.' },
    bimaSugam: links.bima_sugam,
    notPaid: { list: details.motor.not_paid, ...src(details.motor), source_url: vehicle === 'car' ? details.motor.source_url : details.motor.two_wheeler_url },
    quality: quality('motor'),
  };
}

export const zoneForState = state => (/^(maharashtra|gujarat)$/i.test(state.trim()) ? '1' : '2');

async function zoneFrom(params) {
  const chosen = choice(params.zone, 'Zone', ['auto', '1', '2'], 'auto');
  if (chosen !== 'auto') return { zone: chosen, how: 'You chose this zone.', unavailable: [] };
  try {
    const place = await locate(params.q);
    if (!place.state) throw new UserError('We could not tell the state from that. Choose the zone instead.');
    return { zone: zoneForState(place.state), how: `Location found in ${place.state}.`, unavailable: [] };
  } catch (err) {
    if (err instanceof UserError) throw err;
    return { zone: null, how: null, unavailable: [{ name: 'Location lookup', reason: 'Did not answer. Choose the zone instead', url: null }] };
  }
}

export function healthQuote({ ages, cover, zone, renewing }) {
  const plan = health.plans[0];
  const option = { insurer: NIA, plan: plan.plan, cover, ...src(plan) };
  const column = plan.sum_insured.indexOf(cover);
  if (column < 0) return unpriced(option, `The chart has no column for ${inr(cover)}.`);
  if (!zone) return unpriced(option, 'The zone is not known yet.');
  if (!renewing && ages.some(a => a > 65)) return unpriced(option, 'New India sells a new policy only up to age 65. Older members can only renew without a break.');
  if (!renewing && RENEWAL_ONLY.includes(cover)) return unpriced(option, `${inr(cover)} is offered only when renewing with the same amount.`);
  const lines = ages.map((age, i) => ({ label: `Person ${i + 1}, age ${age}`, amount: plan.premium[`zone${zone}`][age >= 100 ? '>=100' : age][column] }));
  lines.push({ label: 'GST', amount: 0, note: 'Nil on individual health policies since 22 September 2025' });
  return priced(option, lines);
}

async function healthRoute(params) {
  const parts = String(params.ages ?? '').split(',').map(s => s.trim()).filter(Boolean);
  if (!parts.length || parts.length > 6) throw new UserError('Enter the ages of 1 to 6 people, separated by commas.');
  const ages = parts.map(a => number(a, 'Each age', 0, 120));
  const sums = health.plans[0].sum_insured;
  const cover = number(params.cover, 'Cover amount', 100000, 100000000);
  if (!sums.includes(cover)) throw new UserError(`Choose a cover amount from: ${sums.map(inr).join(', ')}.`);
  const renewing = params.renewing === 'yes';
  const { zone, how, unavailable } = await zoneFrom(params);
  const option = healthQuote({ ages, cover, zone, renewing });
  const stale = health.plans[1];
  const notes = [
    'This is the chart price per person, before underwriting loadings and discounts. No family discount is applied.',
    'Each person gets the full cover amount. Children under 18 join an adult\'s policy.',
  ];
  if (zone === '2') notes.push('Zone 2 price: treatment in Maharashtra or Gujarat carries a 20% co-payment.');
  const total = (people, sum) => healthQuote({ ages: people, cover: sum, zone, renewing }).premium;
  const change = !zone ? [] : [
    { title: 'These people, at each cover amount', head: ['Cover', 'Yearly premium'],
      rows: sums.filter(s => renewing || !RENEWAL_ONLY.includes(s)).map(s => [{ rupees: s }, { rupees: total(ages, s) }]) },
    { title: `One person at ${inr(cover)}, by age`, head: ['Age', 'Yearly premium'],
      rows: [...new Set([5, 18, 25, 35, 45, 55, 60, 65, ...ages])].sort((x, y) => x - y).map(age => [age, { rupees: total([age], cover) }]) },
  ];
  return {
    zone, how, notes,
    options: [option],
    // Rows the chart cannot sell to these people are left out, not shown as blank prices.
    change: change.map(t => ({ ...t, rows: t.rows.filter(row => row[1].rupees != null) })).filter(t => t.rows.length),
    changeSource: src(health.plans[0]),
    unavailable: [...unavailable, { name: `${stale.insurer}, ${stale.plan}`, reason: 'We only have a 2019-20 chart, which is out of date, so no price is shown', url: website(stale.insurer)?.url ?? null }],
    quality: quality('health', premiums([option])),
  };
}

export function pramericaQuote({ age, sex, years, cover }) {
  const option = { insurer: 'Pramerica Life', plan: term.plan, cover, years, ...src(term), basis: 'estimated' };
  const rateAge = sex === 'female' ? age - 3 : age;
  if (age < 18 || age > 65) return unpriced(option, 'Entry age is 18 to 65.');
  if (years < 5 || years > 40) return unpriced(option, 'The policy term is 5 to 40 years.');
  if (age + years > term.max_maturity_age) return unpriced(option, `Cover must end by age ${term.max_maturity_age}, so the longest term at ${age} is ${term.max_maturity_age - age} years.`);
  const band = term.bands.find(b => cover >= b.sum_assured_band[0] && cover <= b.sum_assured_band[1]);
  if (!band) return unpriced(option, 'The chart covers Rs 5,00,000 to Rs 25,00,000.');
  if (cover % 50000) return unpriced(option, 'Cover is sold in multiples of Rs 50,000.');
  if (rateAge < 18) return unpriced(option, 'Women are rated 3 years younger, and the chart starts at 18, so it does not show a rate for ages 18 to 20.');
  const rate = band.rate_per_1000_by_age_then_term_from_5_years[rateAge][years - 5];
  return {
    ...priced(option, [
      { label: 'Yearly premium', amount: rate * cover / 1000, note: `${rate} per 1,000 of cover x ${inr(cover)} / 1,000` },
      { label: 'GST', amount: 0, note: 'Nil on individual life policies' },
    ]),
  };
}

function scheme(s, age, extra) {
  const option = { insurer: s.name, plan: `Government scheme, ${s.kind}`, ...src(s), ...extra };
  const [min, max] = s.entry_age;
  if (age < min || age > max) return unpriced(option, `You can join from age ${min} to ${max}.`);
  return priced(option, [{ label: 'Yearly premium, auto-debited from a bank or post office account', amount: s.annual_premium }]);
}

function termRoute(params) {
  const age = number(params.age, 'Age', 0, 120);
  const sex = choice(params.sex, 'Sex', ['male', 'female']);
  const years = number(params.term, 'Term in years', 1, 80);
  const cover = number(params.cover, 'Cover amount', 1, 1000000000);
  const pmjjby = scheme(PMJJBY, age, { cover: PMJJBY.cover, years: 1 });
  const options = [pramericaQuote({ age, sex, years, cover }), pmjjby];
  const lengths = [...new Set([5, 10, 15, 20, 25, 30, 35, 40, years])].sort((x, y) => x - y);
  const rows = lengths.map(n => [`${n} years`, pramericaQuote({ age, sex, years: n, cover }).premium, n])
    .filter(([, premium]) => premium != null).map(([label, premium, n]) => [label, { rupees: premium }, { rupees: round(premium * n) }]);
  return {
    options,
    change: rows.length ? [{ title: `Pramerica at ${inr(cover)}, by policy length`, head: ['Policy length', 'Yearly premium', 'All premiums added up'], rows }] : [],
    changeSource: { ...src(term), basis: 'estimated' },
    notes: [
      'Premiums are before any medical or lifestyle loading.',
      `PMJJBY is a fixed ${inr(PMJJBY.cover)} cover, renewed yearly up to age ${PMJJBY.cover_till_age}, whatever cover and term you entered. Joining part way through the year costs less the first time.`,
    ],
    unavailable: [],
    quality: quality('term', premiums(options)),
  };
}

export function travelQuote({ age, days, cover, region }) {
  const plan = travel.plans[0];
  const option = { insurer: NIA, plan: plan.plan, cover, ...src(plan) };
  if (age < 1 || age > 90) return unpriced(option, 'Covers ages 6 months to 90 years.');
  const bands = plan.by_trip_days[region === 'usa' ? 'incl_usa_canada' : 'excl_usa_canada'];
  const band = Object.keys(bands).find(k => { const [a, b] = k.split('-').map(Number); return days >= a && days <= b; });
  if (!band) return unpriced(option, 'The chart covers trips of 1 to 180 days.');
  const ageBand = age <= 50 ? '6m-50' : age <= 60 ? '51-60' : '61+';
  const column = plan.columns.findIndex(([sum, a]) => sum === cover && a === ageBand);
  if (column < 0) return unpriced(option, 'The chart has no such cover amount.');
  const limit = age > 80 ? 50000 : age > 70 ? 250000 : 500000;
  if (cover > limit) return unpriced(option, `At age ${age} the most cover offered is USD ${limit.toLocaleString('en-US')}.`);
  const base = bands[band][column];
  const loading = age > 75 ? plan.loading_pct['76+'] : age > 70 ? plan.loading_pct['71-75'] : 0;
  const lines = [{ label: `Chart premium, ${band} days, age group ${ageBand}`, amount: base }];
  if (loading) lines.push({ label: `Loading for age, ${loading}%`, amount: percent(base, loading) });
  lines.push({ label: 'GST', amount: 0, note: 'Nil is our reading of the 2025 exemption. Not confirmed for standalone travel cover.' });
  return priced(option, lines);
}

function travelRoute(params) {
  const age = number(params.age, 'Age', 1, 120);
  const days = number(params.days, 'Trip length in days', 1, 366);
  const cover = number(params.cover, 'Cover in USD', 25000, 500000);
  const region = choice(params.region, 'Destination', ['usa', 'other']);
  const option = travelQuote({ age, days, cover, region });
  const notes = ['Price per person for one trip, before discounts such as 10% for buying online direct.'];
  if (age > 60 && cover > 250000) notes.push('From 61 to 70, USD 500,000 is offered only with no existing illness.');
  return { options: [option], notes, unavailable: [], quality: quality('travel', premiums([option])) };
}

const RISK = {
  'Universal Sompo': [['normal', 'Normal'], ['heavy', 'Heavy'], ['very_heavy', 'Very heavy']],
  'Bajaj General': [['risk_class_1', 'Risk class I'], ['risk_class_2', 'Risk class II'], ['risk_class_3', 'Risk class III']],
};
const RATED_AS = { 'Universal Sompo': 'Universal Sompo General Insurance Co. Ltd.', 'Bajaj General': 'Bajaj Allianz General Insurance Co. Ltd.' };

export function accidentQuote(plan, { age, cover, risk }) {
  const [key, className] = RISK[plan.insurer][risk - 1];
  const option = { insurer: RATED_AS[plan.insurer], plan: plan.plan, cover, ...src(plan), basis: 'estimated' };
  const maxAge = plan.insurer === 'Universal Sompo' ? 100 : 70;
  if (age < 18 || age > maxAge) return unpriced(option, `This page prices ages 18 to ${maxAge} for this insurer.`);
  if (cover < 250000 || cover > 10000000) return unpriced(option, 'This page prices cover from Rs 2,50,000 to Rs 1,00,00,000.');
  if (plan.insurer === 'Bajaj General' && cover % 50000) return unpriced(option, 'This insurer sells cover in multiples of Rs 50,000.');
  const rate = plan.base_rate_per_mille[key];
  return priced(option, [
    { label: `Base accident cover, ${className.toLowerCase()}`, amount: rate * cover / 1000, note: `${rate} per 1,000 of cover x ${inr(cover)} / 1,000` },
    { label: 'GST', amount: 0, note: 'Nil is our reading of the 2025 exemption. Not confirmed for standalone accident cover.' },
  ]);
}

function accidentRoute(params) {
  const age = number(params.age, 'Age', 0, 120);
  const cover = number(params.cover, 'Cover amount', 1, 1000000000);
  const risk = number(params.risk, 'Occupation risk', 1, 3);
  const options = [...accident.map(p => accidentQuote(p, { age, cover, risk })), scheme(PMSBY, age, { cover: PMSBY.cover.death_or_total_disability })];
  return {
    options,
    notes: [
      'Saral Suraksha Bima base cover only: death and permanent disability. Optional add-ons are not included.',
      'Each insurer words its occupation classes differently. Check which class your job falls in.',
      `PMSBY is a fixed ${inr(PMSBY.cover.death_or_total_disability)} cover, whatever amount you entered.`,
    ],
    unavailable: [],
    quality: quality('accident', premiums(options)),
  };
}

const withSource = (category, fn) => async params => ({ ...(await fn(params)), qualitySource: QUALITY_SOURCE, details: details[category] });

export default {
  ...extra,
  motor: withSource('motor', motor),
  health: withSource('health', healthRoute),
  term: withSource('term', termRoute),
  travel: withSource('travel', travelRoute),
  accident: withSource('accident', accidentRoute),
};
