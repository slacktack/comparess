import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { corridor, resample, thin, plan, bestTopUp, route } from './trip.mjs';
import { stationPrice, priceBook, brandOf, tidy, sells } from './sources.mjs';
import { rankStations, brandCards } from './calc.mjs';
import { trip, cheaperNearby } from './api.mjs';
import { areaFinder, placeStations } from './refresh.mjs';
import { orderStations, verdict, groupStations, brandCounts, pinText } from './public/pick.js';

const { cards } = JSON.parse(readFileSync(new URL('./data/cards.json', import.meta.url)));
const feed = {
  fetchedAt: '2026-12-23T08:00:00Z', states: { x: { name: 'Karnataka', petrol: 111, diesel: 99 } },
  allCities: [{ name: 'Mysore', state: 'Karnataka', petrol: 110.44, diesel: 98.39 }],
};
const book = { core: feed, ppac: null, gas: null };
const pump = (extra = {}) => ({ brand: 'IndianOil', state: 'Karnataka', district: 'Mysore', ...extra });
const list = {
  prices: [{ brand: 'Shell', state: 'Karnataka', district: 'Mysore', petrol: 127.48, diesel: 131.18, reported_on: '2026-12-23', by: 'Live Chennai', source_url: 'https://x', checked_on: '2026-12-23' }],
  changes: [{ brand: 'Jio-bp', petrol: 5, diesel: 3, sum: 'plus the ₹{n} rise reported', source_url: 'https://y', checked_on: '2026-12-23' }],
};

test('pricing kinds: area, reported, estimate and unknown', () => {
  const area = stationPrice(pump(), 'petrol', book, list);
  assert.deepEqual([area.kind, area.price, area.label], ['area', 110.44, 'Mysore city price']);
  assert.equal(stationPrice(pump({ district: 'Hassan' }), 'petrol', book, list).label, 'Karnataka state price');
  const own = stationPrice(pump({ brand: 'Shell' }), 'petrol', book, list);
  assert.deepEqual([own.kind, own.price, own.gap], ['reported', 127.48, 17.04]);
  assert.match(own.label, /Reported on 23 December 2026 by Live Chennai, may have changed/);
  const sum = stationPrice(pump({ brand: 'Jio-bp' }), 'petrol', book, list);
  assert.deepEqual([sum.kind, sum.price, sum.basis], ['estimate', 115.44, 'estimated']);
  assert.match(sum.label, /₹110.44 state-run price here, plus the ₹5 rise/);
  for (const [s, fuel] of [[{ brand: 'Shell', district: 'Hassan' }, 'petrol'], [{ brand: 'Nayara' }, 'petrol'], [{ brand: 'Jio-bp' }, 'cng']]) {
    const p = stationPrice(pump(s), fuel, book, list);
    assert.deepEqual([p.kind, p.price], ['unknown', null], JSON.stringify([s, fuel]));
  }
  assert.equal(stationPrice(pump({ state: 'Goa', district: 'Nowhere' }), 'petrol', book, list).price, null);
});

test('every reported price names its date and source', () => {
  const { prices, changes } = JSON.parse(readFileSync(new URL('./data/brand-prices.json', import.meta.url)));
  for (const r of prices) assert.ok(r.petrol > 80 && r.diesel > 80 && r.reported_on && r.by && r.source_url.startsWith('https://') && r.checked_on, JSON.stringify(r));
  for (const r of changes) assert.ok(r.source_url.startsWith('https://') && r.checked_on && r.sum, r.brand);
});

test('price book only asks for what the places need', async () => {
  const asked = [];
  const get = { ppac: async () => asked.push('ppac'), gujGas: async () => asked.push('gas'), core: async () => asked.push('core') };
  await priceBook([{ state: 'Karnataka' }], get);
  assert.deepEqual(asked, ['core']);
});

test('ranking: card saving and detour both count, unpriced never wins', () => {
  const s = (id, brand, km, price) => ({ id, brand, km, price: { price, kind: 'area' } });
  const stations = [s('near', 'IndianOil', 0.2, 110), s('card', 'BPCL', 1, 110), s('cheap', 'HPCL', 9, 108), s('none', 'Shell', 0.1, null)];
  const input = { cards, mode: 'rupees', amount: 2000, eff: 20 };
  const bare = rankStations(stations, input);
  assert.equal(bare.cheapest, 'near');
  const held = rankStations(stations, { ...input, own: ['sbi-bpcl'] });
  assert.equal(held.cheapest, 'card');
  const best = held.stations.find(x => x.id === 'card').cost;
  assert.equal(best.card, 'sbi-bpcl');
  assert.equal(best.detour, 11);
  assert.equal(best.total, Math.round((best.net + 11) * 100) / 100);
  assert.equal(held.stations.find(x => x.id === 'none').cost, undefined);
  assert.equal(rankStations(stations, { ...input, eff: null }).stations[0].cost.detour, null);
  const ordered = orderStations(held.stations, 'cheap');
  assert.equal(ordered.at(-1).id, 'none');
  assert.equal(orderStations(held.stations, 'near')[0].id, 'none');
  assert.equal(verdict(held.stations).best.id, 'card');
  const pumpAt = (perUnit, km) => ({ cost: { perUnit, quantity: 10 }, km, brand: 'BPCL', price: { kind: 'area' } });
  assert.equal(verdict([pumpAt(100, 1), pumpAt(100.4, 2)]).close, true);
  assert.equal(verdict([pumpAt(100, 1), pumpAt(101, 2)]).close, false);
});

// A road due east along latitude 12, about 109 km.
const road = resample([[77, 12], [78, 12]]);
const at = (id, lon, north) => ({ id, lat: 12 + north / 111.2, lon });

test('corridor: close pumps, and wider ones only on empty stretches', () => {
  assert.ok(Math.abs(road.at(-1).at - 108.8) < 0.5);
  const found = corridor(road, [at('on', 77.1, 0.5), at('off', 77.15, 3), at('gap', 77.6, 3), at('far', 77.6, 20), at('end', 77.95, 0)], { gap: 30 });
  assert.deepEqual(found.map(s => s.id), ['on', 'off', 'gap', 'end']);
  assert.deepEqual(corridor(road, [at('on', 77.1, 0.5), at('gap', 77.6, 3)], { gap: 200 }).map(s => s.id), ['on']);
  assert.ok(Math.abs(found[0].at - 10.9) < 0.5 && Math.abs(found[0].off - 0.5) < 0.1);
  assert.deepEqual(thin([{ at: 1, off: 0, price: 3 }, { at: 2, off: 0, price: 1 }, { at: 3, off: 0, price: 2 }], 100).map(s => s.price), [1, 2]);
});

// Independent check: whole litres, every possible purchase at every pump, one km a litre.
function brute({ km, left, tank, reserve, stops, stopCost }) {
  const nodes = [{ at: 0, off: 0 }, ...stops, { at: km, off: 0 }];
  const memo = new Map();
  const go = (i, fuel) => {
    if (i === nodes.length - 1) return 0;
    const key = `${i},${fuel}`;
    if (memo.has(key)) return memo.get(key);
    let best = Infinity;
    for (let buy = 0; buy <= (i ? tank - fuel : 0); buy++) {
      if (i && !buy) continue;
      for (let j = i + 1; j < nodes.length; j++) {
        const arrive = fuel + buy - (nodes[j].at - nodes[i].at + nodes[i].off + nodes[j].off);
        if (arrive >= reserve) best = Math.min(best, (i ? buy * nodes[i].price + stopCost : 0) + go(j, arrive));
      }
    }
    memo.set(key, best);
    return best;
  };
  return go(0, left);
}

test('planner matches brute force on small cases', () => {
  let seed = 7;
  const rand = n => (seed = (seed * 48271) % 2147483647) % n;
  let solved = 0, impossible = 0;
  for (let round = 0; round < 600; round++) {
    const km = 20 + rand(40), tank = 12 + rand(20), reserve = rand(4);
    const stops = Array.from({ length: 1 + rand(5) }, () => ({ at: rand(km + 1), off: rand(3), price: 90 + rand(20) })).sort((a, b) => a.at - b.at);
    const input = { km, tank, reserve, left: reserve + rand(tank - reserve + 1), eff: 1, stops, stopCost: round % 2 ? 25 : 0 };
    const got = plan(input), want = brute(input);
    if (want === Infinity) { assert.equal(got, null, JSON.stringify(input)); impossible++; continue; }
    assert.ok(got, JSON.stringify(input));
    const cost = got.spend + got.buys.length * input.stopCost;
    assert.ok(Math.abs(cost - want) < 1e-6, `${cost} not ${want} for ${JSON.stringify(input)}`);
    solved++;
  }
  assert.ok(solved > 100 && impossible > 50, `${solved} ${impossible}`);
});

test('planner: buys little before a cheaper pump, and a top-up picks the best reachable', () => {
  const stops = [{ at: 100, off: 0, price: 110 }, { at: 200, off: 0, price: 100 }];
  const r = plan({ km: 400, left: 12, tank: 40, reserve: 2, eff: 10, stops });
  assert.deepEqual(r.buys.map(b => [b.stop, Math.round(b.litres * 100) / 100]), [[0, 10], [1, 20]]);
  assert.equal(Math.round(r.spend), 3100);
  assert.equal(bestTopUp({ left: 30, tank: 40, reserve: 2, eff: 10, stops, budget: 1000 }).stop, 1);
  assert.equal(bestTopUp({ left: 15, tank: 40, reserve: 2, eff: 10, stops, budget: 1000 }).stop, 0);
});

test('routing: one request, and a failure never becomes a straight line', async () => {
  const urls = [];
  const get = async url => { urls.push(url); return { code: 'Ok', routes: [{ distance: 5000, duration: 600, geometry: { coordinates: [[77, 12], [77.05, 12]] } }] }; };
  assert.equal((await route({ lat: 12, lon: 77 }, { lat: 12, lon: 77.05 }, get)).km, 5);
  assert.equal(urls.length, 1);
  assert.match(urls[0], /route\/v1\/driving\/77,12;77\.05,12/);
  for (const bad of [async () => { throw new Error('down'); }, async () => ({ code: 'NoRoute' })]) await assert.rejects(route({ lat: 1, lon: 1 }, { lat: 2, lon: 2 }, bad), /no plan was made/);
});

test('trip: steps, savings, limit and errors', async () => {
  const deps = {
    locate: async q => ({ label: q, lat: 12, lon: q === 'A' ? 77 : 80, state: 'Karnataka', district: q === 'A' ? 'Bangalore' : 'Mysore' }),
    fetchJSON: async () => ({ code: 'Ok', routes: [{ distance: 330000, duration: 18000, geometry: { coordinates: [[77, 12], [80, 12]] } }] }),
    prices: { core: async () => ({ ...feed, allCities: [...feed.allCities, { name: 'Bangalore', state: 'Karnataka', petrol: 115, diesel: 100 }] }), ppac: async () => null, gujGas: async () => null },
    stations: [['dear', 77.05, 'Bangalore', 'IndianOil'], ['cheap', 77.8, 'Mysore', 'IndianOil'], ['shell', 77.9, 'Mysore', 'Shell']]
      .map(([id, lon, district, brand]) => ({ id, name: id, kind: 'fuel', brand, lat: 12, lon, district, state: 'Karnataka', cng: false })),
  };
  const input = { from: 'A', to: 'B', v: 'custom', fuel: 'petrol', eff: '10', tank: '30', left: '15', reserve: '3' };
  const r = await trip(input, deps);
  assert.deepEqual(r.steps.map(s => [s.id, s.label]), [['cheap', 'Mysore city price']]);
  assert.ok(Math.abs(r.arrive - 3) < 0.01 && Math.abs(r.steps[0].litres - 21) < 0.1);
  assert.equal(r.skipped, 1);
  assert.ok(r.start.saving > 90 && r.start.price === 115);
  await assert.rejects(trip({ ...input, budget: '500' }, deps), /₹500 is not enough/);
  await assert.rejects(trip({ ...input, left: '3.2' }, deps), /runs short/);
  await assert.rejects(trip({ ...input, left: '2' }, deps), /less than your 3/);
  await assert.rejects(trip({ ...input, v: 'tata-punch.ev-40-kwh-electric' }, deps), /Electric/);
  await assert.rejects(trip({ ...input, to: '' }, deps), /where you start/);
  const full = await trip({ ...input, left: '50', tank: '60', budget: '1000' }, deps);
  assert.deepEqual([full.steps.length, full.topUp.id], [0, 'cheap']);
});

test('districts are found from borders', () => {
  const square = (name, x) => ({ properties: { shapeName: name }, geometry: { type: 'Polygon', coordinates: [[[x, 10], [x + 1, 10], [x + 1, 11], [x, 11], [x, 10]]] } });
  const geo = { features: [square('West', 76), square('East', 77)] };
  const find = areaFinder(geo);
  assert.equal(find(10.5, 77.5), 'East');
  assert.equal(find(10.5, 78.02), 'East');
  assert.equal(find(20, 77), null);
  assert.deepEqual(placeStations([{ lat: 10.5, lon: 76.5 }], geo, geo), [{ lat: 10.5, lon: 76.5, district: 'West', state: 'West' }]);
});

test('brands are spelled many ways, and LPG or CNG outlets sell no petrol', () => {
  for (const [text, brand] of [['Bharath Petroleum', 'BPCL'], ['Bharath Petrol Bunk', 'BPCL'], ['BPC', 'BPCL'], ['Hindusthan Petroleum', 'HPCL'],
    ['Hindustan Petrolium', 'HPCL'], ['H P', 'HPCL'], ['India Oil', 'IndianOil'], ['IO', 'IndianOil'], ['IBP', 'IndianOil'], ['Reliance Petrol Pump', 'Jio-bp'], ['Essar', 'Nayara'], ['Bharatpur Filling Station', null]]) {
    assert.equal(brandOf(text), brand, text);
  }
  const s = (name, brand = 'Not listed', cng = false) => tidy({ kind: 'fuel', name, brand, cng });
  for (const [name, brand] of [['Gogas Auto Lpg', 'GOGAS AUTO LPG'], ['Go Gas', 'Not listed'], ['Total Auto Gas', 'Total'], ['HP Gas Agency', 'HPCL'], ['Shri Sai Auto Gas', 'Aegis Logistics']]) {
    for (const fuel of ['petrol', 'diesel', 'cng']) assert.equal(sells(s(name, brand), fuel), false, `${name} ${fuel}`);
  }
  for (const [name, brand] of [['Gail Gas', 'Not listed'], ['IGL', 'IGL'], ['CNG Pump', 'Not listed']]) {
    assert.deepEqual(['petrol', 'diesel', 'cng'].map(f => sells(s(name, brand), f)), [false, false, true], name);
  }
  assert.equal(sells(s('Reliance Petrol n LPG ', 'Jio-bp'), 'petrol'), true);
  assert.equal(sells(s('CNG Indian oil petrol pump', 'IndianOil'), 'petrol'), true);
  assert.deepEqual([s('Fuel pump').name, s('BP', 'BP').brand, s('Petronas', 'Petronas').brand, s('BP', 'BP').name], ['Pump, brand not known', 'Not listed', 'Not listed', 'BP']);
  assert.equal(s('Bharath Petroleum', 'Bharath Petroleum').brand, 'BPCL');
});

test('rupees buy an unrounded quantity, so the cost a litre is the pump price', () => {
  const r = rankStations([{ id: 'a', brand: 'BPCL', km: 0, price: { price: 111.68, kind: 'area' } }], { cards, mode: 'rupees', amount: 2000 });
  assert.deepEqual([r.stations[0].cost.perUnit, r.stations[0].cost.total], [111.68, 2000]);
});

test('grouping, private pumps, chips, pins and unnamed pumps', () => {
  const s = (id, brand, km, price, kind = 'area') => ({ id, kind: 'fuel', brand, km, price: { price, kind }, cost: { perUnit: price + km, quantity: 10 } });
  const all = [s('none', 'Not listed', 0.1, 111), s('far', 'IndianOil', 2, 111), s('near', 'BPCL', 1, 111), s('cheap', 'HPCL', 9, 108), s('shell', 'Shell', 0.2, 100, 'reported')];
  const g = groupStations(all);
  assert.deepEqual(g.area.map(x => [x.price, x.rows.map(r => r.id)]), [[111, ['near', 'far', 'none']], [108, ['cheap']]]);
  assert.deepEqual(g.area[0].brands, ['BPCL', 'IndianOil']);
  assert.deepEqual(g.own.map(x => x.id), ['shell']);
  assert.equal(verdict(all).best.id, 'near');
  assert.equal(rankStations(all.map(x => ({ ...x, cost: undefined })), { cards, mode: 'rupees', amount: 500 }).cheapest, 'cheap');
  assert.deepEqual(brandCounts([all[0], all[1], all[1], all[4]]), [['IndianOil', 2], ['Shell', 1], ['Not listed', 1]]);
  assert.deepEqual([pinText(all[1], 111), pinText(all[3], 111), pinText(all[4], 111), pinText({ ...all[4], price: { price: 116, kind: 'estimate' } }, 111)],
    ['IndianOil', '₹108.00', 'Shell ₹100.00', 'Shell ~₹116.00']);
  assert.deepEqual(brandCards(cards, { amount: 2000, own: ['sbi-bpcl'] }).map(c => [c.brand, c.saving, c.held]), [['BPCL', 61.4, true]]);
  assert.deepEqual(brandCards(cards, { amount: 2000 }).map(c => c.brand).sort(), ['BPCL', 'HPCL', 'IndianOil']);
});

test('a cheaper district is counted after the drive', async () => {
  const you = { lat: 12, lon: 77 };
  const stations = [{ id: 'x', kind: 'fuel', brand: 'IndianOil', lat: 12, lon: 77.2, district: 'Mysore', state: 'Karnataka' }];
  const deps = { stations, prices: { core: async () => feed, ppac: async () => null, gujGas: async () => null } };
  const best = { price: { price: 120 }, cost: { quantity: 20, detour: 0 } };
  const near = await cheaperNearby(you, 'petrol', best, 20, deps);
  assert.ok(near.district === 'Mysore' && near.saving < 0 && near.saving > -60);
  assert.equal(await cheaperNearby(you, 'petrol', { ...best, price: { price: 110 } }, 20, deps), null);
});

test('the planner prefers a named pump at the same price', () => {
  const at = (brand, off) => ({ at: 1, off, price: 100, brand });
  assert.deepEqual(thin([at('Not listed', 0), at('BPCL', 0.5)], 100).map(s => s.brand), ['BPCL']);
  assert.deepEqual(thin([{ ...at('Not listed', 0), price: 99 }, at('BPCL', 0.5)], 100).map(s => s.brand), ['Not listed', 'BPCL']);
});
