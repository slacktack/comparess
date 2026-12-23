import { UserError } from '../shared/http.mjs';
import { bill, percent, round } from '../shared/money.mjs';
import { load } from './quality.mjs';

const rates = load('rates');
const catalog = load('catalog');
const kinds = load('kinds');

const inr = n => `Rs ${n.toLocaleString('en-IN')}`;
const shown = (field, v) => !field.showIf || Object.entries(field.showIf).every(([k, list]) => list.includes(v[k]));

// Reads only the fields that apply, so a hidden input can never change a result.
function read(fields, params) {
  const v = {};
  for (const f of fields) {
    if (!shown(f, v)) continue;
    const text = String(params[f.name] ?? '').trim();
    if (f.type === 'checkbox') v[f.name] = text === 'yes';
    else if (f.type === 'select') {
      v[f.name] = text || f.options[0].value;
      if (!f.options.some(o => o.value === v[f.name])) throw new UserError(`${f.label}: choose one of ${f.options.map(o => o.value).join(', ')}.`);
    } else {
      const n = Number(text);
      if (!(f.step ? /^\d+(\.\d+)?$/ : /^\d+$/).test(text) || n < f.min || n > f.max) {
        throw new UserError(`${f.label}: enter ${f.step ? 'a number' : 'a whole number'} from ${f.min} to ${f.max.toLocaleString('en-IN')}.`);
      }
      v[f.name] = n;
    }
  }
  return v;
}

const priced = (name, lines, totalLabel, note) => ({ name, bill: bill(lines), totalLabel, note });
const unpriced = (name, reason) => ({ name, bill: null, reason });
const ageBand = (bands, age) => bands.find(b => {
  if (b.startsWith('<')) return age < Number(b.slice(1));
  if (b.startsWith('>')) return age > Number(b.slice(1));
  if (b.endsWith('+')) return age >= Number(b.slice(0, -1));
  const [lo, hi] = b.split('-').map(Number);
  return age >= lo && age <= hi;
});

const CALC = {
  commercial_vehicle(d, v) {
    const electric = v.power === 'electric' ? 1 : 0;
    const fuel = electric ? 'electric' : 'fuel';
    let base, per = 0, gst = d.gst_pct;
    if (v.vehicle === 'goods') [base, gst] = [d.goods.find(g => g[0] === v.weight)[2 + electric], d.gst_goods_pct];
    else if (v.vehicle === 'goods3w') [base, gst] = [d.goods3w[v.carrier][electric], d.gst_goods_pct];
    else if (v.vehicle === 'tractor') base = d.tractor;
    else if (v.vehicle === 'taxi') [base, per] = d.taxi[fuel].find(t => t[0] === (electric ? v.kw : v.cc)).slice(2);
    else if (v.vehicle === 'bus') [base, per] = d.bus[v.use][fuel];
    else [base, per] = d[v.vehicle][fuel];
    const lines = [{ label: 'Basic third-party premium set by the government', amount: base }];
    if (per) lines.push({ label: `${v.passengers} passengers at ${inr(per)} each`, amount: per * v.passengers });
    lines.push({ label: `GST, ${gst}%`, amount: percent(base + per * (v.passengers ?? 0), gst) });
    return { results: [priced('Third-party premium', lines, 'A year, with GST')] };
  },
  critical_illness(d, v) {
    const band = ageBand(Object.keys(d.per1000[v.plan]), v.age);
    const years = Number(v.years), name = `${v.plan} illnesses, ${years} year${years > 1 ? 's' : ''}`;
    if (!band) return { results: [unpriced(name, 'The chart starts at age 18')] };
    if (v.age > 65 && !v.renewing) return { results: [unpriced(name, 'New policies are sold only up to age 65')] };
    const rate = d.per1000[v.plan][band][years - 1];
    if (rate == null) return { results: [unpriced(name, 'From age 81 only a one-year renewal is sold')] };
    const amount = round(rate * Number(v.cover) / 1000);
    return { results: [priced(name, [{ label: `Rs ${rate} for each Rs 1,000 of cover, ages ${band}`, amount }], `For ${years} year${years > 1 ? 's' : ''}, no GST`)],
      formula: 'Rate per 1,000 from the chart multiplied by the cover amount.' };
  },
  disease_specific_health(d, v) {
    const sex = v.sex === 'female' ? 'female' : 'male';
    const table = d.rates[`${sex}:${v.tobacco}`];
    const band = ageBand(Object.keys(table), v.age);
    const max = v.age <= 50 ? 5000000 : v.age <= 55 ? 1500000 : v.age <= 60 ? 1000000 : v.age <= 65 ? 500000 : 0;
    const cover = Number(v.cover), name = `Cancer cover of ${inr(cover)}`;
    if (!v.renewing && cover > max) return { results: [unpriced(name, max ? `At age ${v.age} a new policy goes up to ${inr(max)}` : 'New policies are sold only up to age 65')] };
    return { results: [priced(name, [{ label: `Chart premium, ages ${band}`, amount: table[band][d.covers.indexOf(cover)] }], 'A year, no GST')] };
  },
  senior_citizen_health(d, v) {
    const i = d.covers.indexOf(Number(v.cover));
    const set = d.rates[`${v.copay}:${v.policy}`];
    const lines = [{ label: v.who === 'couple' ? 'Primary member' : 'Premium', amount: set.primary[i] }];
    if (v.who === 'couple') lines.push({ label: 'Spouse', amount: set.spouse[i] });
    if (v.who === 'woman') lines.push({ label: `Single woman discount, ${d.single_woman_discount_pct}%`, amount: -percent(set.primary[i], d.single_woman_discount_pct) });
    return { results: [priced(`${v.copay}% co-payment`, lines, 'A year, no GST')] };
  },
  personal_cyber(d, v) {
    const [, net, deductible] = d.options.find(o => o[0] === Number(v.cover));
    return { results: [priced(`Cover ${inr(Number(v.cover))}`, [{ label: 'Premium in the prospectus', amount: net }, { label: `GST, ${d.gst_pct}%`, amount: percent(net, d.gst_pct) }], 'A year, with GST',
      `On each claim you bear 5%, at least ${inr(deductible)}.`)], formula: 'Printed premium plus 18% GST.' };
  },
  endowment_money_back(d, v) {
    const amount = d.rates[v.age][d.terms.indexOf(Number(v.term))];
    const name = `Age ${v.age}, ${v.term} years`;
    return { results: [amount == null ? unpriced(name, 'The brochure prints no figure for this age and term') : priced(name, [{ label: `Sample premium for ${inr(d.sum)}`, amount }], 'A year, before rebates')] };
  },
  whole_life(d, v) {
    const amount = d.rates[v.age][d.ppts.indexOf(Number(v.paying))];
    const name = `Age ${v.age}, paying for ${v.paying} years`;
    return { results: [amount == null ? unpriced(name, 'The brochure prints no figure for this age and paying period') : priced(name, [{ label: `Sample premium for ${inr(d.sum)}`, amount }], 'A year, before rebates')] };
  },
  child_education_plan(d, v) {
    return { results: [priced(`Child aged ${v.child_age}, option ${v.option}`, [{ label: `Sample premium for ${inr(d.sum)}`, amount: d.rates[v.child_age][v.option - 1] }], 'A year, before rebates')] };
  },
  annuity_pension(d, v) {
    const p = d[v.plan];
    return { source: p.source, table: { title: `Paid ${inr(1000000)} once at age ${p.age}, you receive each year`, head: ['Option', 'A year'], rows: p.rows.map(([k, n]) => [k, { rupees: n }]) }, results: [] };
  },
  livestock_cattle(d, v) {
    if (v.how === 'nlm') {
      const rate = d.nlm[v.area][v.years - 1], total = percent(v.value, rate);
      const farmer = percent(total, d.farmer_pct);
      return { source: d.nlm_source, formula: `Value x ${rate}% (the highest rate allowed) x ${d.farmer_pct}% farmer share.`,
        results: [priced('Your share, at most', [{ label: `Premium at no more than ${rate}% of ${inr(v.value)}`, amount: total }, { label: `Paid by central and state government, ${100 - d.farmer_pct}%`, amount: -round(total - farmer) }], 'You pay at most',
          'The subsidy covers up to 10 cattle units a household (5 for pigs and rabbits).')] };
    }
    const rate = d.nia[v.animal] + (v.ptd === 'yes' ? d.ptd_pct : 0);
    const amount = Math.max(d.min, percent(v.value, rate));
    return { source: v.animal.startsWith('sheep') ? d.sheep_source : d.nia_source, formula: `Value x ${rate}% a year, at least Rs ${d.min}.`,
      results: [priced(`${rate}% of value`, [{ label: `Yearly premium on ${inr(v.value)}`, amount }], 'A year, before group discounts and any tax', 'The prospectus calls these the minimum rates.')] };
  },
  crop_agriculture(d, v) {
    const rate = d.caps[v.season], si = round(v.si_per_ha * v.hectares);
    return { formula: `Sum insured per hectare x hectares x ${rate}%.`,
      results: [priced('Your share, at most', [{ label: `${rate}% of ${inr(si)} insured`, amount: percent(si, rate) }], 'You pay at most, for the season')] };
  },
};

function price(params) {
  const kind = String(params.kind ?? '');
  if (!Object.hasOwn(CALC, kind)) throw new UserError(`kind must be one of: ${Object.keys(CALC).join(', ')}.`);
  const d = rates[kind];
  const out = CALC[kind](d, read(d.fields, params));
  return { title: d.title, insurer: d.insurer, source: d.source, notes: d.notes, ...out };
}

function list() {
  const all = [...catalog.existing, ...kinds.map(k => ({
    id: k.id, label: k.label, category: k.category,
    audience: [...(/Individual/.test(k.target_audience) ? ['me'] : []), ...(/Business/.test(k.target_audience) ? ['business'] : [])],
    ...catalog.kinds[k.id], ready: k.typical_inputs, fields: rates[k.id]?.fields ?? null,
  }))];
  return { entries: all, claims: catalog.claims };
}

export default { price, catalog: list };
