import { fetchJSON, UserError } from '../shared/http.mjs';
import { distanceKm } from '../shared/geo.mjs';

export const OSRM = process.env.OSRM_URL ?? 'https://routing.openstreetmap.de/routed-car';
export const ROUTE_SOURCE = 'https://routing.openstreetmap.de/about.html';

// FOSSGIS asks for at most one request a second and a named user agent.
export async function route(from, to, get = fetchJSON) {
  const failed = 'The routing server did not give a road route, so no plan was made. Try again in a minute.';
  let json;
  try { json = await get(`${OSRM}/route/v1/driving/${from.lon},${from.lat};${to.lon},${to.lat}?overview=full&geometries=geojson`, { ttl: 86400, gap: 1100, timeout: 20000 }); }
  catch { throw new UserError(failed); }
  const best = json?.code === 'Ok' && json.routes?.[0];
  if (!best) throw new UserError(failed);
  return { km: best.distance / 1000, minutes: Math.round(best.duration / 60), line: best.geometry.coordinates };
}

// Points every `step` km along the line, each with its distance from the start.
export function resample(line, step = 0.2) {
  const out = [{ lon: line[0][0], lat: line[0][1], at: 0 }];
  let at = 0;
  for (let i = 1; i < line.length; i++) {
    const a = { lon: line[i - 1][0], lat: line[i - 1][1] }, b = { lon: line[i][0], lat: line[i][1] };
    const length = distanceKm(a, b), parts = Math.ceil(length / step);
    for (let k = 1; k <= parts; k++) {
      const next = at + length * k / parts;
      if (next - out.at(-1).at >= step * 0.99 || (i === line.length - 1 && k === parts)) out.push({ lon: a.lon + (b.lon - a.lon) * k / parts, lat: a.lat + (b.lat - a.lat) * k / parts, at: next });
    }
    at += length;
  }
  return out;
}

// Stations within `near` km of the road, and within `wide` km where none is near for `gap` km.
export function corridor(points, stations, { near = 1, wide = 5, gap = 30 } = {}) {
  const CELL = 0.05, grid = new Map(), key = (y, x) => `${y},${x}`;
  for (const p of points) {
    const k = key(Math.floor(p.lat / CELL), Math.floor(p.lon / CELL));
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(p);
  }
  const found = [];
  for (const s of stations) {
    const y = Math.floor(s.lat / CELL), x = Math.floor(s.lon / CELL);
    let off = Infinity, at = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) for (const p of grid.get(key(y + dy, x + dx)) ?? []) {
      const d = distanceKm(s, p);
      if (d < off) { off = d; at = p.at; }
    }
    if (off <= wide) found.push({ ...s, at, off });
  }
  found.sort((a, b) => a.at - b.at || a.off - b.off);
  const marks = [0, ...found.filter(s => s.off <= near).map(s => s.at), points.at(-1).at];
  const holes = marks.flatMap((m, i) => (i && m - marks[i - 1] > gap ? [[marks[i - 1], m]] : []));
  return found.filter(s => s.off <= near || holes.some(([a, b]) => s.at > a && s.at < b));
}

// shortcut: only the two cheapest in each stretch are planned with; raise `keep` if a plan looks off.
export function thin(stations, km, keep = 2) {
  const size = Math.max(5, km / 100), buckets = new Map();
  for (const s of stations) {
    const k = Math.floor(s.at / size);
    const all = [...(buckets.get(k) ?? []), s];
    // A pump of unknown brand is planned only where no named one is as cheap.
    const usable = all.filter(x => x.brand !== 'Not listed' || !all.some(y => y.brand !== 'Not listed' && y.price <= x.price));
    buckets.set(k, usable.sort((a, b) => a.price - b.price || a.off - b.off).slice(0, keep));
  }
  return [...buckets.values()].flat().sort((a, b) => a.at - b.at);
}

// Cheapest fuel for a fixed route. At each stop you fill up, or buy just enough to reach the next with the reserve.
// stops: [{ at, off, price }] sorted by `at`. Leaving the road and coming back burns fuel too.
export function plan({ km, left, tank, reserve, eff, stops, stopCost = 0 }) {
  const nodes = [{ at: 0, off: 0 }, ...stops, { at: km, off: 0 }], end = nodes.length - 1;
  const states = nodes.map(() => new Map()), eps = 1e-9;
  states[0].set(left, { arrive: left, score: 0, spend: 0 });
  for (let i = 0; i < end; i++) {
    const from = nodes[i];
    for (const state of states[i].values()) {
      for (let j = i + 1; j <= end; j++) {
        const to = nodes[j];
        if ((to.at - from.at) / eff > tank - reserve + eps) break;
        const use = (to.at - from.at + from.off + to.off) / eff;
        const leaving = i === 0 ? [left] : [tank, reserve + use];
        for (const level of leaving) {
          const bought = i === 0 ? 0 : level - state.arrive;
          const arrive = level - use;
          if (level > tank + eps || arrive < reserve - eps || (i && bought <= eps)) continue;
          const rupees = bought * (from.price ?? 0);
          const next = { arrive, score: state.score + rupees + (i ? stopCost : 0), spend: state.spend + rupees, prev: state, node: i, bought };
          const k = Math.round(arrive * 1e6), old = states[j].get(k);
          if (!old || next.score < old.score) states[j].set(k, next);
        }
      }
    }
  }
  let best = null;
  for (const state of states[end].values()) if (!best || state.score < best.score) best = state;
  if (!best) return null;
  const buys = [];
  for (let s = best; s.prev; s = s.prev) if (s.bought > eps) buys.unshift({ stop: s.node - 1, litres: s.bought });
  return { spend: best.spend, buys, arrive: best.arrive };
}

// With no fill needed, where an optional top-up of up to `budget` rupees costs least a litre.
export function bestTopUp({ left, tank, reserve, eff, stops, budget }) {
  let best = null;
  stops.forEach((s, stop) => {
    const arrive = left - (s.at + s.off) / eff;
    if (arrive < reserve) return;
    const litres = Math.min(budget / s.price, tank - arrive);
    if (litres < 1) return;
    const perUnit = s.price * (litres + 2 * s.off / eff) / litres;
    if (!best || perUnit < best.perUnit) best = { stop, litres, perUnit };
  });
  return best;
}
