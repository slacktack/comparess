// Miraj and MovieMax. Only these three read paths may ever be requested.
export const CHAINS = {
  miraj: { name: 'Miraj direct', home: 'https://mirajcinemas.com/', match: /^miraj\b/i },
  moviemax: { name: 'MovieMax direct', home: 'https://moviemax.co.in/', match: /^movie ?max\b/i },
};
const ALLOWED = [/^now-showing$/, /^session\/[A-Za-z0-9]+\/\d{4}-\d{2}-\d{2}$/, /^seat_layout\/\d+\/[A-Za-z0-9]+$/];

export function directUrl(chain, path) {
  if (!Object.hasOwn(CHAINS, chain) || !ALLOWED.some(r => r.test(path))) throw new Error(`Path not allowed: ${path}`);
  return `${CHAINS[chain].home}api/v1.0/webapp/${path}`;
}

export const chainOf = cinemaName => Object.keys(CHAINS).find(k => CHAINS[k].match.test(cinemaName)) ?? null;

const flat = s => String(s ?? '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/\b(2d|3d|4dx|imax)\b/g, ' ').replace(/[^a-z0-9]/g, '');
export const seatName = s => String(s ?? '').toLowerCase().replace(/\b(rows?|3d)\b/g, '').replace(/[^a-z0-9]/g, '');
const pin = s => String(s ?? '').match(/\b[1-9]\d{5}\b/)?.[0];

export function matchFilms(films, movie, show) {
  const threeD = /3d/i.test(show.format ?? '');
  return films.filter(f => flat(f.Film_strTitle) === flat(movie)
    && (!f.language_name || !show.language || f.language_name.toLowerCase() === show.language.toLowerCase())
    && /\b3d\b/i.test(f.Film_strTitle) === threeD);
}

// Same pincode (or same full name) and exactly one candidate, then the same start minute.
export function matchTiming(sessionData, cinema, show) {
  // The response repeats every cinema once per date tab, so keep one of each.
  const all = [...new Map((sessionData?.sessionsArr ?? []).flatMap(x => x.sessionDetails ?? []).map(c => [c.id, c])).values()];
  let found = all.filter(c => pin(c.address) && pin(c.address) === pin(cinema.address));
  if (!found.length) found = all.filter(c => flat(c.name) && flat(c.name) === flat(cinema.name));
  if (found.length !== 1) return null;
  const at = `${show.date} ${show.time}`;
  const timings = (found[0].timing ?? []).filter(t => String(t.time).startsWith(at));
  if (timings.length !== 1 || !/^\d+$/.test(String(timings[0].id))) return null;
  return { cinemaId: found[0].id, sessionId: String(timings[0].id), name: found[0].name, left: timings[0].seats_available_for_sale ?? null };
}

// Status codes as the cinema's own site draws them: 0 free; 1, 3, 5 booked; 10 no seat.
const STATUS = { 0: 'free', 1: 'sold', 3: 'sold', 5: 'sold', 10: 'gap' };
export const seatStatus = code => STATUS[String(code)] ?? 'unknown';

// Sections and rows stay in the order sent, which is how the cinema's site draws them top to bottom.
export function parseLayout(data) {
  const layout = data?.seatLayout?.result?.seats;
  if (!Array.isArray(layout?.area)) return null;
  const sections = layout.area.map(a => {
    const { Price_curTax1: t1, Price_curTax2: t2 } = a;
    return {
      label: String(a.strAreaDesc ?? 'Seats'), price: a.Price_curPrice > 0 ? a.Price_curPrice : null,
      tax: Number.isFinite(t1) && Number.isFinite(t2) && t1 + t2 > 0 ? t1 + t2 : null,
      rows: (a.rows ?? []).map((r, i, rows) => {
        let count = 0;
        // The site prints its own left-to-right count unless the cinema marks the stored number as fixed.
        const seats = (r.seats ?? []).map(x => {
          const n = x.strSeatNumber ? ++count : null;
          return { col: Number(x.strGridSeatNum), n: x.strSeatNumber && (x.staticStrSeatNumber || x.reverseSeat) ? String(x.strSeatNumber) : n && String(n), status: seatStatus(x.strSeatStatus) };
        }).filter(x => x.status !== 'gap' && Number.isFinite(x.col)).sort((x, y) => x.col - y.col);
        const skipped = i ? Number(r.intGridRowID) - Number(rows[i - 1].intGridRowID) - 1 : 0;
        return { name: String(r.strRowPhyID ?? ''), blank: skipped > 0 ? Math.min(skipped, 5) : 0, seats };
      }),
    };
  });
  const cols = sections.flatMap(s => s.rows.flatMap(r => r.seats.map(x => x.col)));
  if (!cols.length) return null;
  return { screen: layout.ScreenOnTop === true ? 'top' : 'bottom', min: Math.min(...cols), max: Math.max(...cols), sections };
}

// One section by name, or null when the name is missing or carries two prices.
export function findSection(sections, label) {
  const hits = sections.filter(s => seatName(s.label) === seatName(label) && s.price > 0);
  return hits.length && new Set(hits.map(s => s.price)).size === 1 ? hits[0] : null;
}
