export const filterStations = (list, { type = 'all', brand = '' } = {}) => list.filter(s =>
  (type === 'all' || (type === 'cng' ? s.cng : s.kind === type)) && (!brand || s.brand === brand));

// Only a state-run price at a known brand can be called cheapest.
export const rankable = s => Boolean(s.cost) && s.price?.kind === 'area' && s.brand !== 'Not listed';
const perUnit = s => (rankable(s) ? s.cost.perUnit : Infinity);
export const orderStations = (list, order) => [...list].sort((a, b) =>
  (order === 'cheap' ? perUnit(a) - perUnit(b) || 0 : 0) || a.km - b.km);

// The cheapest pump in a list, and whether the next one is within Rs 5 on this fill.
export function verdict(list) {
  const [best, next] = orderStations(list.filter(rankable), 'cheap');
  return { best: best ?? null, close: Boolean(next) && (next.cost.perUnit - best.cost.perUnit) * best.cost.quantity < 5 };
}

// State-run pumps grouped by price, private brands on their own, everything else last.
export function groupStations(list) {
  const groups = new Map(), own = [], other = [];
  for (const s of list) {
    if (s.kind === 'fuel' && s.price?.kind === 'area') {
      if (!groups.has(s.price.price)) groups.set(s.price.price, { price: s.price.price, rows: [] });
      groups.get(s.price.price).rows.push(s);
    } else if (s.kind === 'fuel' && ['Shell', 'Nayara', 'Jio-bp'].includes(s.brand)) own.push(s);
    else other.push(s);
  }
  const unknown = s => (s.brand === 'Not listed' ? 1 : 0);
  const area = [...groups.values()].map(g => {
    g.rows.sort((a, b) => unknown(a) - unknown(b) || (a.cost?.perUnit ?? Infinity) - (b.cost?.perUnit ?? Infinity) || a.km - b.km);
    return { ...g, brands: [...new Set(g.rows.map(s => s.brand).filter(b => b !== 'Not listed'))] };
  }).sort((a, b) => perUnit(a.rows[0]) - perUnit(b.rows[0]) || a.price - b.price);
  return { area, own: own.sort((a, b) => a.km - b.km), other: other.sort((a, b) => a.km - b.km) };
}

export const brandCounts = list => [...list.reduce((m, s) => m.set(s.brand, (m.get(s.brand) ?? 0) + 1), new Map())]
  .sort((a, b) => (a[0] === 'Not listed') - (b[0] === 'Not listed') || b[1] - a[1]);

// Pins name the brand where the price is the usual one, and show the price only where it differs.
export function pinText(s, usual) {
  if (s.kind !== 'fuel') return 'EV';
  const brand = s.brand === 'Not listed' ? 'Pump' : s.brand.slice(0, 14);
  if (!s.price?.price || s.price.price === usual) return brand;
  const price = `₹${s.price.price.toFixed(2)}`;
  return s.price.kind === 'area' ? price : `${brand} ${s.price.kind === 'estimate' ? '~' : ''}${price}`;
}

export function readSaved(raw, vehicleIds, cardIds) {
  let s;
  try { s = JSON.parse(raw); } catch { s = null; }
  const km = Number(s?.km);
  return {
    v: vehicleIds.includes(s?.v) ? s.v : '',
    cards: Array.isArray(s?.cards) ? s.cards.filter(id => cardIds.includes(id)) : [],
    km: km >= 1 && km <= 100000 ? km : '',
  };
}
