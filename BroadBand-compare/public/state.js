// What may be kept in the address bar and localStorage, validated on the way back in.
const RULES = {
  pin: /^[1-9]\d{5}$/, speed: /^(25|30|50|100|150|200|300|500|1000)$/, months: /^(1|3|6|12)$/,
  budget: /^([1-9]\d{0,4}|100000)$/, ott: /^yes$/, sort: /^(monthly|today|speed|permbps)$/,
};
export const FIELDS = ['speed', 'months', 'budget', 'ott', 'sort'];

export function clean(raw) {
  const out = {};
  for (const [key, rule] of Object.entries(RULES)) if (typeof raw?.[key] === 'string' && rule.test(raw[key])) out[key] = raw[key];
  const list = (value, max) => (Array.isArray(value) ? value.filter(v => typeof v === 'string' && v && v.length <= 200 && !v.includes('\n')).slice(0, max) : []);
  out.providers = list(raw?.providers, 20);
  out.picked = list(raw?.picked, 4);
  return out;
}

export function fromQuery(search) {
  const q = new URLSearchParams(search);
  if (!q.size) return null;
  return clean({ ...Object.fromEntries(q), providers: q.get('providers')?.split(',') ?? [], picked: q.getAll('picked') });
}

export function toQuery(state) {
  const s = clean(state), q = new URLSearchParams();
  for (const key of ['pin', ...FIELDS]) if (s[key] && !(key === 'sort' && s[key] === 'monthly')) q.set(key, s[key]);
  if (s.providers.length) q.set('providers', s.providers.join(','));
  for (const id of s.picked) q.append('picked', id);
  return q.toString();
}

// Smallest offered speed that covers everyone streaming at once.
export const speedFor = (people, mbps) => [25, 30, 50, 100, 150, 200, 300, 500, 1000].find(s => s >= people * mbps) ?? 1000;
