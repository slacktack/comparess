const cache = new Map();
const nextSlot = new Map();
const UA = 'New-Compares/0.1 (local prototype)';

export class UserError extends Error {}

// shortcut: in-memory cache, cleared on overflow; move to disk if the app is ever hosted
export async function fetchText(url, { ttl = 600, timeout = 15000, gap = 0, method = 'GET', headers = {}, body } = {}) {
  const key = `${method} ${url} ${body ?? ''}`;
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;

  const value = (async () => {
    const host = new URL(url).host;
    const slot = Math.max(Date.now(), nextSlot.get(host) ?? 0);
    nextSlot.set(host, slot + gap);
    if (slot > Date.now()) await new Promise(r => setTimeout(r, slot - Date.now()));
    const res = await fetch(url, {
      method, body, headers: { 'user-agent': UA, ...headers }, signal: AbortSignal.timeout(timeout),
    });
    if (!res.ok) throw Object.assign(new Error(`${host} answered ${res.status}`), { refused: [401, 403, 429].includes(res.status) });
    return res.text();
  })();

  if (cache.size > 500) cache.clear();
  cache.set(key, { value, until: Date.now() + ttl * 1000 });
  // A site that refuses is left alone for ten minutes.
  value.catch(err => (err.refused ? cache.set(key, { value, until: Date.now() + 600000 }) : cache.delete(key)));
  return value;
}

export async function fetchJSON(url, opts) {
  return JSON.parse(await fetchText(url, opts));
}
