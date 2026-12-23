import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import api, { thirdParty, depreciationPct, ncbPct, zoneForState, healthQuote, pramericaQuote, travelQuote, accidentQuote } from './api.mjs';
import { load, quality } from './quality.mjs';
import { sortRows } from './public/sort.js';
import { matches } from './public/compare.js';
import { found } from './public/pick.js';

// Expected premiums are read from text extracted from the source PDFs, never from data/*.json.
const chart = name => readFileSync(new URL(`./samples/${name}.txt`, import.meta.url), 'utf8').split('\n');

const nia = {};
let zone;
for (const line of chart('nia-mediclaim-chart')) {
  zone = line.match(/^Zone (\d):/)?.[1] ?? zone;
  const m = line.match(/^(\d+|>=100) ((?:\d+ ){10}\d+)$/);
  if (m && zone) nia[`${zone}:${m[1]}`] ??= m[2].split(' ').map(Number);
}
const SUMS = [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15].map(l => l * 100000);

test('health premiums match the New India chart', () => {
  const picks = [['1', 0, 100000], ['1', 17, 300000], ['1', 34, 500000], ['1', 50, 1000000], ['1', 65, 1500000], ['1', 100, 800000],
    ['2', 0, 1500000], ['2', 18, 500000], ['2', 35, 700000], ['2', 45, 200000], ['2', 63, 1200000], ['2', 82, 400000]];
  for (const [z, age, cover] of picks) {
    const q = healthQuote({ ages: [age], cover, zone: z, renewing: true });
    assert.equal(q.premium, nia[`${z}:${age >= 100 ? '>=100' : age}`][SUMS.indexOf(cover)], `zone ${z} age ${age} cover ${cover}`);
  }
  // Read off the rendered PDF page by eye.
  assert.equal(healthQuote({ ages: [34], cover: 500000, zone: '1' }).premium, 9117);
  assert.equal(healthQuote({ ages: [0], cover: 1500000, zone: '2' }).premium, 10025);
});

test('health sums members with no family discount, and respects limits', () => {
  const q = healthQuote({ ages: [34, 32, 5], cover: 500000, zone: '2' });
  assert.equal(q.premium, [34, 32, 5].reduce((s, a) => s + nia[`2:${a}`][4], 0));
  assert.equal(q.bill.lines.length, 4);
  assert.equal(healthQuote({ ages: [66], cover: 500000, zone: '1' }).premium, null);
  assert.ok(healthQuote({ ages: [66], cover: 500000, zone: '1', renewing: true }).premium);
});

test('zone lookup', () => {
  assert.equal(zoneForState('Maharashtra'), '1');
  assert.equal(zoneForState('Gujarat'), '1');
  assert.equal(zoneForState('Karnataka'), '2');
  assert.equal(zoneForState('Delhi'), '2');
});

test('health route never prices the stale chart and leaves other insurers null', async () => {
  const r = await api.health({ ages: '30', cover: '500000', zone: '1' });
  assert.match(r.unavailable.map(u => u.name).join(), /Arogya Sanjeevani/);
  assert.equal(r.quality.filter(x => x.premium != null).length, 1);
  assert.ok(r.quality.length > 20);
});

test('term premiums match the Pramerica chart', () => {
  const bands = [];
  let page = 0;
  for (const line of chart('pramerica-rates')) {
    page = Number(line.match(/^=== PAGE (\d+)/)?.[1] ?? page);
    const m = line.match(/^(\d\d) ((?:\d+\.\d{4} ?)+)$/);
    if (m && page >= 2 && page <= 5) (bands[page - 2] ??= {})[m[1]] = m[2].trim().split(' ').map(Number);
  }
  const picks = [[18, 5, 500000], [18, 40, 950000], [25, 20, 1000000], [30, 30, 1200000], [35, 10, 1500000],
    [40, 25, 1900000], [45, 15, 2000000], [55, 15, 2500000], [60, 10, 500000], [65, 5, 1000000], [22, 33, 1750000]];
  for (const [age, years, cover] of picks) {
    const rate = bands[cover < 1e6 ? 0 : cover < 1.5e6 ? 1 : cover < 2e6 ? 2 : 3][age][years - 5];
    const q = pramericaQuote({ age, sex: 'male', years, cover });
    assert.equal(q.premium, Math.round(Number((rate * cover / 10).toFixed(4))) / 100, `age ${age} term ${years} cover ${cover}`);
  }
  assert.equal(pramericaQuote({ age: 33, sex: 'female', years: 20, cover: 1000000 }).premium,
    pramericaQuote({ age: 30, sex: 'male', years: 20, cover: 1000000 }).premium);
});

test('term, maturity, age and cover limits', () => {
  const q = o => pramericaQuote({ age: 30, sex: 'male', years: 20, cover: 1000000, ...o });
  for (const bad of [{ age: 17 }, { age: 66 }, { years: 4 }, { years: 41 }, { age: 45, years: 26 }, { cover: 499999 }, { cover: 2500001 }, { sex: 'female', age: 20 }]) {
    assert.equal(q(bad).premium, null, JSON.stringify(bad));
    assert.ok(q(bad).reason);
  }
  for (const good of [{ years: 5 }, { years: 40 }, { age: 45, years: 25 }, { cover: 500000 }, { cover: 2500000 }, { sex: 'female', age: 21 }]) assert.ok(q(good).premium, JSON.stringify(good));
});

test('PMJJBY and PMSBY follow their entry ages', async () => {
  const find = (r, name) => r.options.find(o => o.insurer === name);
  const t = age => api.term({ age, sex: 'male', term: '10', cover: '1000000' });
  assert.equal(find(await t('50'), 'PMJJBY').premium, 436);
  assert.equal(find(await t('51'), 'PMJJBY').premium, null);
  const a = age => api.accident({ age, cover: '1000000', risk: '1' });
  assert.equal(find(await a('70'), 'PMSBY').premium, 20);
  assert.equal(find(await a('71'), 'PMSBY').premium, null);
});

test('travel premiums match the New India chart', () => {
  const tables = [];
  for (const line of chart('nia-travel-chart')) {
    if (line.includes('Extension Premium Chart')) break;
    if (/^(Including|Excluding) USA/.test(line)) tables.push({});
    const m = line.match(/^(\d+-\d+) ((?:\d+ ){14}\d+)$/);
    if (m) tables.at(-1)[m[1]] = m[2].split(' ').map(Number);
  }
  const col = (cover, age) => [500000, 250000, 100000, 50000, 25000].indexOf(cover) * 3 + (age <= 50 ? 0 : age <= 60 ? 1 : 2);
  const picks = [['usa', '1-7', 7, 30, 500000], ['usa', '8-14', 8, 55, 250000], ['usa', '36-47', 47, 65, 100000], ['usa', '91-120', 100, 40, 50000],
    ['usa', '148-180', 180, 60, 25000], ['other', '1-7', 1, 25, 25000], ['other', '15-21', 15, 51, 500000], ['other', '22-28', 28, 61, 100000],
    ['other', '48-60', 60, 50, 50000], ['other', '76-90', 90, 70, 250000], ['other', '121-147', 121, 45, 100000]];
  for (const [region, band, days, age, cover] of picks) {
    assert.equal(travelQuote({ age, days, cover, region }).premium, tables[region === 'usa' ? 0 : 1][band][col(cover, age)], `${region} ${days} ${age} ${cover}`);
  }
  assert.equal(travelQuote({ age: 72, days: 10, cover: 50000, region: 'other' }).premium, tables[1]['8-14'][col(50000, 72)] * 1.5);
  assert.equal(travelQuote({ age: 76, days: 10, cover: 50000, region: 'other' }).premium, tables[1]['8-14'][col(50000, 76)] * 2);
  assert.equal(travelQuote({ age: 72, days: 10, cover: 500000, region: 'other' }).premium, null);
  assert.equal(travelQuote({ age: 30, days: 181, cover: 50000, region: 'other' }).premium, null);
});

test('accident rates match the two rate sheets', () => {
  const us = chart('universal-sompo-accident-chart').join('\n');
  const bj = chart('bajaj-accident-chart').join('\n');
  const usRates = ['Normal', 'Heavy', 'Very Heavy'].map(c => Number(us.match(new RegExp(`^${c} (\\d\\.\\d+)`, 'm'))[1]));
  const bjRates = bj.match(/(\d\.\d\d) (\d\.\d\d) (\d\.\d\d)/).slice(1).map(Number);
  const [sompo, bajaj] = load('pa').plans;
  for (const risk of [1, 2, 3]) {
    assert.equal(accidentQuote(sompo, { age: 30, cover: 1000000, risk }).premium, Math.round(usRates[risk - 1] * 100000) / 100);
    assert.equal(accidentQuote(bajaj, { age: 30, cover: 1000000, risk }).premium, Math.round(bjRates[risk - 1] * 100000) / 100);
  }
});

test('every engine and motor size band edge', async () => {
  const base = async (type, fuel, size) => (await api.motor({ type, fuel, size: String(size) })).policies[0].bill.lines[0].amount;
  const cases = {
    'car petrol': [[1000, 2094], [1001, 3416], [1500, 3416], [1501, 7897]],
    'car electric': [[30, 1780], [30.1, 2904], [65, 2904], [65.1, 6712]],
    'two_wheeler petrol': [[75, 538], [76, 714], [150, 714], [151, 1366], [350, 1366], [351, 2804]],
    'two_wheeler electric': [[3, 457], [3.1, 607], [7, 607], [7.1, 1161], [16, 1161], [16.1, 2383]],
  };
  for (const [kind, list] of Object.entries(cases)) for (const [size, premium] of list) assert.equal(await base(...kind.split(' '), size), premium, `${kind} ${size}`);
});

test('hybrid discount rounds to the rupee before GST', () => {
  // 2094 x 0.925 = 1936.95, rounded 1937, GST 348.66
  assert.equal(thirdParty(2094, true).total, 2285.66);
  assert.deepEqual(thirdParty(2094, true).lines.map(l => l.amount), [2094, -157, 348.66]);
  assert.equal(thirdParty(3416, false).total, 4030.88);
});

test('new vehicles get the long policy with a yearly equivalent', async () => {
  const car = await api.motor({ type: 'car', size: '1197', vehicle: 'new' });
  assert.equal(car.policies[0].bill.total, 12555.2);
  assert.equal(car.policies[0].perYear, 4185.07);
  const bike = await api.motor({ type: 'two_wheeler', size: '125', vehicle: 'new', has_pa: 'yes' });
  assert.equal(bike.policies[0].years, 5);
  assert.equal(bike.policies[0].bill.total, 4544.18);
  assert.equal(bike.accidentCover.premium, null);
});

test('IDV by age and no-claim discount', async () => {
  assert.deepEqual([0, 6, 7, 12, 13, 24, 25, 36, 37, 48, 49, 60, 61].map(depreciationPct), [5, 5, 15, 15, 20, 20, 30, 30, 40, 40, 50, 50, null]);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9].map(ncbPct), [0, 20, 25, 35, 45, 50, 50]);
  const r = await api.motor({ size: '1200', price: '800000', age_months: '30' });
  assert.equal(r.idv.amount, 560000);
  assert.equal((await api.motor({ size: '1200', price: '800000', age_months: '61' })).idv.amount, null);
});

test('bad input is refused with a message', async () => {
  const bad = [
    () => api.motor({ size: '' }), () => api.motor({ size: '-1' }), () => api.motor({ size: '1e3' }), () => api.motor({ size: '1000', fuel: 'coal' }),
    () => api.health({ ages: '', cover: '500000', zone: '1' }), () => api.health({ ages: '1,2,3,4,5,6,7', cover: '500000', zone: '1' }),
    () => api.health({ ages: '30', cover: '550000', zone: '1' }), () => api.health({ ages: '30.5', cover: '500000', zone: '1' }),
    () => api.term({ age: '30', sex: 'x', term: '10', cover: '1000000' }), () => api.travel({ age: '30', days: '0', cover: '50000', region: 'usa' }),
    () => api.accident({ age: '30', cover: '1000000', risk: '4' }),
  ];
  for (const call of bad) await assert.rejects(call, { name: 'Error', message: /must be|Enter|Choose/ });
});

test('quality table and sorting', () => {
  const lic = quality('term').find(r => r.name === 'LIC');
  assert.equal(lic.grievances, Math.round(74104 / 869086 * 1e5) / 10);
  assert.ok(quality('health').some(r => r.solvency < 0 && r.notes.length));
  assert.ok(!quality('motor').some(r => /Star Health|Niva/.test(r.name)));
  const rows = [{ name: 'a', premium: null }, { name: 'b', premium: 2 }, { name: 'c', premium: 1 }];
  assert.deepEqual(sortRows(rows, 'premium').map(r => r.name), ['c', 'b', 'a']);
  assert.deepEqual(sortRows([{ name: 'a', solvency: null }, { name: 'b', solvency: -1 }, { name: 'c', solvency: 2 }], 'solvency').map(r => r.name), ['c', 'b', 'a']);
});

const page = readFileSync(new URL('./public/index.html', import.meta.url), 'utf8');
// Values of every <select> inside one tab's form, read from the page itself.
function dropdowns(category) {
  const form = page.split(`data-category="${category}">`)[1].split('</form>')[0];
  return Object.fromEntries([...form.matchAll(/<select name="(\w+)">(.*?)<\/select>/g)]
    .map(([, name, options]) => [name, [...options.matchAll(/value="([^"]*)"/g)].map(m => m[1])]));
}
const product = lists => Object.entries(lists).reduce((all, [k, values]) => all.flatMap(p => values.map(v => ({ ...p, [k]: v }))), [{}]);
// A sensible result is either a positive price or a sentence saying why there is none.
const sensible = (options, context) => {
  for (const o of options) assert.ok(o.premium > 0 || o.reason?.length > 10, `${o.insurer} ${JSON.stringify(context)}`);
};

test('every motor dropdown combination', async () => {
  const lists = dropdowns('motor');
  assert.deepEqual(Object.keys(lists), ['type', 'fuel', 'vehicle', 'age_months', 'claim_free', 'has_pa']);
  for (const p of product(lists)) {
    const params = { ...p, size: p.fuel === 'electric' ? '5' : '150', price: '100000' };
    if (p.type === 'two_wheeler' && ['diesel', 'hybrid'].includes(p.fuel)) {
      await assert.rejects(api.motor(params), /two-wheeler/);
      continue;
    }
    const r = await api.motor(params);
    assert.ok(r.policies.every(x => x.bill.total > 0), JSON.stringify(p));
    assert.ok(r.idv.amount > 0 || r.idv.reason, JSON.stringify(p));
  }
});

test('every health cover and zone at edge ages', async () => {
  const { cover, zone } = dropdowns('health');
  for (const p of product({ cover, zone: zone.filter(z => z !== 'auto'), age: ['0', '17', '18', '65', '66', '99', '100', '120'], renewing: ['', 'yes'] })) {
    const r = await api.health({ ages: p.age, cover: p.cover, zone: p.zone, renewing: p.renewing });
    sensible(r.options, p);
    const renewalOnly = ['400000', '600000', '700000'].includes(p.cover);
    assert.equal(r.options[0].premium != null, p.renewing === 'yes' || (!renewalOnly && Number(p.age) <= 65), JSON.stringify(p));
    assert.ok(r.change.every(c => c.rows.length && c.rows.every(row => row[1].rupees > 0)), JSON.stringify(p));
    if (p.renewing === 'yes') assert.equal(r.change[0].rows.length, 11);
  }
  await assert.rejects(api.health({ ages: '30', cover: '500000', zone: '3' }), /Zone/);
});

test('every term, travel and accident dropdown at edge ages', async () => {
  for (const sex of dropdowns('term').sex) for (const age of ['0', '17', '18', '20', '21', '50', '51', '65', '66', '120']) {
    const r = await api.term({ age, sex, term: '5', cover: '1000000' });
    sensible(r.options, { sex, age });
    assert.ok(r.change.every(t => t.rows.length), 'no empty tables');
  }
  for (const p of product({ ...dropdowns('travel'), age: ['1', '50', '51', '60', '61', '70', '71', '75', '76', '80', '81', '90', '91'] })) {
    sensible((await api.travel({ ...p, days: '10' })).options, p);
  }
  for (const p of product({ ...dropdowns('accident'), age: ['0', '17', '18', '70', '71', '100', '101'] })) {
    sensible((await api.accident({ ...p, cover: '1000000' })).options, p);
  }
});

test('premium change tables come from the chart', async () => {
  const h = await api.health({ ages: '34', cover: '500000', zone: '1' });
  assert.deepEqual(h.change[0].rows.find(r => r[0].rupees === 1000000)[1], { rupees: nia['1:34'][8] });
  assert.deepEqual(h.change[1].rows.find(r => r[0] === 45)[1], { rupees: nia['1:45'][4] });
  const t = await api.term({ age: '50', sex: 'male', term: '10', cover: '1000000' });
  assert.deepEqual(t.change[0].rows.map(r => r[0]), ['5 years', '10 years', '15 years', '20 years']);
});

test('insurer picker: names people use, product sellers only, details for priced plans', async () => {
  const star = quality('health').filter(r => matches(r, 'star'));
  assert.deepEqual(star.map(r => r.common), ['Star Health']);
  assert.ok(quality('motor').some(r => matches(r, 'HDFC Ergo')));
  assert.ok(!quality('health').some(r => /Bharti|HDFC ERGO Health|Reliance Health/.test(r.name)));
  assert.ok(quality('term').some(r => matches(r, 'lic')));
  for (const [route, params] of [['health', { ages: '30', cover: '500000', zone: '1' }], ['term', { age: '30', sex: 'male', term: '10', cover: '1000000' }],
    ['travel', { age: '30', days: '7', cover: '50000', region: 'usa' }], ['accident', { age: '30', cover: '1000000', risk: '1' }]]) {
    const r = await api[route](params);
    for (const o of r.options) {
      const d = r.details.plans[o.insurer];
      assert.ok(d?.source_url.startsWith('https://') && d.checked_on, `${route} ${o.insurer}`);
      assert.ok(Object.keys(d.values).every(k => r.details.labels.includes(k)), `${route} ${o.insurer} labels`);
    }
  }
});

const text = name => readFileSync(new URL(`./samples/${name}.txt`, import.meta.url), 'utf8');
const total = async (kind, params) => (await api.price({ kind, ...params })).results[0].bill?.total ?? null;
const { entries } = await api.catalog({});

test('every kind in kinds.json is listed once, with what its level promises', () => {
  const ids = entries.map(e => e.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const k of load('kinds')) {
    const e = entries.find(x => x.id === k.id);
    assert.ok(e, k.id);
    assert.ok(e.audience.length && e.sets_price && e.ready.length && e.check.length && e.links.length, k.id);
    assert.equal(e.level === 'price', !!e.fields, k.id);
    assert.equal(e.level === 'facts', e.facts.length > 0 && !e.fields, k.id);
    for (const f of e.facts) assert.match(f.source.source_url, /^https:/);
  }
  for (const e of entries) assert.ok(found(e, e.label), e.id);
});

test('search finds everyday words', () => {
  const hit = q => entries.filter(e => found(e, q)).map(e => e.id);
  for (const [q, id] of [['phone', 'gadget_mobile'], ['shop fire', 'commercial_fire_property'], ['dog', 'pet_insurance'], ['truck', 'commercial_vehicle'],
    ['cow', 'livestock_cattle'], ['wedding', 'event_cancellation'], ['pension', 'annuity_pension'], ['bike', 'motor'], ['upi', 'personal_cyber'], ['  GOLD ', 'jewellery_valuables']]) {
    assert.ok(hit(q).includes(id), `${q} -> ${id}`);
  }
  assert.deepEqual(hit('zzz'), []);
});

test('every dropdown of every calculator gives a price or a reason', async () => {
  for (const e of entries.filter(x => x.fields)) {
    let combos = [{}];
    for (const f of e.fields) {
      const values = f.type === 'select' ? f.options.map(o => o.value) : f.type === 'checkbox' ? ['', 'yes'] : [...new Set([f.min, 30, 50, 70, f.max].filter(n => n >= f.min && n <= f.max))];
      combos = combos.flatMap(c => (f.showIf && !Object.entries(f.showIf).every(([k, l]) => l.includes(c[k])) ? [c] : values.map(v => ({ ...c, [f.name]: String(v) }))));
    }
    for (const c of combos) {
      const r = await api.price({ kind: e.id, ...c });
      assert.ok(r.table || r.results.every(o => o.bill?.total >= 0 || o.reason), `${e.id} ${JSON.stringify(c)}`);
      assert.match((r.source ?? r.table.source).source_url, /^https:/);
    }
  }
});

test('commercial third-party matches the gazette', async () => {
  const gazette = text('motor-tp-gazette-extract') + text('motor-tp-commercial-extract');
  for (const figure of ['16,049', '43,950', '4,492', '6,040', '1,162', '14,343', '877', '7,267', '1,648', '10,363']) assert.ok(gazette.includes(figure), figure);
  assert.equal(await total('commercial_vehicle', { vehicle: 'goods', weight: 'upto7500' }), 16851.45);
  assert.equal(await total('commercial_vehicle', { vehicle: 'goods', power: 'electric', weight: 'over40000' }), 39486.3);
  assert.equal(await total('commercial_vehicle', { vehicle: 'bus', use: 'other', passengers: '40' }), 58319.14);
  assert.equal(await total('commercial_vehicle', { vehicle: 'auto', power: 'electric', passengers: '3' }), 4737.7);
  assert.equal(await total('commercial_vehicle', { vehicle: 'tractor' }), 8575.06);
});

// Figures below were read by eye from the rendered Criti Protect chart and the text charts in samples/.
test('health-type charts', async () => {
  assert.equal(await total('critical_illness', { age: '30', plan: '9', cover: '500000' }), 685);
  assert.equal(await total('critical_illness', { age: '45', plan: '9', cover: '1000000', years: '3' }), 15240);
  assert.equal(await total('critical_illness', { age: '18', plan: '41', cover: '5000000' }), 6150);
  assert.equal(await total('critical_illness', { age: '85', plan: '25', cover: '500000' }), null);
  assert.equal(await total('critical_illness', { age: '85', plan: '25', cover: '500000', renewing: 'yes' }), 219065);
  assert.match(text('nia-cancer-chart'), /<10 639 703 882 1,189 1,815/);
  assert.equal(await total('disease_specific_health', { age: '5', cover: '500000' }), 639);
  assert.equal(await total('disease_specific_health', { age: '48', sex: 'female', tobacco: 'yes', cover: '1000000' }), 5714);
  assert.equal(await total('disease_specific_health', { age: '48', sex: 'third', cover: '500000' }), 1799);
  assert.equal(await total('disease_specific_health', { age: '58', cover: '5000000' }), null);
  assert.match(text('nia-sixty-plus-chart'), /15640 20534 26390/);
  assert.equal(await total('senior_citizen_health', { cover: '300000', who: 'couple' }), 39278);
  assert.equal(await total('senior_citizen_health', { cover: '200000', who: 'woman' }), 14858);
  assert.equal(await total('senior_citizen_health', { cover: '500000', copay: '20', policy: 'renew' }), 23178);
  assert.match(text('nia-mycyber-prospectus'), /For option III - ` 750 \+ GST/);
  assert.equal(await total('personal_cyber', { cover: '50000' }), 885);
});

test('life sample tables match the LIC brochures', async () => {
  const lic = text('lic-brochure-extracts');
  for (const row of ['30 16,885 9,810 6,968', '40 16542 11476 9036 7664', '8 15,464 15,925 16,386 16,846', '86,100']) assert.ok(lic.includes(row), row);
  assert.equal(await total('endowment_money_back', { age: '30', term: '35' }), 6968);
  assert.equal(await total('endowment_money_back', { age: '50', term: '35' }), null);
  assert.equal(await total('whole_life', { age: '40', paying: '25' }), 9036);
  assert.equal(await total('child_education_plan', { child_age: '8', option: '3' }), 16386);
  const { table } = await api.price({ kind: 'annuity_pension', plan: 'akshay' });
  assert.equal(table.rows[5][1].rupees, 64000);
});

test('farm schemes', async () => {
  assert.match(text('scheme-rate-extracts'), /1\.5% of SI or Actuarial rate/);
  assert.equal(await total('crop_agriculture', { season: 'rabi', si_per_ha: '40000', hectares: '1.5' }), 900);
  assert.equal(await total('livestock_cattle', { value: '60000' }), 405);
  assert.equal(await total('livestock_cattle', { how: 'nia', animal: 'exotic', ptd: 'yes', value: '60000' }), 4200);
  assert.equal(await total('livestock_cattle', { how: 'nia', animal: 'sheep', value: '1000' }), 100);
});

test('price refuses bad input', async () => {
  for (const bad of [{ kind: 'x' }, { kind: 'constructor' }, { kind: 'critical_illness', age: 'abc' }, { kind: 'critical_illness', age: '30', plan: '7' }, { kind: 'crop_agriculture' }]) {
    await assert.rejects(async () => api.price(bad), /kind|number|choose/i);
  }
});

test('cover must be a multiple of Rs 50,000 where the source says so', () => {
  assert.equal(pramericaQuote({ age: 30, sex: 'male', years: 20, cover: 1010000 }).premium, null);
  const bajaj = load('pa').plans.find(p => p.insurer === 'Bajaj General');
  assert.equal(accidentQuote(bajaj, { age: 30, cover: 1010000, risk: 1 }).premium, null);
});
