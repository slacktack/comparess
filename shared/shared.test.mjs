import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bill, percent, round } from './money.mjs';
import { parsePoint, distanceKm, suggest } from './geo.mjs';
import { createServer } from 'node:http';
import { fetchText } from './http.mjs';
import { SECURITY_HEADERS, server } from '../server.mjs';

test('money is exact to the paisa', () => {
  assert.equal(round(1.005), 1.01);
  assert.equal(round(-1.005), -1.01);
  assert.equal(percent(499, 18), 89.82);
  assert.equal(bill([{ label: 'a', amount: 0.1 }, { label: 'b', amount: 0.2 }]).total, 0.3);
  assert.throws(() => bill([{ label: 'x', amount: null }]));
});

test('coordinates', () => {
  assert.deepEqual(parsePoint('12.97, 77.59'), { lat: 12.97, lon: 77.59 });
  assert.equal(parsePoint('MG Road, Bengaluru'), null);
  assert.throws(() => parsePoint('51.5, -0.12'), /outside India/);
  assert.ok(Math.abs(distanceKm({ lat: 28.61, lon: 77.21 }, { lat: 19.08, lon: 72.88 }) - 1150) < 20);
});

test('server serves pages and refuses to leave its folders', async t => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const status = async p => (await fetch(base + p)).status;
  assert.equal(await status('/'), 200);
  assert.equal(await status('/shared/ui.css'), 200);
  assert.equal(await status('/shared/..%2fpackage.json'), 404);
  assert.equal(await status('/broadband/..%2fdata%2fplans.json'), 404);
  assert.equal(await status('/api/geo/constructor'), 404);
  assert.equal(await status('/api/geo/locate?q=1'), 400);
});

test('place suggestions come from the stored pincode list', () => {
  assert.equal(suggest('560034')[0].main, '560034');
  assert.ok(suggest('5600').length === 8 && suggest('5600').every(p => p.main.startsWith('5600')));
  assert.ok(suggest('korama').some(p => /^Koramangala, Bengaluru 560\d{3}$/.test(p.text)));
  assert.ok(suggest('koramangala bengaluru').length);
  assert.equal(suggest('Bangalore')[0].main, 'Bengaluru');
  assert.deepEqual(suggest('12.97, 77.59'), []);
  assert.deepEqual(suggest('a'), []);
});

test('a site that refuses is asked once, a site that fails is asked again', async t => {
  const asked = { 403: 0, 500: 0 };
  const site = createServer((req, res) => { const code = req.url.slice(1); asked[code]++; res.writeHead(+code).end(); });
  await new Promise(r => site.listen(0, '127.0.0.1', r));
  t.after(() => site.close());
  const base = `http://127.0.0.1:${site.address().port}`;
  for (const code of [403, 403, 500, 500]) await assert.rejects(fetchText(`${base}/${code}`), new RegExp(`answered ${code}`));
  assert.deepEqual(asked, { 403: 1, 500: 2 });
});

test('every response has the same security policy and pages carry no inline code', async t => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const path of ['/', '/tickets/', '/api/tickets/offers', '/shared/ui.css', '/shared/theme.js', '/shared/maplibre/maplibre-gl.js', '/shared/fonts/anek-latin.woff2']) {
    const res = await fetch(base + path);
    assert.equal(res.status, 200, path);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) assert.equal(res.headers.get(name), value, `${path} ${name}`);
  }
  for (const path of ['/', '/tickets/', '/broadband/', '/fuel/', '/insurance/', '/ott/', '/shared/credits.html']) {
    const html = await (await fetch(base + path)).text();
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), `inline script on ${path}`);
    assert.ok(!/<style\b/i.test(html), `inline style block on ${path}`);
    assert.ok(html.includes('<script src="/shared/theme.js"></script>'), `theme script on ${path}`);
  }
  const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  const global = vercel.headers.find(h => h.source === '/(.*)');
  const configured = Object.fromEntries(global.headers.map(({ key, value }) => [key.toLowerCase(), value]));
  assert.deepEqual(configured, SECURITY_HEADERS);
});
