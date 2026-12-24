import { readFileSync } from 'node:fs';
import { UserError } from '../shared/http.mjs';
import { locate } from '../shared/geo.mjs';
import { bill, percent, round } from '../shared/money.mjs';
import { stations, prices, priceBook, stationPrice, areaPrice, allStations, sells, today, PRIVATE, nearby } from './sources.mjs';
import { IOCL_PAGE, ioclNear, mergeIocl } from './iocl.mjs';
import { distanceKm } from '../shared/geo.mjs';
import { route, resample, corridor, thin, plan, bestTopUp, ROUTE_SOURCE } from './trip.mjs';
import { fillQuantity, compareCards, marginalCost, kwhFor, chargeEnergy, runningCosts, rankStations, brandCards } from './calc.mjs';

const data = name => JSON.parse(readFileSync(new URL(`./data/${name}.json`, import.meta.url)));
const { cards, surcharge_model: surchargeModel } = data('cards');
const tariffs = data('ev-tariffs');
const { vehicles } = data('vehicles');
const TARIFF_IDS = { 'BPCL eDrive flat, all India, promotional': ['bpcl', 'BPCL'], 'Jio-bp pulse Festive Max Pack subscription': ['jio-max', 'Jio-bp'], 'Jio-bp pulse Festive Lite Pack subscription': ['jio-lite', 'Jio-bp'] };
const publicTariffs = tariffs.public.map(t => { const [id, brand] = TARIFF_IDS[`${t.operator} ${t.plan}`]; return { id, brand, ...t }; });
const homePlans = tariffs.home.map(h => ({ id: h.state === 'Delhi' ? 'delhi' : 'mumbai', ...h }));

function num(p, key, label, { min = 0, max = 1e7, fallback } = {}) {
  const raw = String(p[key] ?? '').trim();
  if (!raw) {
    if (fallback !== undefined) return fallback;
    throw new UserError(`Enter ${label}.`);
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) throw new UserError(`${label[0].toUpperCase()}${label.slice(1)} must be a number from ${min} to ${max}.`);
  return n;
}
const pick = (value, allowed, label) => {
  if (!allowed.includes(value)) throw new UserError(`Choose ${label}.`);
  return value;
};

function vehicleOf(p) {
  if (p.v && p.v !== 'custom') {
    const found = vehicles.find(v => v.id === p.v);
    if (!found) throw new UserError('Choose a vehicle from the list.');
    return found;
  }
  return { id: 'custom', fuel: pick(p.fuel, ['petrol', 'diesel', 'cng', 'electric'], 'a fuel'), efficiency: null, tank: null, battery_kwh: null, range_km: null };
}

const MAX_TANK = 150;
function cardInputs(p) {
  const ids = cards.map(c => c.id);
  const used = Object.fromEntries(ids.filter(id => p[`used_${id}`]).map(id => {
    const [waiver, reward, spend] = String(p[`used_${id}`]).split(',').map(x => num({ x }, 'x', 'the amount already used', { max: 1e6, fallback: 0 }));
    return [id, { waiver, reward, spend }];
  }));
  return {
    used, newCard: p.newcard === '1',
    rate: num(p, 'rate', 'the surcharge rate', { max: 5, fallback: surchargeModel.rate_percent }),
    gstRate: surchargeModel.gst_on_surcharge_percent,
    own: String(p.cards ?? '').split(',').filter(id => ids.includes(id)),
  };
}

function liquid(p, v) {
  const unit = v.fuel === 'cng' ? 'kg' : 'litres';
  const price = num(p, 'price', `the pump price per ${unit === 'kg' ? 'kg' : 'litre'}`, { min: 20, max: 500 });
  const efficiency = num(p, 'eff', `your mileage in km per ${unit === 'kg' ? 'kg' : 'litre'}`, { min: 1, max: 200, fallback: v.efficiency });
  // A quick card check at a pump needs no vehicle, only an amount and a price.
  if (efficiency == null && !(p.quick === '1' && (p.mode || 'rupees') !== 'full')) throw new UserError('Mileage for this vehicle is not published. Type the mileage you get.');
  const mode = pick(p.mode || 'rupees', ['rupees', 'quantity', 'full'], 'how much to fill');
  const tooMuch = (key, text) => { if (Number(p[key]) > MAX_TANK) throw new UserError(text); };
  tooMuch('tank', `A tank of ${p.tank} ${unit} is too big for a car or two-wheeler. Most cars hold 30 to 60 litres.`);
  if (mode === 'quantity') tooMuch('amount', `You entered ${p.amount} ${unit}, more than any car's tank holds. If you meant ₹${p.amount}, set "How much" to "Rupees".`);
  const tank = num(p, 'tank', `your tank size in ${unit}`, { min: 1, max: MAX_TANK, fallback: v.tank });
  const left = num(p, 'left', `the ${unit} already in the tank`, { max: MAX_TANK, fallback: 0 });
  if (mode === 'full' && tank == null) throw new UserError(`Tank size for this vehicle is not published. Type it in ${unit}.`);
  if (mode === 'full' && left >= tank) throw new UserError('The tank is already full.');
  const amount = mode === 'full' ? null : num(p, 'amount', mode === 'rupees' ? 'an amount in rupees' : `the ${unit} to fill`, { min: mode === 'rupees' ? 1 : 0.1, max: mode === 'rupees' ? 100000 : MAX_TANK });
  const fill = fillQuantity({ mode, amount, price, tank, left });
  const notes = ['A city price is not a pump price. Check the price on the pump.'];
  if (tank != null && fill.quantity > tank - left) notes.push(`This is more than the ${round(tank - left)} ${unit} your tank has room for.`);

  const compared = compareCards(cards, { amount: fill.amount, brand: p.brand || null, ...cardInputs(p) });
  const rangeKm = efficiency ? Math.round(fill.quantity * efficiency) : null;
  return { kind: 'liquid', unit, price, efficiency, ...fill, rangeKm, perKm: efficiency ? round(price / efficiency) : null, bill: bill([{ label: `${fill.quantity} ${unit} at ₹${price}`, amount: fill.amount }]), cards: compared, brand: p.brand || null, notes };
}

function electric(p, v) {
  const battery = num(p, 'battery', 'your battery size in kWh', { min: 0.5, max: 200, fallback: v.battery_kwh });
  const published = Array.isArray(v.range_km) ? v.range_km[0] : v.range_km;
  const range = num(p, 'range', 'the range you get on a full battery, in km', { min: 5, max: 1500, fallback: published });
  if (range == null) throw new UserError('Range for this vehicle is not published. Type the range you get on a full charge.');
  const loss = num(p, 'loss', 'the charging loss percentage', { max: 40, fallback: 10 });
  const mode = pick(p.mode || 'percent', ['percent', 'full', 'rupees', 'kwh'], 'how much to charge');
  const from = num(p, 'from', 'the battery level now', { max: 100, fallback: ['percent', 'full'].includes(mode) ? undefined : 0 });
  const to = mode === 'full' ? 100 : mode === 'percent' ? num(p, 'to', 'the battery level wanted', { max: 100 }) : null;
  if (to != null && to <= from) throw new UserError('The level wanted must be higher than the level now.');
  const amount = mode === 'rupees' ? num(p, 'amount', 'an amount in rupees', { min: 1, max: 100000 })
    : mode === 'kwh' ? num(p, 'amount', 'the kWh to buy', { min: 0.1, max: 1000 }) : null;
  const where = pick(p.where || 'home', ['home', 'public'], 'where you charge');
  const energyMode = mode === 'full' ? 'percent' : mode;
  const notes = [`Charging loss of ${loss}% is an assumption. You can change it.`, 'Claimed range is optimistic. Type the range you really get.'];
  let energy, lines, tariff = null, pack = null, source;

  if (where === 'public') {
    let rate, gstRate = 18;
    if (p.tariff && p.tariff !== 'custom') {
      tariff = publicTariffs.find(t => t.id === p.tariff);
      if (!tariff) throw new UserError('Choose a tariff from the list.');
      if (p.operator && p.operator !== tariff.brand) throw new UserError(`${tariff.operator} rates do not apply to ${p.operator} chargers. Type the rate shown on the charger.`);
      rate = tariff.rate_inr_per_kwh_excl_gst;
      gstRate = tariff.gst_percent;
      source = tariff;
    } else rate = num(p, 'custom', 'the rate per kWh before GST', { min: 1, max: 100 });
    energy = chargeEnergy({ mode: energyMode, battery, from, to, amount, loss, rate, gstRate });
    const cost = round(energy.billed * rate);
    lines = [{ label: `${round(energy.billed)} kWh at ₹${rate}`, amount: cost }, { label: `GST at ${gstRate}%`, amount: percent(cost, gstRate) }];
    notes.push('Session and idle fees are not published.');
    if (tariff?.pack_kwh) {
      const before = round(tariff.pack_kwh * rate);
      const total = round(before + percent(before, gstRate));
      pack = { kwh: tariff.pack_kwh, days: tariff.validity_days, total, perKwh: round(total / tariff.pack_kwh) };
      notes.push('This is a subscription pack, not pay-as-you-go. The bill shows only this session’s share of the pack.');
    }
  } else {
    const plan = homePlans.find(h => h.id === p.plan);
    if (plan) {
      const existing = num(p, 'units', 'the units your home already uses a month', { max: 100000 });
      const billed = mode === 'rupees' ? kwhFor(plan.slabs, existing, amount) : null;
      energy = billed == null ? chargeEnergy({ mode: energyMode, battery, from, to, amount, loss }) : { billed, added: billed / (1 + loss / 100) };
      lines = [{ label: `${round(energy.billed)} kWh on top of ${existing} units this month`, amount: marginalCost(plan.slabs, existing, energy.billed) }];
      source = plan;
      notes.push(`Leaves out ${plan.excludes}.`);
      if (plan.id === 'delhi') notes.push('The Delhi slabs are from the FY 2021-22 schedule. No newer official copy was reached.');
    } else {
      pick(p.plan || 'custom', ['custom'], 'a home plan');
      const rate = num(p, 'custom', 'your home rate per unit', { min: 0.5, max: 100 });
      energy = chargeEnergy({ mode: energyMode, battery, from, to, amount, loss, rate });
      lines = [{ label: `${round(energy.billed)} kWh at ₹${rate}`, amount: round(energy.billed * rate) }];
    }
  }
  if (energy.added > battery * (100 - from) / 100 + 0.005) notes.push('This is more than the battery has room for.');
  const total = bill(lines);
  const rangeKm = energy.added / battery * range;
  return {
    kind: 'ev', added: round(energy.added), billed: round(energy.billed), rangeKm: Math.round(rangeKm),
    rangeHighKm: Array.isArray(v.range_km) && !p.range ? Math.round(energy.added / battery * v.range_km[1]) : null,
    rangeType: p.range ? 'your own figure' : v.range_type, perKm: rangeKm ? round(total.total / rangeKm) : null,
    bill: total, pack, notes, source: source ? { source_url: source.source_url, checked_on: source.checked_on, basis: source.basis } : null,
  };
}

function running(p) {
  const km = num(p, 'km', 'the km you drive a month', { min: 1, max: 100000 });
  const opt = (key, label, max = 500) => num(p, key, label, { min: 0.1, max, fallback: null });
  const loss = num(p, 'loss', 'the charging loss percentage', { max: 40, fallback: 10 });
  const kmPerKwh = opt('e_ev', 'the EV km per kWh', 100);
  const home = opt('p_home', 'the home rate per unit', 100), pub = opt('p_public', 'the public rate before GST', 100);
  const factor = 1 + loss / 100;
  const rows = ['petrol', 'diesel', 'cng'].map(f => ({ id: f, name: { petrol: 'Petrol', diesel: 'Diesel', cng: 'CNG' }[f], price: opt(`p_${f}`, `the ${f} price`), efficiency: opt(`e_${f}`, `the ${f} mileage`, 200) }));
  rows.push({ id: 'home', name: 'EV charged at home', price: home && home * factor, efficiency: kmPerKwh },
    { id: 'public', name: 'EV charged in public, with 18% GST', price: pub && pub * 1.18 * factor, efficiency: kmPerKwh });
  return { km, rows: runningCosts(km, rows) };
}

const placeOf = s => ({ state: s.state, district: s.district, city: s.district });
function fuelOf(p) {
  if (p.v && p.v !== 'custom') return vehicleOf(p);
  return vehicleOf({ ...p, v: 'custom', fuel: p.fuel || 'petrol' });
}

// Puts a price on every pump and works out what this fill costs at each.
async function priceStations(found, p, you) {
  const v = fuelOf(p), fuel = v.fuel;
  // LPG outlets sell neither fuel, and CNG outlets no petrol or diesel.
  const list = found.filter(s => s.kind !== 'fuel' || (s.only !== 'lpg' && (fuel === 'cng' || s.only !== 'cng')));
  if (fuel === 'electric') return { stations: list, fuel, cheapest: null, close: false, unavailable: [], notes: [] };
  const notes = [];
  const eff = num(p, 'eff', 'your mileage', { min: 1, max: 200, fallback: v.efficiency });
  const tank = num(p, 'tank', 'your tank size', { min: 1, max: MAX_TANK, fallback: v.tank });
  const left = num(p, 'left', 'the fuel already in the tank', { max: MAX_TANK, fallback: 0 });
  let mode = pick(p.mode || 'rupees', ['rupees', 'quantity', 'full'], 'how much to fill');
  if (mode === 'full' && (tank == null || left >= tank)) { mode = 'rupees'; notes.push('There is no tank size to fill up to, so pumps are compared on ₹2,000.'); }
  const amount = mode === 'full' ? null : num(mode === p.mode || !p.mode ? p : {}, 'amount', 'how much to fill', { min: 0.1, max: 100000, fallback: 2000 });
  if (mode === 'quantity' && amount > MAX_TANK) throw new UserError(`${amount} is more than any car's tank holds. If you meant ₹${amount}, set "How much" to "Rupees".`);
  if (!eff) notes.push('Without your mileage, the fuel used to reach a pump is not counted.');
  const book = await priceBook(list.filter(s => s.kind === 'fuel').map(placeOf));
  const priced = list.map(s => (s.kind !== 'fuel' ? s : { ...s, price: sells(s, fuel) ? stationPrice(s, fuel, book) : { price: null, kind: 'unknown', label: 'Not marked as selling CNG.' } }));
  const inputs = cardInputs(p);
  const ranked = rankStations(priced, { cards, mode, amount, tank, left, eff, ...inputs });
  const best = ranked.stations.find(s => s.id === ranked.cheapest);
  const spend = best?.cost.amount ?? 2000;
  return {
    ...ranked, fuel, unavailable: book.unavailable, notes, eff: eff ?? null,
    brandCards: brandCards(cards, { amount: spend, ...inputs }),
    elsewhere: best && you ? await cheaperNearby(you, fuel, best, eff) : null,
  };
}

// A cheaper district close by, and whether the drive there and back eats the saving.
export async function cheaperNearby(you, fuel, best, eff, deps = {}) {
  const near = (deps.stations ?? allStations()).filter(s => Math.abs(s.lat - you.lat) < 0.55 && Math.abs(s.lon - you.lon) < 0.6 && sells(s, fuel) && !PRIVATE.includes(s.brand) && s.brand !== 'Not listed');
  const book = await priceBook(near.map(placeOf), deps.prices);
  const price = new Map(), here = best.price.price;
  let found = null;
  for (const s of near) {
    const key = `${s.state}|${s.district}`;
    if (!price.has(key)) price.set(key, stationPrice(s, fuel, book));
    const at = price.get(key);
    if (!at.price || at.price > here - 0.5) continue;
    const km = distanceKm(you, s);
    if (km > 50) continue;
    const detour = eff ? 2 * km / eff * at.price : null;
    const saving = round(best.cost.quantity * (here - at.price) - (detour == null ? 0 : detour - (best.cost.detour ?? 0)));
    if (!found || saving > found.saving) found = { district: s.district, state: s.state, price: at.price, km: round(km), saving, counted: detour != null, name: s.name };
  }
  return found;
}

// Pump prices in the districts around you, across state borders too, with the nearest pump in each.
export async function nearbyDistricts(you, fuel, deps = {}) {
  if (fuel === 'electric') return [];
  const nearest = new Map(), size = new Map(), all = deps.stations ?? allStations();
  for (const s of all) size.set(`${s.state}|${s.district}`, (size.get(`${s.state}|${s.district}`) ?? 0) + 1);
  for (const s of all) {
    if (Math.abs(s.lat - you.lat) > 0.95 || Math.abs(s.lon - you.lon) > 1.05 || !s.district || s.kind !== 'fuel' || PRIVATE.includes(s.brand) || !sells(s, fuel)) continue;
    const key = `${s.state}|${s.district}`, km = round(distanceKm(you, s));
    if (km <= 100 && !(nearest.get(key)?.km <= km)) nearest.set(key, { s, km });
  }
  // A pump on a state border can carry the wrong state, so each district keeps the state most of its pumps are in.
  const main = ({ s }) => ![...size].some(([k, n]) => k.endsWith(`|${s.district}`) && nearest.has(k) && n > size.get(`${s.state}|${s.district}`));
  const close = [...nearest.values()].filter(main).sort((a, b) => a.km - b.km).slice(0, 8);
  deps.seen?.(close.map(x => x.s));
  const book = await priceBook(close.map(x => placeOf(x.s)), deps.prices);
  return close.map(({ s, km }) => ({ district: s.district, state: s.state, km, ...stationPrice(s, fuel, book) }))
    .filter(x => x.price && x.kind === 'area').sort((a, b) => a.price - b.price || a.km - b.km);
}

const useful = (s, fuel) => (fuel === 'electric' ? s.kind === 'charger' : fuel === 'cng' ? s.cng : s.kind === 'fuel' && !s.only);
export const widen = async (asked, fuel, look) => {
  let found, radius;
  for (radius of [asked, 10, 20, 40, 60].filter((r, i) => !i || r > asked)) {
    found = await look(radius);
    if (found.stations.some(s => useful(s, fuel))) return { found, radius };
  }
  return { found, radius };
};

async function near(p) {
  const asked = num(p, 'radius', 'a radius in km', { min: 1, max: 20, fallback: 5 });
  const place = await locate(p.q);
  const fuel = fuelOf(p).fuel;
  const iocl = fuel === 'electric' ? { stations: [] } : await ioclNear(place).then(stations => ({ stations }), error => ({ error }));
  const look = async r => {
    const found = await stations(place, r);
    return { ...found, stations: nearby(mergeIocl(found.stations, iocl.stations ?? []), place, r) };
  };
  const [w, c, d] = await Promise.allSettled([widen(asked, fuel, look), prices(place), nearbyDistricts(place, fuel)]);
  const radius = w.value?.radius ?? asked, s = w.status === 'fulfilled' ? { status: w.status, value: w.value.found } : w;
  if (s.status === 'rejected' && s.reason instanceof UserError && c.status === 'rejected') throw s.reason;
  const found = s.status === 'fulfilled' ? s.value : { stations: [], unavailable: [{ name: 'Station search', reason: s.reason.message, url: 'https://www.openstreetmap.org' }], ocm: false };
  const priced = c.status === 'fulfilled' ? c.value : { prices: {}, unavailable: [{ name: 'Fuel prices', reason: c.reason.message, url: null }] };
  const ranked = await priceStations(found.stations, p, place);
  const extra = iocl.error ? [{ name: 'IndianOil station locator', reason: iocl.error.message, url: IOCL_PAGE }] : [];
  const notes = [`Distances are straight lines, not road distances. Stations are from OpenStreetMap${found.asOf ? `, copied ${found.asOf}` : ''}${iocl.stations?.length ? " and IndianOil's locator" : ''}, so a new one may be missing.`, ...ranked.notes];
  const unavailable = [...found.unavailable, ...extra, ...priced.unavailable, ...ranked.unavailable.filter(u => !priced.unavailable.some(x => x.name === u.name))];
  return { place, radius, asked, districts: d.value ?? [], stations: ranked.stations, fuel: ranked.fuel, cheapest: ranked.cheapest, close: ranked.close, eff: ranked.eff, brandCards: ranked.brandCards ?? [], elsewhere: ranked.elsewhere ?? null, prices: priced.prices, region: priced.region ?? null, unavailable, notes, checked_on: today() };
}

const STOP_COST = 10;
const LEAVES_OUT = ['Traffic', 'Tolls', 'Price changes during the trip', 'Card discounts', 'The real road to and from each pump, taken as twice the straight distance from your route'];

export async function trip(p, deps = {}) {
  const v = vehicleOf(p);
  if (v.fuel === 'electric') throw new UserError('Trip planning covers petrol, diesel and CNG. Electric trips are not covered yet.');
  const unit = v.fuel === 'cng' ? 'kg' : 'litres';
  const eff = num(p, 'eff', `your mileage in km per ${unit === 'kg' ? 'kg' : 'litre'}`, { min: 1, max: 200, fallback: v.efficiency });
  if (eff == null) throw new UserError('Mileage for this vehicle is not published. Type the mileage you get.');
  const tank = num(p, 'tank', `your tank size in ${unit}`, { min: 1, max: MAX_TANK, fallback: v.tank });
  if (tank == null) throw new UserError(`Tank size for this vehicle is not published. Type it in ${unit}.`);
  const left = num(p, 'left', `the ${unit} in the tank now`, { max: MAX_TANK });
  const reserve = num(p, 'reserve', `the reserve to keep in ${unit}`, { max: MAX_TANK, fallback: round(tank / 10) });
  const budget = num(p, 'budget', 'the top-up limit in rupees', { min: 1, max: 100000, fallback: null });
  if (left > tank) throw new UserError(`The tank holds ${tank} ${unit}, so it cannot have ${left} in it.`);
  if (reserve >= tank) throw new UserError('The reserve must be smaller than the tank.');
  if (left < reserve) throw new UserError(`You have less than your ${reserve} ${unit} reserve. Fill up first, or lower the reserve.`);
  if (!String(p.from ?? '').trim() || !String(p.to ?? '').trim()) throw new UserError('Enter where you start and where you are going.');

  const find = deps.locate ?? locate;
  const from = await find(p.from), to = await find(p.to);
  if (from.lat == null || to.lat == null) throw new UserError('That pincode has no map position. Try an address.');
  const road = await route(from, to, deps.fetchJSON);
  const points = resample(road.line), scale = road.km / (points.at(-1).at || 1);
  for (const point of points) point.at *= scale;
  const along = corridor(points, (deps.stations ?? allStations()).filter(s => sells(s, v.fuel)));
  const book = await priceBook([placeOf(from), from, ...along.map(placeOf)], deps.prices);
  const priced = along.map(s => ({ ...s, info: stationPrice(s, v.fuel, book) }));
  const usable = priced.filter(s => s.info.kind === 'area').map(s => ({ ...s, price: s.info.price }));
  const stops = thin(usable, road.km);
  const inputs = { km: road.km, left, tank, reserve, eff, stops };
  let best = plan({ ...inputs, stopCost: STOP_COST });
  if (best && budget != null && best.spend > budget) best = plan(inputs);
  if (!best) {
    const range = (tank - reserve) * eff;
    let reach = (left - reserve) * eff;
    for (const s of usable) if (s.at + s.off <= reach) reach = Math.max(reach, s.at - s.off + range);
    throw new UserError(`No plan keeps your reserve: the fuel runs short near km ${Math.round(reach)} of ${Math.round(road.km)}, with no priced pump in reach.`);
  }
  if (budget != null && best.spend > budget) throw new UserError(`₹${budget} is not enough. The cheapest plan that keeps your reserve costs ₹${Math.ceil(best.spend)}.`);

  const step = (s, litres) => ({ id: s.id, name: s.name, brand: s.brand, district: s.district, state: s.state, lat: s.lat, lon: s.lon, label: s.info.label, price: s.price, litres: round(litres), rupees: round(litres * s.price), at: Math.round(s.at), off: round(s.off) });
  const steps = best.buys.map(b => step(stops[b.stop], b.litres));
  const spend = round(steps.reduce((sum, s) => sum + s.rupees, 0));
  const startPrice = areaPrice(from, v.fuel, book).price ?? usable[0]?.price ?? null;
  const need = round(Math.max(0, road.km / eff + reserve - left));
  const dearest = usable.reduce((a, s) => (!a || s.price > a.price ? s : a), null);
  const against = price => ({ price, rupees: round(need * price), saving: round(need * price - spend) });
  const optional = !steps.length && budget != null ? bestTopUp({ ...inputs, budget }) : null;
  const top = optional && step(stops[optional.stop], optional.litres);
  const skipped = priced.length - usable.length;
  const every = Math.max(5, Math.ceil(points.length / 1500));
  return {
    from: { label: from.label, lat: from.lat, lon: from.lon }, to: { label: to.label, lat: to.lat, lon: to.lon },
    km: Math.round(road.km), minutes: road.minutes, unit, eff, tank, left, reserve, budget,
    steps, spend, arrive: round(best.arrive), need,
    start: need && startPrice ? { ...against(startPrice), fits: need <= tank - left } : null,
    dearest: need && dearest ? { ...against(dearest.price), district: dearest.district } : null,
    topUp: top ? { ...top, saving: startPrice ? round(top.litres * (startPrice - top.price) - 2 * top.off / eff * top.price) : null } : null,
    considered: usable.length, skipped,
    notes: [
      steps.length ? 'Prices are town or district figures unless a step names the brand. The pump may differ.' : `You have enough fuel to arrive with ${round(best.arrive)} ${unit}. No stop is needed.`,
      ...(skipped ? [`${skipped} pumps on the way were left out because no price is known for them, mostly ${PRIVATE.join(', ')}.`] : []),
      ...(v.fuel === 'cng' ? ['Only pumps OpenStreetMap marks as selling CNG are used. Many are unmarked.'] : []),
    ],
    leavesOut: LEAVES_OUT,
    line: points.filter((_, i) => i % every === 0 || i === points.length - 1).map(x => [Number(x.lon.toFixed(5)), Number(x.lat.toFixed(5))]),
    route_source: { source_url: ROUTE_SOURCE, checked_on: today(), basis: 'live' },
    unavailable: book.unavailable,
  };
}

export default {
  near,
  trip: p => trip(p),
  options: async () => ({
    vehicles, surchargeRate: surchargeModel.rate_percent,
    cards: cards.map(c => ({ id: c.id, name: c.name, brand: c.fuel_brand, firstMonths: Boolean(c.reward.cap_points_first_6_months), spendCap: c.reward.max_eligible_spend_inr_per_month != null, waiverCap: c.surcharge_waiver?.cap_inr_per_cycle != null, rewardUnit: c.reward.percent_cashback != null ? 'rupees' : 'points' })),
    tariffs: publicTariffs.map(t => ({ id: t.id, brand: t.brand, name: `${t.operator}, ${t.plan}`, rate: t.rate_inr_per_kwh_excl_gst })),
    homePlans: homePlans.map(h => ({ id: h.id, name: h.licensee })),
  }),
  fill: async p => {
    const v = vehicleOf(p);
    return v.fuel === 'electric' ? electric(p, v) : liquid(p, v);
  },
  running: async p => running(p),
};
