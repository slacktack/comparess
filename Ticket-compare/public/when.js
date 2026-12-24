// Dates are Indian local times without a zone, so they are compared as text.
const pad = n => String(n).padStart(2, '0');
export const dayOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const plus = (day, n) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() + n); return dayOf(d); };

export function range(when, today) {
  const weekday = new Date(`${today}T12:00:00`).getDay();
  if (when === 'today') return [today, today];
  if (when === 'tomorrow') return [plus(today, 1), plus(today, 1)];
  if (when === 'weekend') return weekday === 0 ? [today, today] : [plus(today, Math.max(0, 6 - weekday)), plus(today, 7 - weekday)];
  if (when === 'week') return [today, plus(today, 6)];
  return null;
}

export const cheapest = e => {
  const known = e.listings.filter(l => l.free || l.price_from != null).map(l => (l.free ? 0 : l.price_from));
  return known.length ? Math.min(...known) : null;
};
export function pickEvents(events, { kind = '', when = '', price = '', order = 'soon', text = '' }, today) {
  const days = range(when, today), words = text.trim().toLowerCase();
  const list = events.filter(e => {
    const first = e.starts?.slice(0, 10), last = e.ends?.slice(0, 10) ?? first, low = cheapest(e);
    if (kind && e.kind !== kind) return false;
    if (days && !(first && first <= days[1] && last >= days[0])) return false;
    if (price === 'free' && low !== 0) return false;
    if (Number(price) && !(low != null && low <= Number(price))) return false;
    return !words || `${e.name} ${e.venue ?? ''} ${e.area ?? ''}`.toLowerCase().includes(words);
  });
  const by = { cheap: e => cheapest(e) ?? Infinity, near: e => e.km ?? Infinity }[order];
  // Long runs that have already started come after what begins that day.
  if (!by) return list.map(e => [e, !e.starts ? '9' : e.starts.slice(0, 10) < today ? `${today}T99` : e.starts]).sort(([, a], [, b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([e]) => e);
  return list.map((e, i) => [e, i]).sort(([a, i], [b, j]) => (by(a) === by(b) ? i - j : by(a) - by(b))).map(([e]) => e);
}
