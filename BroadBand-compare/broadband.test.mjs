import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { data, price, coverage, search, filters, unlisted, handles, features, prosCons, ROWS, fullSpeedHours, ott } from './solver.mjs';
import api, { parseExcitel, parseTimbl, parseHathway } from './api.mjs';
import { bsnlCircleOf, parseBsnl } from './bsnl.mjs';
import { clean, fromQuery, toQuery, speedFor } from './public/state.js';

const sample = name => readFileSync(new URL(`./samples/${name}`, import.meta.url), 'utf8');
const row = (provider, test = () => true) => {
  const found = data.plans.find(r => r.provider === provider && test(r));
  assert.ok(found, `no ${provider} row`);
  return found;
};
const BLR = { pincode: '560001', city: 'Bengaluru', district: 'Bangalore', state: 'Karnataka', label: 'Bengaluru' };
const DEL = { pincode: '110001', city: 'New Delhi', district: 'Central Delhi', state: 'Delhi', label: 'Connaught Place' };
const KOL = { pincode: '700001', city: 'Kolkata', district: 'Kolkata', state: 'West Bengal', label: 'Kolkata' };
const COK = { pincode: '682001', city: 'Kochi', district: 'Ernakulam', state: 'Kerala', label: 'Kochi' };
const find = (place, params = {}, rows = data.plans) => search(rows, place, filters(params));
const providers = place => find(place).providers;

// [provider, match, cash today, regular bill, cost a month]
const HAND = [
  // 1100 bill 1298; 500 installation + 1500 deposit; month (1298+500)/1
  ['Tata Play Fiber', r => r.price_inr === 1100 && r.term.months === 1 && r.speed_mbps === 100, 3298, 1298, 1798],
  // 499x12=5988 +18% 1077.84
  ['Excitel', r => r.plan === 'Starter 12M', 7065.84, 7065.84, 588.82],
  // 499x1.18=588.82, plus the 1500 advance today only
  ['Airtel', r => r.price_inr === 499, 2088.82, 588.82, 588.82],
  // 2994x1.18=3532.92
  ['Timbl', r => r.plan === 'Fibre 200S' && r.term.months === 6, 3532.92, 3532.92, 588.82],
  // GST not stated: higher figure 1112x1.18
  ['You Broadband', r => r.price_inr === 1112 && r.term.days === 30, 1312.16, 1312.16, 1312.16],
  // 699x1.18=824.82 + 3000 installation
  ['RailWire', r => r.price_inr === 699 && r.speed_mbps === 100 && r.data_cap_gb === 4000, 3824.82, 824.82, 3824.82],
  ['Netplus', r => r.price_inr === 449, 529.82, 529.82, 529.82],
  // 15600x1.18 over 450 days = 15 months
  ['Alliance', r => r.price_inr === 15600, 18408, 18408, 1227.2],
  ['Meghbela', r => r.price_inr === 472, 472, 472, 472],
  ['Asianet', () => true, 519.2, 519.2, 519.2],
  // 2394x1.18=2824.92; +1000 +500; 195 days = 6.5 months: 3824.92/6.5
  ['Jio', r => r.price_inr === 2394, 4324.92, 2824.92, 588.45],
  // GST not stated: 5988x1.18=7065.84 over 13 months
  // 599x1.18, one month
  ['Jio AirFiber', r => r.price_inr === 599, 706.82, 706.82, 706.82],
  ['BSNL', r => r.plan === 'Fibre Basic, 13 months', 7065.84, 7065.84, 543.53],
];

test('hand computed bills for every provider with firm plans', () => {
  for (const [provider, match, today, regular, monthly] of HAND) {
    const p = price(row(provider, match));
    assert.deepEqual([p.today.total, p.regular.total, p.monthly.total], [today, regular, monthly], provider);
  }
  assert.deepEqual([...new Set(data.plans.filter(r => r.term).map(r => r.provider))].sort(), HAND.map(h => h[0]).sort());
});

test('unknown GST gives both figures', () => {
  const p = price(row('BSNL', r => r.plan === 'Fibre Basic, 13 months'));
  assert.deepEqual([p.low.today, p.low.monthly, p.monthly.total], [5988, 460.62, 543.53]);
  assert.equal(price(row('Meghbela')).low, null);
  const only = find(DEL, { providers: 'BSNL' });
  assert.ok(only.plans.length);
  assert.ok(only.plans.every(x => x.low));
});

test('deposit is in cash today only; unknowns are listed, not zeroed', () => {
  const tata = price(row(...HAND[0].slice(0, 2)));
  assert.equal(tata.today.lines.at(-1).label, 'Refundable deposit');
  assert.ok(!tata.monthly.lines[0].label.includes('1500'));
  const bsnl = price(row('BSNL'));
  assert.deepEqual(bsnl.leftOut, ['installation', 'deposit', 'any router charge']);
  assert.ok(!bsnl.today.lines.some(l => /Installation|deposit/.test(l.label)));
});

test('the highlight is the cheapest own price, and says what is unknown', () => {
  const r = find(BLR);
  const best = r.plans.filter(x => x.best);
  assert.equal(best.length, 1);
  assert.equal(best[0].monthly.total, Math.min(...r.plans.filter(x => !x.from && !x.rural).map(x => x.monthly.total)));
  assert.equal(best[0].id, r.table.columns[0].id);
  assert.match(best[0].best, /^Lowest monthly price/);
  const bsnl = find(DEL, { providers: 'BSNL' }).plans.find(x => x.best);
  assert.match(bsnl.best, /some fees not stated/);
});

test('second labels: every fee stated only when close, a year only for another provider', () => {
  for (const place of [BLR, DEL, KOL, COK]) {
    const { plans, table } = find(place);
    const labels = table.columns.flatMap(c => c.labels.map(l => ({ ...l, column: c })));
    const at = id => plans.find(x => x.id === id);
    const top = labels.filter(l => l.top);
    assert.equal(top.length, 1);
    assert.equal(top[0].column, table.columns[0]);
    for (const l of labels) {
      assert.ok(!l.column.from && !at(l.id).rural);
      if (at(l.id).national) assert.match(l.text, /if they serve you/);
      if (l.text.startsWith('Lowest with every fee')) assert.ok(at(l.id).rankable && at(l.id).monthly.total <= at(top[0].id).monthly.total * 1.25);
      if (l.text.startsWith('Lowest cost over a year')) assert.notEqual(l.column.provider, top[0].column.provider);
    }
  }
});

test('a plan named rural carries the label', () => {
  const plan = find(BLR, { providers: 'BSNL' }).plans.find(x => x.plan === 'Rural FTTH Voice Unlimited, monthly');
  assert.equal(plan.eligibility, 'Rural plan, going by its name. New customers only');
  assert.equal(plan.rankable, false);
});

test('city aliases and separate places', () => {
  const tata = row('Tata Play Fiber', r => r.cities.includes('new-delhi'));
  assert.ok(coverage(tata, DEL));
  assert.ok(coverage(tata, { city: 'Delhi', state: 'Delhi' }));
  const t = (city, cities, extra = {}) => coverage({ provider: 'X', cities, source_url: 'https://x.in' }, { city, ...extra });
  assert.ok(t('Gurugram', ['gurgaon']));
  assert.ok(t('Bengaluru', ['Bangalore']));
  assert.ok(t('Allahabad', ['prayagraj']));
  assert.ok(t('Baroda', ['vadodara']));
  assert.ok(t('Visakhapatnam', ['vishakapatnam']));
  assert.equal(t('Navi Mumbai', ['mumbai', 'thane'], { district: 'Thane' }), null);
  assert.equal(t('Greater Noida', ['noida'], { district: 'Gautam Buddha Nagar' }), null);
  assert.ok(t('Mumbai', ['powai'], { label: 'Hiranandani, Powai, Mumbai' }));
  assert.equal(t('Mumbai', ['powai'], { label: 'Fort, Mumbai' }), null);
  assert.match(t('Malihabad', ['lucknow'], { district: 'Lucknow' }).note, /district/);
});

test('coverage labels', () => {
  const label = (p, place) => coverage(row(p), place)?.label ?? null;
  assert.equal(label('Excitel', BLR), 'Pincode listed by provider');
  assert.equal(label('Excitel', KOL), null);
  assert.equal(label('Excitel', { ...BLR, pincode: null }), 'City listed by provider');
  assert.equal(label('Meghbela', KOL), 'City listed by provider');
  assert.equal(label('Meghbela', BLR), null);
  assert.equal(label('Asianet', COK), 'State listed by provider');
  assert.equal(label('Netplus', COK), null);
  assert.equal(label('Jio', COK), 'Sold nationally, check your address');
  const lucknow = { city: 'Lucknow', district: 'Lucknow', state: 'Uttar Pradesh' };
  const rail = find(lucknow, { providers: 'RailWire' }).plans;
  assert.ok(rail.length && rail.every(x => x.source_url.endsWith('Up_East.php')));
  assert.ok(find({ ...lucknow, city: 'Agra', district: 'Agra' }, { providers: 'RailWire' }).plans.every(x => x.source_url.endsWith('Up_west.php')));
  assert.deepEqual(providers({ city: 'Phulparas', district: 'Madhubani', state: 'Bihar', pincode: '847409' }), ['Airtel', 'BSNL', 'Jio', 'Jio AirFiber', 'RailWire']);
});

test('each filter changes the result', () => {
  const all = find(BLR);
  const ids = r => r.plans.map(x => x.id).join();
  for (const speed of [25, 30, 50, 100, 150, 200, 300, 500, 1000]) {
    const r = find(BLR, { speed: String(speed) });
    assert.ok(r.plans.every(x => x.speed >= speed) && r.plans.length < all.plans.length, `speed ${speed}`);
  }
  const terms = [1, 3, 6, 12].map(m => find(BLR, { months: String(m) }).plans);
  terms.forEach((list, i) => assert.ok(!i || list.length > terms[i - 1].length, `months ${i}`));
  // Nothing in Bengaluru runs past 13 months, so "a year" is checked where something does.
  assert.ok(find(KOL, { months: '12' }).plans.length < find(KOL).plans.length);
  assert.ok(terms[2].some(x => x.term === '195 days'));
  assert.ok(terms[3].some(x => x.term === '13 months'));
  const cheap = find(BLR, { budget: '600' });
  assert.ok(cheap.plans.length && cheap.plans.length < all.plans.length && cheap.plans.every(x => x.monthly.total <= 600));
  const with_ott = find(BLR, { ott: 'yes' });
  assert.ok(with_ott.plans.length < all.plans.length && with_ott.plans.every(x => x.ott));
  for (const p of all.providers) {
    const one = find(BLR, { providers: p });
    assert.ok(one.plans.length && one.plans.every(x => x.provider === p), p);
  }
  assert.notEqual(ids(find(BLR, { providers: 'Jio,BSNL' })), ids(all));
});

test('each sort orders the list differently', () => {
  const key = { monthly: x => x.monthly.total, today: x => x.today.total, speed: x => -x.speed, permbps: x => x.perMbps };
  const orders = Object.entries(key).map(([sort, get]) => {
    const list = find(BLR, { sort }).plans;
    list.slice(1).forEach((x, i) => assert.ok(list[i].rural < x.rural || (list[i].rural === x.rural && get(list[i]) <= get(x)), sort));
    return list.map(x => x.id).join();
  });
  assert.equal(new Set(orders).size, 4);
});

test('empty results and ticked plans', () => {
  const none = find(BLR, { budget: '1' });
  assert.equal(none.plans.length, 0);
  assert.ok(none.total > 0);
  assert.equal(find(BLR, { providers: 'Nobody' }).plans.length, 0);
  const id = find(BLR).plans[5].id;
  assert.equal(find(BLR, { budget: '1', picked: id }).picked[0].id, id);
  assert.deepEqual(find(KOL, { picked: 'gone' }).picked, []);
});

test('bad input is refused', async () => {
  for (const bad of [{ speed: 'fast' }, { speed: '-1' }, { months: '0' }, { budget: '1e9' }, { sort: 'random' }, { ott: 'maybe' }, { picked: 'a\nb\nc\nd\ne' }, { providers: 'x'.repeat(501) }]) {
    assert.throws(() => filters(bad), { name: 'Error' }, JSON.stringify(bad));
  }
  await assert.rejects(api.plans({ q: '' }), /pincode/);
  await assert.rejects(api.plans({ q: 'x'.repeat(301) }), /too long/);
});

test('starting prices are apart, coming soon is left out, extras', () => {
  const r = find(BLR);
  assert.deepEqual([...new Set(r.startingAt.map(s => s.provider))].sort(), ['ACT Fibernet', 'GTPL', 'Hathway']);
  assert.ok(!r.plans.some(x => x.provider === 'GTPL' || (x.provider === 'Excitel' && x.speed === 500)));
  assert.equal(handles(100), 'About 6 4K, 20 Full HD or 33 HD streams at once');
  assert.equal(fullSpeedHours(3300, 100).hours, 73);
  assert.equal(ott({ ott: ['Google One'] }), null);
  const excitel = r.plans.find(x => x.id.startsWith('Excitel|Starter 12M'));
  assert.equal(excitel.year.total, 7065.84);
});

test('only relevant unpriced providers are listed', () => {
  const names = p => unlisted(p).map(u => u.name);
  assert.ok(names(COK).includes('KFON'));
  assert.ok(!names(BLR).includes('KFON'));
  assert.ok(!names(BLR).includes('Hathway') && !names(BLR).includes('ACT Fibernet'));
  assert.ok(names(COK).includes('ACT Fibernet'));
  assert.ok(names({ city: 'Navi Mumbai', state: 'Maharashtra' }).includes('Hathway'));
});

test('third-party prices say so and are never cheapest', () => {
  const r = find(BLR);
  const air = r.plans.filter(x => x.provider === 'Jio AirFiber');
  assert.equal(air.length, 7);
  assert.ok(air.every(x => !x.best && !x.rankable && x.from === 'From GetInternet, not from Jio'));
  assert.ok(find(BLR, { providers: 'Jio AirFiber' }).plans.every(x => !x.best));
  const act = r.startingAt.filter(s => s.provider === 'ACT Fibernet');
  assert.equal(act[0].from, 'From Indian Television and FoneArena, not from ACT');
  assert.match(act[0].note, /value pack from Rs 749/);
  assert.equal(find(COK).startingAt.filter(s => s.provider !== 'GTPL').length, 0);
});

test('Hathway page parser', () => {
  const stored = row('Hathway', x => x.source_url.endsWith('/Chennai'));
  const got = parseHathway(sample('hathway_chennai.html'), stored, '2027-01-01');
  assert.deepEqual(got.map(x => [x.plan, x.speed_mbps, x.price_inr, x.basis]), [
    ['Premium Plan 300 Mbps', 300, 850, 'live'], ['Family Plan 200 Mbps', 200, 749, 'live']]);
  assert.equal(got[0].notes, 'Zero Installation charges');
  assert.equal(got[0].term, null);
  assert.deepEqual(parseHathway('<html></html>', stored, 'x'), []);
  const shown = find(BLR).startingAt.find(s => s.provider === 'Hathway' && s.price === 750);
  assert.equal(shown.withGst, 885);
});

test('live feed parsers agree with the stored prices', () => {
  const excitel = parseExcitel(JSON.parse(sample('excitel_plans.json')), row('Excitel'), '2027-01-01');
  assert.equal(excitel.length, 8);
  assert.equal(price(excitel.find(r => r.plan === 'Starter 12M')).today.total, 7065.84);
  const timbl = parseTimbl(JSON.parse(sample('timbl_plans_agra.json')), row('Timbl'), '2027-01-01');
  assert.equal(timbl.length, 3);
  assert.deepEqual([timbl[0].basis, price(timbl[0]).regular.total], ['live', 883.82]);
  assert.deepEqual(parseExcitel({}, row('Excitel'), 'x'), []);
  const unnamed = { plans: [{ name: '', speed: 200, label: 'Wi-Fi only', prices: { 12: [466, 5592, 0] } }] };
  assert.equal(parseExcitel(unnamed, row('Excitel'), 'x')[0].plan, '200 Mbps Wi-Fi only 12M');
});

test('the route uses the live feed, and falls back when it fails', async t => {
  let up = true, asked = '';
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('excitel')) asked = url;
    const body = url.includes('postalpincode') ? sample('indiapost_pincode_560001.json')
      : url.includes('nominatim') ? JSON.stringify([{ ...JSON.parse(sample('nominatim_search_560001.json'))[0], address: { country_code: 'in', city: 'Bengaluru', state: 'Karnataka', postcode: '560001' } }])
        : url.includes('excitel') && up ? sample('excitel_plans.json') : null;
    return body ? new Response(body) : new Response('', { status: 500 });
  });
  const failedFirst = (up = false, await api.plans({ q: '560001' }));
  assert.match(failedFirst.notes.join(), /did not load/);
  assert.ok(failedFirst.plans.filter(x => x.provider === 'Excitel').every(x => x.basis === 'published'));
  up = true;
  const live = await api.plans({ q: '560001', providers: 'Excitel' });
  assert.ok(live.plans.length === 8 && live.plans.every(x => x.basis === 'live'));
  assert.ok(asked.endsWith('?city=bangalore'));
});

test('address bar and storage keep only validated choices and a pincode', () => {
  assert.equal(clean({ pin: '12.97, 77.59', speed: '7', sort: '<x>', budget: '-4' }).pin, undefined);
  assert.deepEqual(clean(null), { providers: [], picked: [] });
  const state = { pin: '560001', speed: '100', sort: 'today', providers: ['Jio'], picked: ['a|b, c'], q: '12 MG Road' };
  const query = toQuery(state);
  assert.ok(!query.includes('MG'));
  assert.deepEqual(fromQuery(`?${query}`), { pin: '560001', speed: '100', sort: 'today', providers: ['Jio'], picked: ['a|b, c'] });
  assert.equal(fromQuery(''), null);
  assert.equal(speedFor(2, 15), 30);
  assert.equal(speedFor(8, 15), 150);
});

test('every mark is yes, no or not stated, and a missing fact is never no', () => {
  const blank = features({ provider: 'X', term: { months: 1 }, basis: 'published' });
  for (const key of ['unlimited', 'streaming', 'router', 'installation', 'deposit', 'calls', 'tv', 'gstIn', 'symmetric']) assert.equal(blank[key].state, 'unknown', key);
  assert.deepEqual([blank.payMonthly.state, blank.live.state], ['yes', 'no']);
  const paid = features({ provider: 'X', term: { months: 12 }, installation_inr: 500, deposit_inr: 1000, gst: 'extra', unlimited: false, basis: 'live' });
  for (const key of ['unlimited', 'installation', 'deposit', 'gstIn', 'payMonthly']) assert.equal(paid[key].state, 'no', key);
  const free = features({ provider: 'X', term: { months: 1 }, installation_inr: 0, deposit_inr: 0, gst: 'included', unlimited: true, router: 'Free to use', ott_note: 'Wi-Fi + live TV' });
  for (const key of ['unlimited', 'installation', 'deposit', 'gstIn', 'router', 'tv']) assert.equal(free[key].state, 'yes', key);
  assert.equal(free.streaming.state, 'no');
  assert.equal(features({ provider: 'Tata Play Fiber', term: { months: 1 }, router: 'Free ONT; not on monthly plans' }).router.state, 'no');
});

test('good and watch out come from the plan', () => {
  const airtel = find(BLR, { providers: 'Airtel', months: '1' }).plans.find(x => x.speed && x.today.total > x.regular.total);
  assert.ok(prosCons(airtel).watch.includes('₹1,500 advance on day one'));
  const bsnl = find(DEL, { providers: 'BSNL' }).plans[0];
  assert.ok(prosCons(bsnl).watch.length <= 3 && prosCons(bsnl).good.length <= 3);
  assert.ok(prosCons(bsnl).watch.some(w => w.startsWith('Slows to') || w.startsWith('GST not stated')));
  const yearly = find(BLR, { providers: 'Excitel' }).plans.find(x => x.months === 12);
  assert.ok(prosCons(yearly).watch.includes('₹7,065.84 due up front for 12 months'));
  assert.ok(prosCons(yearly).good.includes('No installation fee'));
});

test('the table has one column a provider, cheapest first, labels only for firm prices', () => {
  const { table, plans } = find({ ...BLR, pincode: '560068' }, { speed: '200', months: '1' });
  const names = table.columns.map(c => c.provider);
  assert.equal(new Set(names).size, names.length);
  const priced = table.columns.filter(c => c.id);
  const own = priced.filter(c => !c.from);
  assert.deepEqual(own.map(c => c.monthly), own.map(c => c.monthly).sort((a, b) => a - b));
  for (const c of own) assert.equal(c.monthly, Math.min(...plans.filter(x => x.provider === c.provider && !x.rural).map(x => x.monthly.total)));
  const order = table.columns.map(c => (c.id ? (c.from ? 1 : 0) : 2));
  assert.deepEqual(order, [...order].sort());
  assert.ok(table.columns.filter(c => c.from || !c.id).every(c => !c.labels.length));
  assert.match(table.columns[0].labels[0].text, /^Lowest monthly price/);
  for (const c of table.columns) for (const [key] of ROWS) assert.ok(['yes', 'no', 'unknown', 'value'].includes(c.cells[key].state), `${c.provider} ${key}`);
  assert.ok(table.rows.find(r => r.key === 'symmetric').same);
  assert.ok(!table.rows.find(r => r.key === 'today').same);
});

test('BSNL live Punjab tariff: current 495 plan, periods and circle coverage', () => {
  const rows = parseBsnl(JSON.parse(sample('bsnl_punjab.json')), 'PB', '2026-12-24');
  assert.equal(rows.length, 97);
  const plan = rows.find(r => r.plan === 'Fibre 495' && r.term.months === 1);
  assert.deepEqual([plan.speed_mbps, plan.price_inr, plan.data_cap_gb, plan.post_fup_mbps, plan.basis, plan.circle],
    [100, 495, 3300, 4, 'live', 'PB']);
  assert.ok(rows.some(r => r.term.days === 97) && rows.some(r => r.term.months === 13));
  assert.equal(bsnlCircleOf({ state: 'Punjab' }), 'PB');
  assert.equal(bsnlCircleOf({ state: 'Tamil Nadu', city: 'Chennai' }), 'CH');
  assert.equal(bsnlCircleOf({ state: 'Tamil Nadu', city: 'Coimbatore' }), 'TN');
  assert.equal(bsnlCircleOf({ state: 'West Bengal', city: 'Kolkata' }), 'KOL');
  assert.equal(bsnlCircleOf({ state: 'Uttarakhand' }), 'UL');
  assert.ok(coverage(plan, { state: 'Punjab', city: 'Mukerian', district: 'Hoshiarpur' }));
  assert.equal(coverage(plan, { state: 'Karnataka', city: 'Bengaluru', district: 'Bangalore' }), null);
  assert.equal(search(rows, { state: 'Punjab', city: 'Mukerian', district: 'Hoshiarpur' }, filters({ speed: '100' })).plans
    .some(p => p.provider === 'BSNL' && p.plan === 'Fibre 495'), true);
});
