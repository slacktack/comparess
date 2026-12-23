// The search as a query string, shared by the address bar and localStorage. Everything read back is checked.
const PICK = {
  screens: ['1', '2', '3', '4'], res: ['0', '480', '720', '1080', '2160'], ads: ['yes', 'no'],
  maxmonths: ['12', '3', '1'], network: ['', 'jio', 'airtel', 'vi', 'none'], tv: ['', 'yes'],
};
const NUMBER = { recharge: 10000, every: 400 };

export function readState(query, allowed) {
  const p = new URLSearchParams(String(query).slice(0, 3000));
  const list = (name, ok, max) => [...new Set((p.get(name) ?? '').split(',').filter(ok))].slice(0, max);
  const out = {
    services: list('services', v => allowed.services.includes(v), 24),
    sports: list('sports', v => allowed.competitions.includes(v), 24),
    titles: list('titles', v => /^[^,<>"]{2,200}$/.test(v), 24),
    card: allowed.cards.includes(p.get('card')) ? p.get('card') : '',
  };
  for (const [k, values] of Object.entries(PICK)) out[k] = values.includes(p.get(k)) ? p.get(k) : values[0];
  for (const [k, max] of Object.entries(NUMBER)) {
    const n = Number(p.get(k));
    out[k] = Number.isInteger(n) && n >= 1 && n <= max ? String(n) : '';
  }
  return out;
}

export function writeState(state) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(state)) {
    const text = Array.isArray(v) ? v.join(',') : v;
    if (text && text !== PICK[k]?.[0]) p.set(k, text);
  }
  return p.toString();
}
