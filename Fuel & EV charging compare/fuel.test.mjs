import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import api, { widen, nearbyDistricts } from './api.mjs';
import { parseCng } from './refresh.mjs';
import { ioclNear, mergeIocl, parseIocl } from './iocl.mjs';
import { parsePpac, ppacLink, parseGujaratGas, gujGasApplies, metroOf, prices, fromCore, cngFor, stations, parseStations, mergeOcm, nearby, brandOf } from './sources.mjs';
import { fillQuantity, applyCard, compareCards, slabCost, marginalCost, kwhFor, chargeEnergy, runningCosts } from './calc.mjs';
import { filterStations, orderStations, verdict, readSaved } from './public/pick.js';

const read = f => readFileSync(new URL(f, import.meta.url));
const json = f => JSON.parse(read(f));
const { cards } = json('./data/cards.json');
const { vehicles } = json('./data/vehicles.json');
const card = id => cards.find(c => c.id === id);
const on = (id, amount, extra = {}) => applyCard(card(id), { amount, brand: card(id).fuel_brand, ...extra });
const net = r => r.bill.total;

test('surcharge and GST', () => {
  const r = on('sbi-bpcl', 1000);
  // 1000 + 10 + 1.80; waiver 10; 130 points at 0.25 = 32.50
  assert.equal(r.atPump, 1011.8);
  assert.equal(r.waiver, 10);
  assert.equal(r.points, 130);
  assert.equal(net(r), 969.3);
  assert.equal(on('sbi-bpcl', 1000, { rate: 2 }).atPump, 1023.6);
  assert.equal(on('sbi-bpcl', 1000, { rate: 2 }).waiver, 10);
});

test('every card on Rs 2000 at its own brand', () => {
  // Paid 2023.60 everywhere; waiver and reward worked by hand.
  const want = {
    'hdfc-indianoil': [20, 96], 'sbi-bpcl': [20, 65], 'sbi-bpcl-octane': [20, 125], 'icici-hpcl-super-saver': [20, 50],
    'idfc-power': [0, null], 'idfc-power-plus': [0, null], 'rbl-indianoil-xtra': [20, 150], 'axis-indianoil': [20, 80],
  };
  for (const c of cards) {
    const r = on(c.id, 2000);
    assert.deepEqual([r.waiver, r.reward], want[c.id], c.id);
    assert.equal(r.atPump, 2023.6, c.id);
    assert.equal(net(r), Math.round((2023.6 - r.waiver - (r.reward ?? 0)) * 100) / 100, c.id);
  }
  assert.equal(on('idfc-power', 2000).points, 273);
  assert.equal(on('idfc-power-plus', 2000).points, 390);
});

test('waiver band edges are inclusive', () => {
  assert.equal(on('hdfc-indianoil', 399.99).waiver, 0);
  assert.equal(on('hdfc-indianoil', 400).waiver, 4);
  assert.equal(on('rbl-indianoil-xtra', 499).waiver, 0);
  assert.equal(on('rbl-indianoil-xtra', 500).waiver, 5);
  assert.equal(on('rbl-indianoil-xtra', 4000).waiver, 40);
  assert.equal(on('rbl-indianoil-xtra', 4001).waiver, 0);
  assert.equal(on('icici-hpcl-super-saver', 399).waiver, 0);
  assert.equal(on('icici-hpcl-super-saver', 400).waiver, 4);
  assert.equal(on('icici-hpcl-super-saver', 4000).waiver, 40);
  assert.equal(on('icici-hpcl-super-saver', 4000.01).waiver, 0);
  assert.equal(on('sbi-bpcl-octane', 4000).waiver, 40);
  assert.equal(on('sbi-bpcl-octane', 4001).waiver, 0);
});

test('Axis limits include surcharge and GST', () => {
  // 395.33 settles at 399.99; 395.34 settles at 400.00; 3953.42 at 4000.07.
  assert.equal(on('axis-indianoil', 395.33).waiver, 0);
  assert.equal(on('axis-indianoil', 395.33).reward, 0);
  assert.equal(on('axis-indianoil', 395.34).waiver, 3.95);
  assert.equal(on('axis-indianoil', 3953).waiver, 39.53);
  assert.equal(on('axis-indianoil', 3954).waiver, 0);
  assert.equal(on('axis-indianoil', 3954).reward, 0);
});

test('caps already partly used', () => {
  assert.equal(on('sbi-bpcl', 2000, { used: { waiver: 95 } }).waiver, 5);
  assert.equal(on('sbi-bpcl', 2000, { used: { waiver: 100 } }).waiver, 0);
  assert.equal(on('axis-indianoil', 3000, { used: { waiver: 40 } }).waiver, 10);
  assert.equal(on('hdfc-indianoil', 4000).points, 150);
  assert.equal(on('hdfc-indianoil', 4000, { newCard: true }).points, 200);
  assert.equal(on('hdfc-indianoil', 4000, { used: { reward: 100 } }).points, 50);
  assert.equal(on('rbl-indianoil-xtra', 2000, { used: { reward: 1900 } }).points, 100);
  assert.equal(on('icici-hpcl-super-saver', 4000, { used: { reward: 80 } }).reward, 20);
  // Axis: 5000 eligible a month, 4000 used leaves 1000 of spend, 200 points.
  assert.equal(on('axis-indianoil', 2000, { used: { spend: 4000 } }).points, 200);
});

test('HDFC waives at any pump but rewards only IndianOil', () => {
  const r = applyCard(card('hdfc-indianoil'), { amount: 2000, brand: 'BPCL' });
  assert.equal(r.waiver, 20);
  assert.equal(r.reward, 0);
  const sbi = applyCard(card('sbi-bpcl'), { amount: 2000, brand: 'IndianOil' });
  assert.deepEqual([sbi.waiver, sbi.reward], [0, 0]);
});

test('ICICI uses the lower published term and says so', () => {
  assert.equal(on('icici-hpcl-super-saver', 1000).reward, 25);
  assert.equal(on('icici-hpcl-super-saver', 8000).reward, 100);
  assert.match(compareCards(cards, { amount: 1000, brand: 'HPCL' }).rows.find(r => r.id === 'icici-hpcl-super-saver').caveat, /disagree/);
});

test('ranking: own cards first, unknown point value never wins', () => {
  const r = compareCards(cards, { amount: 2000, brand: 'HPCL', own: ['idfc-power-plus'] });
  assert.equal(r.rows[0].mine, true);
  assert.equal(r.best, 'none');
  assert.equal(r.rows.filter(x => x.mine).at(-1).id, 'idfc-power-plus');
  assert.equal(compareCards(cards, { amount: 2000, brand: 'IndianOil' }).best, 'rbl-indianoil-xtra');
  assert.equal(compareCards(cards, { amount: 2000, brand: 'IndianOil', own: ['axis-indianoil'] }).best, 'axis-indianoil');
});

test('fill modes', () => {
  assert.deepEqual(fillQuantity({ mode: 'rupees', amount: 1000, price: 102.12 }), { amount: 1000, quantity: 9.79 });
  assert.deepEqual(fillQuantity({ mode: 'quantity', amount: 10, price: 102.12 }), { amount: 1021.2, quantity: 10 });
  assert.deepEqual(fillQuantity({ mode: 'full', price: 100, tank: 37, left: 7 }), { amount: 3000, quantity: 30 });
});

test('slabs', () => {
  const d = json('./data/ev-tariffs.json').home[0].slabs;
  assert.equal(slabCost(d, 200), 600);
  assert.equal(slabCost(d, 201), 604.5);
  assert.equal(slabCost(d, 1300), 600 + 900 + 2600 + 2800 + 800);
  // 190 units used: 10 more at 3 and 14 more at 4.50.
  assert.equal(marginalCost(d, 190, 24), 93);
  assert.equal(kwhFor(d, 190, 93), 24);
});

test('EV percentages and GST', () => {
  const e = chargeEnergy({ mode: 'percent', battery: 40, from: 20, to: 80, loss: 10 });
  assert.equal(e.added, 24);
  assert.ok(Math.abs(e.billed - 26.4) < 1e-9);
  assert.ok(Math.abs(chargeEnergy({ mode: 'rupees', amount: 165.2, rate: 14, gstRate: 18, loss: 0 }).billed - 10) < 1e-9);
});

test('EV API: public, pack, home and limits', async () => {
  const base = { v: 'tata-punch.ev-40-kwh-electric', mode: 'percent', from: '20', to: '80' };
  const pub = await api.fill({ ...base, where: 'public', tariff: 'bpcl', operator: 'BPCL' });
  // 26.4 kWh x 14 = 369.60, GST 66.53
  assert.equal(pub.bill.total, 436.13);
  assert.equal(pub.rangeKm, 201);
  assert.equal(pub.rangeHighKm, 213);
  assert.equal(pub.pack, null);
  const pack = await api.fill({ ...base, where: 'public', tariff: 'jio-max' });
  assert.deepEqual(pack.pack, { kwh: 600, days: 150, total: 12921, perKwh: 21.54 });
  await assert.rejects(api.fill({ ...base, where: 'public', tariff: 'bpcl', operator: 'Jio-bp' }), /do not apply/);
  const home = await api.fill({ ...base, where: 'home', plan: 'delhi', units: '190' });
  assert.equal(home.bill.total, 30 + 16.4 * 4.5);
  const mumbai = await api.fill({ ...base, where: 'home', plan: 'mumbai', units: '0' });
  assert.equal(mumbai.bill.total, 114.4 * 0 + Math.round(26.4 * 4.3 * 100) / 100);
  const full = await api.fill({ ...base, mode: 'full', where: 'home', plan: 'custom', custom: '8', loss: '0' });
  assert.equal(full.bill.total, 256);
  await assert.rejects(api.fill({ ...base, to: '10' }), /higher/);
  await assert.rejects(api.fill({ ...base, where: 'home', plan: 'delhi' }), /units/);
});

test('every listed vehicle works in every mode', async () => {
  assert.equal(new Set(vehicles.map(v => v.id)).size, vehicles.length);
  for (const v of vehicles) {
    assert.ok(v.source_url.startsWith('https://') && v.checked_on && v.basis, v.id);
    assert.doesNotMatch(v.source_url, /cardekho|bikedekho/);
    if (v.fuel === 'electric') {
      for (const mode of ['percent', 'full', 'rupees', 'kwh']) {
        for (const where of ['home', 'public']) {
          const r = await api.fill({ v: v.id, mode, where, from: '20', to: '80', amount: '5', custom: '10', tariff: 'custom', range: v.range_km ? '' : '300' });
          assert.ok(r.bill.total > 0 && r.rangeKm > 0, `${v.id} ${mode} ${where}`);
        }
      }
    } else {
      for (const mode of ['rupees', 'quantity', 'full']) {
        const r = await api.fill({ v: v.id, mode, price: '100', amount: mode === 'rupees' ? '500' : '3', eff: v.efficiency ? '' : '20', tank: v.tank ? '' : '8' });
        assert.ok(r.bill.total > 0 && r.rangeKm > 0 && r.cards.rows.length === cards.length + 1, `${v.id} ${mode}`);
      }
    }
  }
  for (const fuel of ['petrol', 'diesel', 'cng']) assert.equal((await api.fill({ v: 'custom', fuel, eff: '20', price: '100', amount: '1000' })).rangeKm, 200);
  assert.equal((await api.fill({ v: 'custom', fuel: 'electric', battery: '30', range: '200', mode: 'kwh', amount: '11', custom: '8' })).rangeKm, 67);
});

test('input validation', async () => {
  const ok = { v: 'custom', fuel: 'petrol', eff: '20', price: '100', amount: '500' };
  for (const [bad, re] of [[{ price: '' }, /price/], [{ price: 'abc' }, /number/], [{ price: '-5' }, /number/], [{ amount: 'Infinity' }, /number/],
    [{ fuel: 'water' }, /fuel/], [{ v: 'nope' }, /list/], [{ eff: '' }, /mileage/i], [{ mode: 'full' }, /tank|Tank/], [{ rate: '50' }, /surcharge/]]) {
    await assert.rejects(api.fill({ ...ok, ...bad }), re, JSON.stringify(bad));
  }
  await assert.rejects(api.running({}), /km/);
  await assert.rejects(api.near({ q: '110001', radius: '500' }), /radius/);
  assert.equal((await api.fill({ ...ok, eff: '', quick: '1' })).rangeKm, null);
});

test('cost per km, unknown last', async () => {
  const r = await api.running({ km: '1000', p_petrol: '100', e_petrol: '20', p_home: '8', p_public: '14', e_ev: '8', loss: '0' });
  assert.deepEqual(r.rows.map(x => [x.id, x.month]), [['home', 1000], ['public', 2065], ['petrol', 5000], ['diesel', null], ['cng', null]]);
  assert.equal(runningCosts(10, [{ price: 100, efficiency: 0 }])[0].month, null);
});

test('price parsers against samples', async () => {
  const p = parsePpac(read('./samples/ppac-metro.pdf'));
  assert.equal(p.date, '23-Dec-26');
  assert.deepEqual(p.petrol, { Delhi: 102.12, Mumbai: 111.21, Chennai: 107.77, Kolkata: 113.51 });
  assert.deepEqual(p.diesel, { Delhi: 95.2, Mumbai: 97.83, Chennai: 99.55, Kolkata: 99.82 });
  assert.equal(ppacLink('<a href="https://ppac.gov.in/uploads/page-images/1_PP_9_a_DailyPriceMSHSD_Metro_23.12.2026.pdf">'), 'https://ppac.gov.in/uploads/page-images/1_PP_9_a_DailyPriceMSHSD_Metro_23.12.2026.pdf');
  assert.deepEqual(parseGujaratGas(json('./samples/gujarat-gas-cng.json')), { price: 93.76, wef: '16-11-2026' });
  assert.throws(() => parseGujaratGas({ data: {} }));
  assert.equal(metroOf({ state: 'Delhi', city: 'New Delhi' }), 'Delhi');
  assert.equal(metroOf({ state: 'Maharashtra', city: 'Mumbai' }), 'Mumbai');
  assert.equal(metroOf({ state: 'Maharashtra', city: 'Navi Mumbai' }), null);
  assert.equal(gujGasApplies({ state: 'Gujarat', city: 'Ahmedabad' }), false);
  assert.equal(gujGasApplies({ state: 'Gujarat', city: 'Surat' }), true);
  const get = { core: async () => { throw new Error('down'); }, ppac: async () => { throw new Error('down'); }, gujGas: async () => ({ price: 93.76, wef: 'x' }) };
  const down = await prices({ state: 'Delhi' }, get);
  assert.equal(down.prices.petrol.price, null);
  assert.equal(down.unavailable.length, 2);
  assert.equal((await prices({ state: 'Gujarat', city: 'Surat' }, get)).prices.cng.price, 93.76);
  assert.equal((await prices({ state: 'Madhya Pradesh', city: 'Indore' }, get)).prices.petrol.price, null);
});

test('city prices, CNG areas and stored stations', async () => {
  const city = (name, state, petrol, diesel) => ({ name, state, petrol, diesel });
  const feed = { fetchedAt: '2026-12-23T08:59:27Z', states: { INKA: city('Karnataka', undefined, 111.68, 99.56) },
    allCities: [city('Bangalore', 'Karnataka', 111.68, 99.56), city('Mysore', 'Karnataka', 110.44, 98.39), city('Broken', 'Karnataka', null, 9), city('Bijapur', 'Chhattisgarh', 109, 102)] };
  const blr = fromCore(feed, { city: 'Bengaluru', district: 'Bangalore', state: 'Karnataka' });
  assert.deepEqual(blr.found, { petrol: 111.68, diesel: 99.56, where: 'Bangalore' });
  assert.deepEqual(blr.region.map(p => [p.name, p.here]), [['Mysore', false], ['Bangalore', true]]);
  assert.equal(fromCore(feed, { city: 'Mysuru', state: 'Karnataka' }).found.petrol, 110.44);
  assert.equal(fromCore(feed, { city: 'Vijayapura', state: 'Karnataka' }).found.where, 'Karnataka as a whole');
  assert.equal(fromCore(feed, { city: 'Imphal', state: 'Manipur' }).found, undefined);
  assert.equal(cngFor({ city: 'Bengaluru', district: 'Bangalore', state: 'Karnataka' }).seller, 'GAIL Gas Limited');
  assert.equal(cngFor({ city: 'Bengaluru', state: 'Kerala' }), null);
  const near = (await stations({ lat: 12.9254, lon: 77.6314 }, 5, '')).stations;
  assert.ok(near.length > 20 && near.every((s, i) => s.km <= 5 && (!i || near[i - 1].km <= s.km)));
  assert.deepEqual(parseCng('<table><tr><th>GA ID</th><th>Name of CGD Entity</th><th>GA Name</th><th>District</th><th>State/ UT</th><th>Last Price Revision Date</th><th>Retail Selling Price (Rs./kg)</th></tr><tr><td>1</td><td>A &amp; B</td><td>Kota</td><td>Kota District</td><td>Rajasthan</td><td>28/05/2026</td><td>100</td></tr></table>'),
    [{ seller: 'A & B', area: 'Kota', district: 'Kota District', state: 'Rajasthan', since: '28/05/2026', price: 100 }]);
});

test('litres that no tank holds are explained', async () => {
  await assert.rejects(api.fill({ fuel: 'petrol', mode: 'quantity', amount: '5000', price: '95', eff: '15' }), /5000 litres, more than any car's tank holds. If you meant ₹5000/);
  await assert.rejects(api.fill({ fuel: 'petrol', mode: 'rupees', amount: '500', tank: '500', price: '95', eff: '15' }), /tank of 500 litres is too big/);
});

test('stations, filters and Open Charge Map merge', () => {
  const fuel = parseStations(json('./samples/overpass-fuel-bengaluru.json'));
  const ev = parseStations(json('./samples/overpass-charging-delhi.json'));
  assert.equal(fuel.length, 3);
  assert.equal(ev.length, 3);
  const all = [...fuel, ...ev];
  assert.equal(filterStations(all, { type: 'fuel' }).length, 3);
  assert.equal(filterStations(all, { type: 'charger' }).length, 3);
  assert.equal(filterStations(all).length, 6);
  for (const s of all) assert.ok(filterStations(all, { brand: s.brand }).includes(s));
  assert.equal(filterStations([{ kind: 'fuel', cng: true, brand: 'x' }, ...fuel], { type: 'cng' }).length >= 1, true);
  assert.equal(brandOf('Indian Oil'), 'IndianOil');
  assert.equal(brandOf('HP Petrol Pump'), 'HPCL');
  const [c] = parseStations({ elements: [{ type: 'node', id: 1, lat: 28.6, lon: 77.2, tags: { amenity: 'charging_station', operator: 'Statiq', name: 'BPCL pump charger', 'socket:type2_combo': '2', 'socket:type2_combo:output': '60 kW' } }] });
  assert.equal(c.brand, 'Statiq');
  assert.deepEqual(c.connectors, [{ type: 'CCS2', count: 2, power: '60 kW' }]);
  const merged = mergeOcm([{ ...c, connectors: [], power: null }], [
    { ID: 7, AddressInfo: { Latitude: 28.6002, Longitude: 77.2 }, Connections: [{ ConnectionType: { Title: 'CCS' }, PowerKW: 30 }] },
    { ID: 8, AddressInfo: { Latitude: 28.61, Longitude: 77.2, Title: 'Far one' } },
  ]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].power, '30 kW');
  assert.deepEqual(nearby(merged, { lat: 28.6, lon: 77.2 }, 0.5).map(s => s.name), ['BPCL pump charger']);
});

test('IndianOil locator adds the missing pumps around Mukerian', async () => {
  const one = parseIocl(read('./samples/iocl_mukerian.html'));
  assert.equal(one.length, 2);
  assert.deepEqual([one[0].name, one[0].brand, one[0].district, one[0].state, one[0].pincode],
    ['Surjit Filling Station 291', 'IndianOil', 'Hoshiarpur', 'Punjab', '144211']);
  const calls = [];
  const get = async url => {
    calls.push(url);
    return read(url.includes('page=2') ? './samples/iocl_mukerian_page2.html' : './samples/iocl_mukerian.html');
  };
  const got = await ioclNear({ lat: 31.9504242, lon: 75.6205201 }, { get });
  assert.equal(got.length, 4);
  assert.equal(calls.length, 2);
  const merged = mergeIocl([{ id: 'node-x', kind: 'fuel', lat: got[0].lat, lon: got[0].lon, name: 'Fuel pump',
    brand: 'Not listed', from: 'OpenStreetMap', district: 'Hoshiarpur', state: 'Punjab' }], [got[0]]);
  assert.equal(merged.length, 1);
  assert.deepEqual([merged[0].id, merged[0].brand, merged[0].name, merged[0].from],
    ['node-x', 'IndianOil', 'Surjit Filling Station 291', 'OpenStreetMap and IndianOil locator']);
});

test('saved choices', () => {
  assert.deepEqual(readSaved('{bad', ['a'], ['c']), { v: '', cards: [], km: '' });
  assert.deepEqual(readSaved('{"v":"<img>","cards":["c","x"],"km":"-4"}', ['a'], ['c']), { v: '', cards: ['c'], km: '' });
  assert.deepEqual(readSaved('{"v":"a","cards":[],"km":"900"}', ['a'], ['c']), { v: 'a', cards: [], km: 900 });
});

test('an empty search widens until something useful turns up', async () => {
  const asked = [];
  const look = async r => { asked.push(r); return { stations: r >= 20 ? [{ kind: 'fuel' }] : r >= 10 ? [{ kind: 'charger' }] : [] }; };
  assert.equal((await widen(5, 'petrol', look)).radius, 20);
  assert.deepEqual(asked, [5, 10, 20]);
  assert.equal((await widen(5, 'electric', look)).radius, 10);
  assert.equal((await widen(20, 'petrol', async () => ({ stations: [] }))).radius, 60);
});

test('nearby districts skip far, private and wrongly placed pumps', async () => {
  const pump = (state, district, lat, brand = 'BPCL') => ({ kind: 'fuel', state, district, lat, lon: 75.6, brand, only: null });
  const all = [pump('Punjab', 'Hoshiarpur', 32), pump('Punjab', 'Kangra', 32.1), pump('Himachal Pradesh', 'Kangra', 32.2), pump('Himachal Pradesh', 'Kangra', 32.21),
    pump('Punjab', 'Moga', 34), pump('Punjab', 'Shell town', 32.05, 'Shell')];
  const seen = [];
  await nearbyDistricts({ lat: 31.95, lon: 75.6 }, 'petrol', { stations: all, prices: { core: async () => null, ppac: async () => null, gujGas: async () => null }, seen: list => seen.push(...list) });
  assert.deepEqual(seen.map(p => `${p.district}, ${p.state}`), ['Hoshiarpur, Punjab', 'Kangra, Himachal Pradesh']);
});
