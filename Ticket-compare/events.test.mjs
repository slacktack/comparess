import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRoutes } from './api.mjs';
import { ShapeError } from './district.mjs';
import { districtEvent, districtList, eventImage, highapeEvent, highapeList, kindOf, merge, parseId, sameEvent } from './events.mjs';
import { UserError } from '../shared/http.mjs';

const read = f => readFileSync(new URL(`./samples/${f}`, import.meta.url), 'utf8');
const cityHtml = read('district_events_city.html');
const highapeHtml = read('highape_city.html');
const NOW = Date.parse('2026-12-24T12:00:00+05:30');

test('District city page: IST times, prices, far events dropped', () => {
  const list = districtList(cityHtml, 'music');
  const noche = list.find(e => e.name.startsWith('LA NOCHE'));
  assert.deepEqual([noche.starts, noche.hint, noche.listing.price_from, noche.listing.price_to], ['2026-12-31T20:00', 'music', 1499, null]);
  assert.ok(noche.image.startsWith('https://cdn.district.in/'));
  assert.equal(noche.lat, null);
  assert.equal(noche.listing.sold_out, null);
  assert.ok(list.every(e => !e.name.startsWith('Home Festival')));
  assert.equal(list.find(e => e.name.startsWith('MG ISL')).listing.sold_out, false);
  assert.throws(() => districtList('<html></html>'), ShapeError);
});

test('HighApe city page: elsewhere dropped, a closed "Free" listing has no price', () => {
  const list = highapeList(highapeHtml);
  const by = w => list.find(e => e.listing.url.includes(w))?.listing;
  assert.deepEqual([by('andaman')?.free ?? false, by('andaman')?.price_from ?? null], [false, null]);
  assert.deepEqual([by('lunch-with').free, by('lunch-with').price_from], [true, 0]);
  assert.deepEqual([by('tropika').price_from, by('tropika').price_to], [2499, null]);
  assert.throws(() => highapeList('<html></html>'), ShapeError);
});

test('event pages: District tiers and age, HighApe range and free entry', () => {
  const d = districtEvent(read('district_event.html'));
  assert.deepEqual([d.starts, d.price_from, d.price_to, d.age, d.duration], ['2027-01-03T19:30', 349, 8499, 'All ages', '2 Hours']);
  assert.deepEqual(d.tiers[0], { label: 'VIP A', price: 2499, sold_out: false });
  const h = highapeEvent(read('highape_event.html'));
  assert.deepEqual([h.price_from, h.price_to, h.tiers.length, h.sold_out], [1499, 120000, 1, false]);
  assert.match(h.fee_note, /internet handling fee/);
  const free = highapeEvent(read('highape_event_free.html'));
  assert.deepEqual([free.free, free.price_from, free.tiers[0].label], [true, 0, 'Free entry']);
  assert.throws(() => districtEvent('<html></html>'), ShapeError);
  assert.throws(() => highapeEvent('<html></html>'), ShapeError);
});

const ev = (name, platform, extra = {}) => ({ name, starts: '2026-12-31T20:00', venue: 'Vapour Pub', lat: 12.97, lon: 77.64, ...extra, listing: { platform, key: `${platform}~x` } });

test('merging is conservative', () => {
  const a = ev('The Gatsby Gala 2027 - Biggest Open Air Party', 'district');
  assert.ok(sameEvent(a, ev('The Gatsby Gala 2027 – Open Air NYE', 'highape')));
  assert.equal(merge([a, ev('The Gatsby Gala 2027', 'highape')])[0].listings.length, 2);
  for (const other of [{ starts: '2027-01-01T20:00' }, { starts: '2026-12-31T12:00' }, { starts: null }, { lat: 13.1, venue: 'Vapour Pub' }, { lat: null, venue: null }]) {
    assert.ok(!sameEvent(a, ev(a.name, 'highape', other)), JSON.stringify(other));
  }
  assert.ok(!sameEvent(ev("New Year's Eve 2027 - Lemon", 'district'), ev("New Year's Eve 2027 - Hippie", 'highape')));
  assert.equal(merge([a, ev(a.name, 'district')]).length, 2);
});

test('kinds and image hosts', () => {
  assert.deepEqual(['Standup Comedy Night', 'Pottery workshop', 'NYE Party', 'Sufi concert', 'Turf Club races', '6 Days Tour Package', 'Lunch'].map(t => kindOf(t)),
    ['comedy', 'workshop', 'nightlife', 'music', 'sport', 'other', 'other']);
  assert.ok(eventImage('https://highape.blr1.cdn.digitaloceanspaces.com/a.png'));
  for (const bad of ['http://cdn.district.in/a.jpg', 'https://evil.com/a.jpg', 'https://cdn.district.in/a.mp4', '', null]) assert.equal(eventImage(bad), null);
});

test('event ids only ever rebuild fixed URLs', () => {
  assert.deepEqual(parseId('district~some-show,highape~bangalore~some-show').map(p => p.url),
    ['https://www.district.in/events/some-show-buy-tickets', 'https://highape.com/bangalore/events/some-show']);
  for (const bad of ['', 'district~../x', 'district~a?b', 'district~a/b', 'highape~evil.com~abc', 'highape~abc', 'bms~abc', 'https://x.com', 'district~abc,district~def', 'district~abc,']) {
    assert.equal(parseId(bad), null, bad);
  }
});

const SITEMAP = '<loc>https://www.district.in/events/upcoming-events-in-bengaluru</loc><loc>https://www.district.in/events/music-in-bengaluru-book-tickets</loc>';
function routes({ broken } = {}) {
  const seen = [];
  const fetchText = async url => {
    seen.push(url);
    if (broken && url.includes(broken)) throw new Error('host answered 403');
    if (url.includes('sitemap-movies-city')) return read('district_city_sitemap.xml');
    if (url.includes('sitemap')) return SITEMAP;
    if (url === 'https://highape.com/bangalore') return highapeHtml;
    if (url.includes('highape.com')) return read('highape_event.html');
    return url.endsWith('-buy-tickets') ? read('district_event.html') : cityHtml;
  };
  return { seen, ...createRoutes({ fetchText, now: () => NOW, today: () => '2026-12-24', locate: async () => ({ city: 'Bengaluru', lat: 12.97, lon: 77.59 }) }) };
}

test('events: merged, sorted, past ones dropped, filtered by kind', async () => {
  const { events, seen } = routes();
  const out = await events({ q: '560001' });
  assert.equal(out.city, 'bengaluru');
  const noche = out.events.find(e => /noche/i.test(e.name));
  assert.deepEqual(noche.listings.map(l => l.platform).sort(), ['district', 'highape']);
  assert.match(noche.id, /^district~[^,]+,highape~bangalore~/);
  assert.ok(noche.km < 20 && noche.listings[0].source.checked_on);
  assert.deepEqual(out.events.map(e => e.starts), out.events.map(e => e.starts).sort());
  assert.equal(out.kinds.reduce((n, k) => n + k.count, 0), out.events.length);
  assert.ok(seen.every(u => !u.includes('?')));
  const comedy = await events({ city: 'bengaluru', kind: 'comedy' });
  assert.ok(comedy.events.length && comedy.events.every(e => e.kind === 'comedy') && comedy.point === null && comedy.events[0].km === null);
  const later = createRoutes({ fetchText: async u => (u.includes('highape.com') ? highapeHtml : u.includes('sitemap-movies-city') ? read('district_city_sitemap.xml') : u.includes('sitemap') ? SITEMAP : cityHtml), now: () => Date.parse('2027-02-01'), today: () => '2027-02-01' });
  assert.equal((await later.events({ city: 'bengaluru' })).events.length, 0);
  await assert.rejects(events({ city: 'bengaluru', kind: 'x' }), UserError);
  await assert.rejects(events({}), UserError);
});

test('one source down leaves the other', async () => {
  for (const [broken, name, left] of [['highape.com', 'HighApe', 'district'], ['district.in/events', 'District', 'highape'], ['sitemap', 'District', 'highape']]) {
    const out = await routes({ broken }).events({ city: 'bengaluru' });
    assert.ok(out.events.length && out.events.every(e => e.listings.every(l => l.platform === left)), broken);
    assert.ok(out.unavailable.some(u => u.name === name && /403/.test(u.reason)), broken);
  }
});

test('event detail: tiers from both sites, one down, bad ids', async () => {
  const id = 'district~abc,highape~bangalore~abc';
  const out = await routes().event({ id });
  assert.deepEqual([out.id, out.tickets.length, out.listings[0].price_from], [id, 2, 349]);
  assert.ok(out.about.length <= 160);
  const half = await routes({ broken: 'highape.com' }).event({ id });
  assert.deepEqual([half.tickets.length, half.unavailable[0].name], [1, 'HighApe']);
  await assert.rejects(routes().event({ id: 'district~../x' }), UserError);
});
