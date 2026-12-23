import { bill, round, percent } from '../shared/money.mjs';

const floor2 = n => Math.floor(n * 100 + 1e-7) / 100;
const units = (n, step) => Math.floor(n / step + 1e-9);

// Rupees, quantity or full tank. Quantity is litres or kg.
export function fillQuantity({ mode, amount, price, tank, left = 0 }) {
  if (mode === 'rupees') return { amount: round(amount), quantity: floor2(amount / price) };
  const quantity = mode === 'full' ? floor2(tank - left) : amount;
  return { amount: round(quantity * price), quantity };
}

// One card against one fill. `used` is what this month's caps have already taken.
export function applyCard(card, { amount, brand, rate = 1, gstRate = 18, used = {}, newCard = false }) {
  const matches = brand === card.fuel_brand;
  const surcharge = percent(amount, rate), gst = percent(surcharge, gstRate);
  const atPump = bill([{ label: 'Fuel', amount }, { label: `Surcharge at ${rate}%, estimated`, amount: surcharge }, { label: `GST at ${gstRate}% on the surcharge`, amount: gst }]);
  const notes = [];
  // Axis measures its limits on the amount with surcharge and GST.
  const settled = card.id === 'axis-indianoil' ? atPump.total : amount;
  const inBand = (rule, what) => {
    if (rule.min_txn_inr != null && settled < rule.min_txn_inr) return notes.push(`${what} needs a transaction of at least ₹${rule.min_txn_inr}`) && false;
    if (rule.max_txn_inr != null && settled > rule.max_txn_inr) return notes.push(`${what} stops above ₹${rule.max_txn_inr}`) && false;
    return true;
  };

  let waiver = 0;
  const w = card.surcharge_waiver;
  if (!w) notes.push('This card has no surcharge waiver');
  else if (/pumps$/.test(w.scope) && !matches) notes.push(`Waiver only at ${card.fuel_brand} pumps`);
  else if (inBand(w, 'Waiver')) {
    const left = w.cap_inr_per_cycle == null ? Infinity : Math.max(0, w.cap_inr_per_cycle - (used.waiver ?? 0));
    waiver = round(Math.min(percent(amount, w.percent), surcharge, left));
    if (left === 0) notes.push('This month’s waiver cap is used up');
    else if (waiver === left) notes.push(`Waiver stops at this month’s remaining ₹${left}`);
    if (w.cap_inr_per_cycle == null) notes.push('No waiver cap is stated');
  }

  const r = card.reward;
  let points = null, reward = 0;
  if (!matches) notes.push(`Reward only at ${card.fuel_brand} pumps`);
  else if (r.min_txn_inr == null && r.max_txn_inr == null || inBand(r, 'Reward')) {
    let spend = settled === amount ? amount : settled;
    if (r.max_eligible_spend_inr_per_month != null) {
      const left = Math.max(0, r.max_eligible_spend_inr_per_month - (used.spend ?? 0));
      if (spend > left) notes.push(`Only ₹${left} of this month’s eligible spend is left`);
      spend = Math.min(spend, left);
    }
    if (r.percent_cashback != null) {
      reward = round(Math.min(percent(amount, r.percent_cashback), Math.max(0, r.cap_inr_per_month - (used.reward ?? 0))));
      if (reward < percent(amount, r.percent_cashback)) notes.push('Cashback is cut by the monthly cap');
    } else {
      const earned = r.percent_points != null ? units(spend * r.percent_points, 100)
        : r.points_per_150 != null ? units(spend, 150) * r.points_per_150 : units(spend, 100) * r.points_per_100;
      const cap = newCard && r.cap_points_first_6_months ? r.cap_points_first_6_months : r.cap_points_per_month;
      points = cap == null ? earned : Math.min(earned, Math.max(0, cap - (used.reward ?? 0)));
      if (points < earned) notes.push('Points are cut by the monthly cap');
      if (r.point_value_inr == null) { reward = null; notes.push('Point value is not stated, so no rupee saving is counted'); }
      else reward = round(points * r.point_value_inr);
    }
  }

  const later = round(waiver + (reward ?? 0));
  const lines = [...atPump.lines];
  if (waiver) lines.push({ label: 'Surcharge waiver, comes back later', amount: -waiver });
  if (reward) lines.push({ label: points == null ? 'Cashback, comes back later' : `${points} reward points, come back later`, amount: -reward });
  return { atPump: atPump.total, waiver, reward, points, later, bill: bill(lines), notes, known: reward !== null };
}

// Cards whose saving is unknown are never ranked above a known one.
export function compareCards(cards, { own = [], used = {}, ...fill }) {
  const rows = cards.map(c => ({ id: c.id, name: c.name, brand: c.fuel_brand, fee: c.annual_fee_inr_excl_gst, mine: own.includes(c.id),
    source_url: c.source_url, checked_on: c.checked_on, basis: c.basis, caveat: [c.conflict, c.note].filter(Boolean).join(' '),
    ...applyCard(c, { ...fill, used: used[c.id] }) }));
  rows.push({ id: 'none', name: 'Cash, or a way of paying with no surcharge', mine: true, atPump: fill.amount, waiver: 0, reward: 0, points: null, later: 0,
    bill: bill([{ label: 'Fuel', amount: fill.amount }]), notes: [], known: true });
  rows.sort((a, b) => b.mine - a.mine || b.known - a.known || a.bill.total - b.bill.total);
  // With no card ticked, the winner is the cheapest of all.
  const best = rows.filter(r => r.known && (r.mine || !own.length)).sort((a, b) => a.bill.total - b.bill.total)[0];
  return { rows, best: best.id };
}

export function slabCost(slabs, kwh) {
  let from = 0, total = 0;
  for (const [upto, rate] of slabs) {
    const end = upto ?? Infinity;
    if (kwh > from) total += (Math.min(kwh, end) - from) * rate;
    from = end;
  }
  return round(total);
}
export const marginalCost = (slabs, existing, added) => round(slabCost(slabs, existing + added) - slabCost(slabs, existing));

// Units a rupee amount buys on top of what the home has already used.
export function kwhFor(slabs, existing, amount) {
  let from = 0, left = amount, kwh = 0;
  for (const [upto, rate] of slabs) {
    const end = upto ?? Infinity;
    const room = end - Math.max(from, existing);
    if (room > 0) {
      const take = Math.min(room, left / rate);
      kwh += take;
      left -= take * rate;
    }
    from = end;
  }
  return kwh;
}

// Battery kWh added by a session. Billed kWh includes the charging loss.
export function chargeEnergy({ mode, battery, from, to, amount, loss, rate, gstRate = 0 }) {
  const factor = 1 + loss / 100;
  if (mode === 'percent') { const added = battery * (to - from) / 100; return { added, billed: added * factor }; }
  const billed = mode === 'kwh' ? amount : amount / (rate * (1 + gstRate / 100));
  return { added: billed / factor, billed };
}

// Rupees per km for each way of running; unknown inputs go last.
export function runningCosts(km, rows) {
  return rows.map(r => {
    const known = r.price > 0 && r.efficiency > 0;
    const perKm = known ? r.price / r.efficiency : null;
    return { ...r, perKm: known ? Math.round(perKm * 1000) / 1000 : null, month: known ? round(km * perKm) : null };
  }).sort((a, b) => (a.month == null) - (b.month == null) || a.month - b.month);
}

// What each brand's best card gives back on this fill, from the cards held or else from all of them.
export function brandCards(cards, { own = [], amount, used, rate, gstRate, newCard }) {
  return [...new Set(cards.map(c => c.fuel_brand))].map(brand => {
    const held = cards.filter(c => own.includes(c.id));
    const rows = compareCards(held.length ? held : cards, { amount, brand, own: held.map(c => c.id), used, rate, gstRate, newCard }).rows.filter(r => r.id !== 'none' && r.known);
    const top = rows.reduce((a, r) => (!a || r.bill.total < a.bill.total ? r : a), null);
    const saving = top ? round(amount - top.bill.total) : 0;
    return saving > 0 ? { brand, card: top.name, saving, held: held.length > 0 } : null;
  }).filter(Boolean).sort((a, b) => b.saving - a.saving);
}

// Cheapest for this user: the fill, less their best card at that brand, plus fuel burnt going there and back.
export function rankStations(stations, { cards, own = [], mode, amount, tank, left = 0, eff, used, rate, gstRate, newCard }) {
  const mine = cards.filter(c => own.includes(c.id));
  const priced = stations.map(s => {
    if (!s.price?.price) return s;
    const price = s.price.price, fill = fillQuantity({ mode, amount, price, tank, left });
    // Rupees buy an unrounded quantity, or the cost a litre drifts above the pump price.
    const quantity = mode === 'rupees' ? amount / price : fill.quantity;
    const table = compareCards(mine, { amount: fill.amount, brand: s.brand, own, used, rate, gstRate, newCard });
    const best = table.rows.find(r => r.id === table.best);
    const detour = eff ? round(2 * s.km / eff * price) : null;
    const total = round(best.bill.total + (detour ?? 0));
    return { ...s, cost: { quantity: fill.quantity, amount: fill.amount, net: best.bill.total, saving: best.later, card: best.id, detour, total, perUnit: round(total / quantity) } };
  });
  // A reported or estimated price is never called cheapest, nor is a pump of unknown brand.
  const ranked = priced.filter(s => s.cost && s.price.kind !== 'reported' && s.price.kind !== 'estimate' && s.brand !== 'Not listed')
    .sort((a, b) => a.cost.perUnit - b.cost.perUnit || a.km - b.km);
  const [first, second] = ranked;
  return { stations: priced, cheapest: first?.id ?? null, close: Boolean(second) && (second.cost.perUnit - first.cost.perUnit) * first.cost.quantity < 5 };
}
