// Pure helpers for the page: no DOM, so the tests import them directly.
export const time12 = hhmm => {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
};

export const lowest = areas => {
  const prices = areas.map(a => a.price).filter(p => p != null);
  return prices.length ? Math.min(...prices) : null;
};

const known = a => a.left != null && a.total > 0;
export const percentFull = areas => {
  if (!areas.length || !areas.every(known)) return null;
  const sum = key => areas.reduce((n, a) => n + a[key], 0);
  return Math.round(100 * (1 - sum('left') / sum('total')));
};
export const sectionView = areas => areas.map(a => ({ ...a, full: percentFull([a]) }));

// Usual place in the hall by section name, front to back.
const DEPTH = [[/recliner|royale|lounger|sofa|platinum|luxe|insignia/i, 5], [/prime plus|premium plus/i, 4], [/prime|premium|gold/i, 3], [/classic plus|executive|club/i, 2], [/classic|normal|silver|economy|standard/i, 1]];
export function fromScreen(areas) {
  const depth = areas.map(a => DEPTH.find(([name]) => name.test(a.label))?.[1] ?? null);
  const usual = depth.every(d => d != null);
  return { usual, list: usual ? areas.map((a, i) => [a, depth[i]]).sort((x, y) => x[1] - y[1]).map(([a]) => a) : areas };
}

export const BANDS = { '00:00-12:00': 'Before noon', '12:00-17:00': 'Noon to 5 pm', '17:00-21:00': '5 pm to 9 pm', '21:00-24:00': 'After 9 pm' };
const passes = {
  language: (s, v) => s.language === v,
  format: (s, v) => s.format === v,
  after: (s, v) => { const [from, to] = v.split('-'); return s.time >= from && s.time < to; },
};

export function filterCinemas(cinemas, filter) {
  const on = Object.entries(passes).filter(([k]) => filter[k]);
  const list = cinemas.map(c => ({ ...c, shows: c.shows.filter(s => on.every(([k, test]) => test(s, filter[k]))) })).filter(c => c.shows.length);
  if (filter.order !== 'cheap') return list;
  return list.sort((a, b) => (lowest(a.shows.flatMap(s => s.areas)) ?? Infinity) - (lowest(b.shows.flatMap(s => s.areas)) ?? Infinity));
}

// Only values that would change the list are offered.
export function filterOptions(cinemas) {
  const shows = cinemas.flatMap(c => c.shows);
  const narrows = (key, v) => { const n = shows.filter(s => passes[key](s, v)).length; return n > 0 && n < shows.length; };
  const values = (key, list) => list.filter(v => v && narrows(key, v));
  const options = {
    language: values('language', [...new Set(shows.map(s => s.language))]).map(v => [v, v]),
    format: values('format', [...new Set(shows.map(s => s.format))]).map(v => [v, v]),
    after: values('after', Object.keys(BANDS)).map(v => [v, BANDS[v]]),
    order: [],
  };
  const order = o => filterCinemas(cinemas, { order: o }).map(c => c.id).join();
  if (order('cheap') !== order('near')) options.order = [['cheap', 'Cheapest first']];
  return options;
}

// Seat rows in the order drawn, each tagged with its section and row index.
export const seatRows = map => map.sections.flatMap((section, s) => section.rows.map((row, r) => ({ ...row, section, s, r })).filter(row => row.seats.length));
export const seatId = (row, seat) => `${row.s}-${row.r}-${seat.col}`;
const depthFromScreen = (map, i, total) => (map.screen === 'top' ? i + 1 : total - i);

export function describe(map, ids) {
  const rows = seatRows(map), mid = (map.min + map.max) / 2, width = map.max - map.min || 1;
  const picked = rows.flatMap((row, i) => row.seats.filter(x => ids.includes(seatId(row, x))).map(seat => ({ row, seat, i })));
  const seats = picked.map(({ row, seat, i }) => {
    const off = (seat.col - mid) / width;
    const across = Math.abs(off) <= 0.1 ? 'in the middle' : `${Math.abs(off) <= 0.25 ? 'a little' : 'well'} to the ${off < 0 ? 'left' : 'right'}`;
    return { name: `${row.name}${seat.n}`, row: row.name, section: row.section.label, price: row.section.price,
      from_screen: depthFromScreen(map, i, rows.length), rows: rows.length, across };
  });
  const cols = picked.map(p => p.seat.col).sort((a, b) => a - b);
  const together = picked.length > 1 ? picked.every(p => p.i === picked[0].i) && cols.every((c, i) => !i || c === cols[i - 1] + 1) : null;
  return { seats, together };
}

// Free seats side by side, nearest the middle of a row that is about two thirds back from the screen.
export function bestSeats(map, count) {
  const rows = seatRows(map), mid = (map.min + map.max) / 2, width = map.max - map.min || 1;
  let best = null;
  rows.forEach((row, i) => {
    const depth = (depthFromScreen(map, i, rows.length) - 1) / (rows.length - 1 || 1);
    let run = [];
    for (const seat of row.seats) {
      if (seat.status !== 'free' || !row.section.price) { run = []; continue; }
      if (run.length && seat.col !== run.at(-1).col + 1) run = [];
      run.push(seat);
      if (run.length < count) continue;
      const block = run.slice(-count);
      const score = Math.abs(depth - 2 / 3) + Math.abs((block[0].col + block.at(-1).col) / 2 - mid) / width;
      if (!best || score < best.score - 1e-9) best = { score, ids: block.map(x => seatId(row, x)) };
    }
  });
  return best?.ids ?? null;
}
