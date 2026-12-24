import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { locate, streets, suggest } from './shared/geo.mjs';
import { UserError } from './shared/http.mjs';

const ROOT = import.meta.dirname;
export const DEPARTMENTS = {
  broadband: 'BroadBand-compare',
  tickets: 'Ticket-compare',
  fuel: 'Fuel & EV charging compare',
  insurance: 'Insurance COmpare',
  ott: 'OTT-streaming-compare',
};
export const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg' };

const routes = { geo: { locate: ({ q }) => locate(q), suggest: ({ q }) => suggest(q), streets: ({ q }) => streets(q) } };
for (const [slug, folder] of Object.entries(DEPARTMENTS)) {
  const file = join(ROOT, folder, 'api.mjs');
  if (existsSync(file)) routes[slug] = (await import(pathToFileURL(file))).default;
}

// A host's shared cache may keep a city's listings, but never an answer for someone's exact spot.
const SHARED = new Set(['tickets/events', 'tickets/event', 'tickets/movies', 'tickets/cities']);
const exact = q => /-?\d+\.\d{2,}/.test(q ?? '');
function send(res, status, body, type = 'application/json', keep = false) {
  res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'x-content-type-options': 'nosniff', 'cache-control': keep ? 'public, max-age=0, s-maxage=900, stale-while-revalidate=3600' : 'no-store' });
  res.end(body);
}

async function api(res, url) {
  const [, , slug, name] = url.pathname.split('/');
  const table = Object.hasOwn(routes, slug) ? routes[slug] : null;
  if (!table || !Object.hasOwn(table, name)) return send(res, 404, JSON.stringify({ error: 'No such route' }));
  try {
    const data = await table[name](Object.fromEntries(url.searchParams));
    send(res, 200, JSON.stringify(data), 'application/json', SHARED.has(`${slug}/${name}`) && !exact(url.searchParams.get('q')) && !data.unavailable?.some(u => /in time|did not load/.test(u.reason)));
  } catch (err) {
    const user = err instanceof UserError;
    if (!user) console.error(`${slug}/${name}`, err);
    send(res, user ? 400 : 502, JSON.stringify({ error: user ? err.message : 'A data source did not answer. Try again in a minute.' }));
  }
}

async function page(res, url) {
  const [, first, ...rest] = decodeURIComponent(url.pathname).split('/');
  let base = join(ROOT, 'shared');
  let path = 'index.html';
  if (first === 'shared') path = rest.join('/');
  else if (Object.hasOwn(DEPARTMENTS, first)) {
    if (!rest.length) return res.writeHead(302, { location: `/${first}/` }).end();
    base = join(ROOT, DEPARTMENTS[first], 'public');
    path = rest.join('/') || 'index.html';
  } else if (first) return send(res, 404, 'Not found', 'text/plain');
  const file = resolve(base, path);
  if (!file.startsWith(base + sep) || !TYPES[extname(file)]) return send(res, 404, 'Not found', 'text/plain');
  try {
    send(res, 200, await readFile(file), TYPES[extname(file)]);
  } catch {
    send(res, 404, 'Not found', 'text/plain');
  }
}

export const server = createServer(async (req, res) => {
  try {
    if (req.method !== 'GET') return send(res, 405, '{"error":"GET only"}');
    if (req.url.length > 4000) return send(res, 414, '{"error":"Request too long"}');
    const url = new URL(req.url, 'http://localhost');
    await (url.pathname.startsWith('/api/') ? api(res, url) : page(res, url));
  } catch {
    if (!res.headersSent) send(res, 400, '{"error":"Bad request"}');
  }
});

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const port = Number(process.env.PORT ?? 4100);
  server.listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`));
}
