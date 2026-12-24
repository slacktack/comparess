import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRoutes } from './api.mjs';
import { pickEvents, range } from './public/when.js';
import { citySlugs, cityCentre, cityName, matchCity, movieList, movieShows, safeImage, ShapeError } from './district.mjs';
import { directUrl, findSection, matchFilms, matchTiming, chainOf, parseLayout, seatStatus } from './direct.mjs';
import { PVR_HOME, PVR_NAME, isPvrMovie, matchPvrFilm, matchPvrShow, parsePvrLayout, pvrChainOf, pvrCity, pvrDays, pvrHeaders, pvrMovieList, pvrSections, pvrShowKey, pvrUrl } from './pvrinox.mjs';
import { bestSeats, describe, filterCinemas, filterOptions, fromScreen, sectionView, seatRows, time12 } from './public/seats.js';
import { benefit, gstSplit, judge as judgeList, bestOffer as bestOfList, liveOffers, offerNames, quote as quoteItems } from './pricing.mjs';

const read = f => readFileSync(new URL(f, import.meta.url), 'utf8');
const json = f => JSON.parse(read(f));
const OFFERS = json('./data/offers.json').offers;
const offer = id => OFFERS.find(o => o.id === id);
const xml = read('./samples/district_city_sitemap.xml');
const listHtml = read('./samples/district_city_movies.html');
const movieHtml = read('./samples/district_movie_city.html');
const TODAY = '2026-12-23'; // a Wednesday
const many = ({ price, count, ...ctx }) => ({ ...ctx, prices: Array(count).fill(price) });
const judge = (o, ctx) => judgeList(o, many(ctx));
const bestOffer = (offers, ctx) => bestOfList(offers, many(ctx));
const quote = ({ price, count, ...ctx }) => quoteItems({ ...ctx, items: [{ label: 'seat', price, count }] });

test('city matching and movie list', () => {
  const slugs = citySlugs(xml);
  assert.equal(matchCity(slugs, ['Bangalore Urban']), 'bengaluru');
  assert.equal(matchCity(slugs, [null, 'Mysore District']), 'mysuru');
  assert.equal(matchCity(slugs, ['Delhi']), 'new-delhi');
  assert.equal(matchCity(slugs, ['Atlantis']), null);
  const movies = movieList(listHtml, 'mysuru');
  assert.ok(movies.every(m => m.url.includes('-movie-tickets-in-mysuru-MV') && !m.url.includes('?')));
  assert.equal(new Set(movies.map(m => m.id)).size, movies.length);
});

test('District show parsing and changed shapes', () => {
  const { cinemas } = movieShows(movieHtml);
  assert.equal(cinemas.length, 4);
  const lido = cinemas[0].shows[0];
  assert.deepEqual([lido.id, lido.date, lido.time, lido.areas[0].price], ['1020718-98563', TODAY, '22:30', 630]);
  for (const bad of ['<html></html>', '<script id="__NEXT_DATA__" type="application/json">{}</script>', '<script id="__NEXT_DATA__">nope</script>']) {
    assert.throws(() => movieShows(bad), ShapeError);
  }
  assert.throws(() => movieList('<html></html>', 'mysuru'), ShapeError);
  assert.throws(() => citySlugs('<urlset/>'), ShapeError);
});

test('GST split and the edges', () => {
  assert.deepEqual(gstSplit(105), { rate: 5, base: 100, gst: 5 });
  assert.deepEqual(gstSplit(99), { rate: 5, base: 94.29, gst: 4.71 });
  assert.equal(gstSplit(105.01), null);
  assert.equal(gstSplit(112), null);
  assert.equal(gstSplit(118), null);
  assert.deepEqual(gstSplit(118.01), { rate: 18, base: 100.01, gst: 18 });
  assert.deepEqual(gstSplit(250), { rate: 18, base: 211.86, gst: 38.14 });
});

const at = (platform, price, count, date = TODAY) => ({ platform, price, count, date, today: TODAY });

test('each offer type, worked by hand', () => {
  assert.equal(judge(offer('axis-myzone'), at('district', 630, 2)).saving, 200);
  assert.equal(judge(offer('axis-select'), at('district', 240, 3)).saving, 240);
  assert.match(judge(offer('axis-select'), at('district', 240, 1)).reason, /Needs 2/);
  assert.equal(judge(offer('icici-coral'), at('bookmyshow', 150, 2)).saving, 75);
  assert.equal(judge(offer('icici-coral'), at('bookmyshow', 600, 4)).saving, 100);
  assert.equal(judge(offer('kotak-pvrinox-discount'), at('pvrinox', 330, 2)).saving, 33);
  assert.equal(judge(offer('kotak-pvrinox-milestone'), at('pvrinox', 280, 3)).saving, 280);
  assert.equal(judge(offer('rbl-play-monthly'), at('bookmyshow', 180, 5)).saving, 360);
  assert.equal(judge(offer('sbi-elite'), at('bookmyshow', 400, 2)).saving, 500);
});

test('platform, day, expiry and hidden offers', () => {
  assert.match(judge(offer('axis-myzone'), at('miraj', 300, 2)).reason, /Only on District/);
  assert.match(judge(offer('hsbc-platinum'), at('district', 300, 2)).reason, /Only on Sat/);
  assert.equal(judge(offer('hsbc-platinum'), at('district', 300, 2, '2026-12-26')).saving, 250);
  assert.match(judge(offer('hsbc-platinum'), at('district', 300, 2, '2027-01-02')).reason, /Ends 2026-12-31/);
  assert.ok(!liveOffers(OFFERS, '2027-01-01').some(o => o.id.startsWith('hsbc')));
  assert.ok(!liveOffers(OFFERS, TODAY).some(o => o.type === 'flat_fnb'));
});

test('conflicting terms use the lower limit; one offer wins and the rest say why', () => {
  assert.equal(offer('icici-sapphiro').uses_per_month, 1);
  assert.deepEqual(offer('hsbc-liveplus').days, ['Sat']);
  const { best, rows } = bestOffer([offer('axis-myzone'), offer('idfc-first-select'), offer('sbi-elite')], at('district', 330, 2));
  assert.equal(best.offer.id, 'axis-myzone');
  assert.match(rows[1].reason, /Saves less/);
  assert.match(rows[2].reason, /Only on BookMyShow/);
});

test('unknown fee is never a final total; a typed fee makes it final', () => {
  const base = { price: 330, count: 2, offers: [offer('axis-myzone')], platform: 'district', date: TODAY, today: TODAY };
  const before = quote(base);
  assert.deepEqual([before.final, before.total_label, before.slip.total], [false, "Before the app's booking fee", 460]);
  assert.deepEqual([before.ticket_excl_gst, before.ticket_incl_gst], [559.32, 660]);
  const after = quote({ ...base, fee: 70.8 });
  assert.deepEqual([after.final, after.total_label, after.slip.total], [true, 'You pay', 530.8]);
  const odd = quote({ ...base, price: 110, offers: [] });
  assert.deepEqual([odd.ticket_excl_gst, odd.slip.total, odd.slip.lines.length], [null, 220, 1]);
});

test('direct chain paths are an allowlist', () => {
  assert.ok(directUrl('miraj', 'now-showing'));
  for (const p of ['cinemas', 'transaction/seats/set', 'session/x/2026-12-24/../../cinemas', 'seat_layout/1/a?x=1']) {
    assert.throws(() => directUrl('miraj', p), /not allowed/);
  }
});

test('PVR paths are an allowlist and headers match the public web client', () => {
  assert.ok(pvrUrl('v1/booking/content/city'));
  for (const p of ['v1/booking/content/cinemas', 'v1/booking/content/csessions', 'v1/booking/ticketing/transaction', 'v1/booking/ticketing/seatlayout/x', '../x']) {
    assert.throws(() => pvrUrl(p), /not allowed/);
  }
  const h = pvrHeaders('Bengaluru');
  assert.deepEqual([h.chain, h.platform, h.country, h.Authorization], ['PVR', 'WEBSITE', 'INDIA', 'Bearer']);
  assert.equal(pvrChainOf('PVR Directors Cut, Forum Rex Walk'), 'pvrinox');
  assert.equal(pvrChainOf('INOX Lido Mall'), 'pvrinox');
  assert.equal(pvrChainOf('Miraj Cinemas: TGN Lotus Elite'), null);
});

test('PVR city, film, screen and time matching', () => {
  assert.deepEqual(pvrCity(json('./samples/pvrinox_city.json')), { name: 'Bengaluru', lat: 12.915336, lon: 77.373046 });
  const search = json('./samples/pvrinox_search.json');
  assert.equal(matchPvrFilm(search, 'Avengers: Doomsday', { language: 'English', format: '3D' }), '35312');
  assert.equal(matchPvrFilm(search, 'Avengers: Doomsday', { language: 'Hindi', format: '3D' }), null);
  assert.equal(matchPvrFilm(search, 'King', { language: 'English', format: '3D' }), null);
  assert.equal(matchPvrFilm(search, 'King', { language: 'Hindi', format: '2D' }), '36353');
  const sessions = json('./samples/pvrinox_msessions.json');
  const cinema = { lat: 12.97263, lon: 77.606767 }, base = { date: '2026-12-23', time: '22:30', language: 'English', format: '3D' };
  assert.equal(matchPvrShow(sessions, cinema, { ...base, screen: 'AUDI 02' }).encrypted, 'token-audi-02');
  assert.equal(matchPvrShow(sessions, cinema, { ...base, screen: 'AUDI 09', format: 'ATMOS' }).encrypted, 'token-atmos');
  assert.equal(matchPvrShow(sessions, cinema, { ...base, screen: 'AUDI 09' }), null);
  assert.equal(matchPvrShow(sessions, cinema, { ...base, time: '21:00', screen: 'AUDI 04' }), null);
  assert.equal(matchPvrShow(sessions, { lat: 12.9, lon: 77.5 }, { ...base, screen: 'AUDI 02' }), null);
});

test('PVR seat layout: statuses, gaps, section labels, tax and screen on top', () => {
  const map = parsePvrLayout(json('./samples/pvrinox_seat_layout.json'));
  assert.equal(map.screen, 'top');
  assert.deepEqual([map.min, map.max], [2, 12]);
  assert.deepEqual(map.sections.map(s => [s.label, s.price, s.tax, s.fee, s.rows.length]), [
    ['RECLINER', 2000, 305.08, 81.42, 3], ['RECLINER PRIME', 2400, 366.1, 81.42, 2], ['RECLINER PRIME', 2400, 366.1, 81.42, 1],
  ]);
  const row = map.sections[0].rows[0];
  assert.deepEqual(row.seats.slice(0, 4).map(s => [s.col, s.n, s.status]), [[2, '1', 'free'], [3, '2', 'free'], [5, '3', 'free'], [6, '4', 'free']]);
  assert.equal(map.sections[0].rows[1].seats.find(s => s.n === '5').status, 'sold');
  assert.equal(findSection(map.sections, 'RECLINER ROWS').price, 2000);
  assert.equal(findSection(map.sections, '3D RECLINER PRIME ROWS').price, 2400);
  assert.equal(parsePvrLayout({}), null);
});

test('direct chain matching', () => {
  assert.equal(chainOf('Miraj Cinemas: TGN Lotus Elite'), 'miraj');
  assert.equal(chainOf('INOX Lido Mall'), null);
  for (const n of ['mirajcinemas', 'moviemax']) {
    const session = json(`./samples/${n}_session.json`).data;
    const c = session.sessionsArr[0].sessionDetails[0];
    const t = c.timing[0];
    const show = { date: t.time.slice(0, 10), time: t.time.slice(11, 16) };
    assert.equal(matchTiming(session, { name: c.name, address: c.address }, show).sessionId, String(t.id));
    const repeated = { sessionsArr: [...session.sessionsArr, ...session.sessionsArr] };
    assert.equal(matchTiming(repeated, { name: c.name, address: c.address }, show).sessionId, String(t.id));
    assert.equal(matchTiming(session, { name: 'Elsewhere', address: 'Delhi 110001' }, show), null);
  }
  const films = [{ Film_strTitle: 'King (Hindi)', language_name: 'Hindi' }, { Film_strTitle: '3D KING (HINDI)', language_name: 'Hindi' }];
  assert.equal(matchFilms(films, 'King', { language: 'Hindi', format: '2D' }).length, 1);
  assert.equal(matchFilms(films, 'King', { language: 'Tamil', format: '2D' }).length, 0);
});

const layoutOf = n => parseLayout(json(`./samples/${n}_seat_layout.json`).data);
const raw = (rows, extra = {}) => ({ seatLayout: { result: { seats: { ...extra, area: [{ strAreaDesc: 'GOLD', Price_curPrice: 200, rows }] } } } });
// Each string is a row: digits are status codes, "." is a gap.
const hallOf = (lines, extra) => parseLayout(raw(lines.map((line, i) => ({ intGridRowID: i + 1, strRowPhyID: 'ABCDEFGHIJ'[i],
  seats: [...line].map((c, col) => (c === '.' ? { strGridSeatNum: String(col + 1), strSeatNumber: '', strSeatStatus: '10' } : { strGridSeatNum: String(col + 1), strSeatNumber: String(99 - col), strSeatStatus: c })) })), extra));

test('seat status, unknown status and numbering as the cinema site counts', () => {
  assert.deepEqual(['0', '1', '3', '5', '10', '7', undefined].map(seatStatus), ['free', 'sold', 'sold', 'sold', 'gap', 'unknown', 'unknown']);
  const map = hallOf(['01.7']);
  assert.deepEqual(map.sections[0].rows[0].seats.map(s => [s.col, s.n, s.status]), [[1, '1', 'free'], [2, '2', 'sold'], [4, '3', 'unknown']]);
  assert.equal(bestSeats(hallOf(['7777']), 1), null);
});

test('both real layouts parse, keep aisles and put the screen below', () => {
  for (const n of ['mirajcinemas', 'moviemax']) {
    const map = layoutOf(n);
    assert.equal(map.screen, 'bottom');
    const seats = seatRows(map).flatMap(r => r.seats);
    assert.ok(seats.length > 100 && seats.every(s => s.n && s.status !== 'gap'));
    assert.ok(map.sections.every(s => s.price > 0 && s.tax > 0));
    for (const row of seatRows(map)) assert.equal(new Set(row.seats.map(s => s.col)).size, row.seats.length);
  }
  assert.equal(parseLayout({}), null);
});

test('screen side decides which row is nearest', () => {
  const lines = ['000', '000', '000'];
  assert.equal(describe(hallOf(lines), ['0-0-1']).seats[0].from_screen, 3);
  assert.equal(describe(hallOf(lines, { ScreenOnTop: true }), ['0-0-1']).seats[0].from_screen, 1);
});

test('best seats: side by side, middle of the row, two thirds back', () => {
  const lines = Array(7).fill('00000.00000');
  // Screen at the bottom: two thirds back of 7 rows is the third row from the top.
  assert.deepEqual(bestSeats(hallOf(lines), 2), ['0-2-4', '0-2-5']);
  assert.deepEqual(bestSeats(hallOf(lines, { ScreenOnTop: true }), 2), ['0-4-4', '0-4-5']);
  const picked = describe(hallOf(lines), ['0-2-4', '0-2-5']);
  assert.equal(picked.together, true);
  assert.equal(describe(hallOf(lines), ['0-2-5', '0-2-7']).together, false);
  assert.equal(bestSeats(hallOf(['0101']), 2), null);
});

test('mixed sections: one bill, one offer on the cheapest ticket', () => {
  const q = quoteItems({ items: [{ label: 'CLASSIC', price: 200, count: 2, tax: 30.5 }, { label: 'PRIME', price: 400, count: 1 }],
    offers: [offer('axis-select')], platform: 'district', date: TODAY, today: TODAY });
  assert.deepEqual([q.ticket_incl_gst, q.slip.total, q.ticket_excl_gst], [800, 600, 677.98]);
  assert.equal(q.slip.lines.reduce((s, l) => s + Math.round(l.amount * 100), 0), 60000);
});

test('section view, filters and times', () => {
  assert.deepEqual(sectionView([{ left: 25, total: 100 }, { left: null, total: 10 }]).map(a => a.full), [75, null]);
  assert.deepEqual(['00:15', '12:00', '22:30'].map(time12), ['12:15 am', '12:00 pm', '10:30 pm']);
  const show = (time, language, price) => ({ time, language, format: '2D', areas: [{ price, left: 1, total: 2 }] });
  const cinemas = [{ id: 'a', shows: [show('09:00', 'Hindi', 300)] }, { id: 'b', shows: [show('22:00', 'Tamil', 100)] }];
  const options = filterOptions(cinemas);
  assert.deepEqual(options.format, []);
  for (const [name, values] of Object.entries(options)) {
    for (const [value] of values) assert.notEqual(JSON.stringify(filterCinemas(cinemas, { [name]: value })), JSON.stringify(cinemas), `${name}=${value}`);
  }
  assert.deepEqual([options.language.length, options.after.length, options.order.length], [2, 2, 1]);
});

test('posters, cinema logos, movie details and show links', () => {
  assert.equal(safeImage('https://cdn.district.in/a.jpg'), 'https://cdn.district.in/a.jpg');
  for (const bad of ['http://cdn.district.in/a.jpg', 'https://cdn.district.in.evil.com/a', 'javascript:alert(1)', undefined]) assert.equal(safeImage(bad), null);
  assert.ok(movieList(listHtml, 'mysuru').every(m => m.poster?.startsWith('https://cdn.district.in/')));
  assert.equal(cityName('new-delhi'), 'New Delhi');
  const state = { locationData: { lat: 19, long: 72.8 }, movieSessions: { k: { meta: { movie: { censor: 'UA', duration_as_string: '2h', poster: 'https://evil.example/p.jpg',
    ratings: [{ value: 8, dwh_source: { name: 'Some site', rating_base: 10 } }, { value: 9 }] } }, arrangedSessions: [{ data: { id: 1, name: 'A', cinemaLogoUrl: 'https://cdn.district.in/l.png' },
    sessions: ['x-1', 'x-9'].map((encSessionId, i) => ({ sid: i + 2, cid: 1, encSessionId, showTimeISO: `${TODAY}T10:00`, areas: [] })) }] } } };
  const html = `<script id="__NEXT_DATA__">${JSON.stringify({ props: { pageProps: { data: { serverState: state } } } })}</script>
    <script type="application/ld+json">{"url":"https://www.district.in/movies/seat-layout/abc?encsessionid=x-1\u0026type=MOVIES"}</script>`;
  const out = movieShows(html);
  assert.equal(out.cinemas[0].logo, 'https://cdn.district.in/l.png');
  assert.equal(out.cinemas[0].shows[0].link, 'https://www.district.in/movies/seat-layout/abc?encsessionid=x-1&type=MOVIES');
  assert.equal(out.cinemas[0].shows[1].link, 'https://www.district.in/movies/seat-layout/abc?encsessionid=x-9&type=MOVIES');
  assert.deepEqual([out.movie.poster, out.movie.certificate, out.movie.ratings], [null, 'UA', [{ source: 'Some site', value: '8', out_of: '10' }]]);
  assert.deepEqual(cityCentre(html), { lat: 19, lon: 72.8, name: null });
});

test('District section names with a 3D prefix match the cinema name', () => {
  assert.equal(findSection([{ label: 'RECLINER', price: 950 }], '3D RECLINER ROWS').price, 950);
});

test('two Kotak entries get different names', () => {
  const names = [...offerNames(OFFERS).values()];
  assert.equal(new Set(names).size, names.length);
});

// A fake Miraj that lists the District sample's Miraj show, so the whole chain runs offline.
function stub({ broken = false } = {}) {
  const cinema = movieShows(movieHtml).cinemas.find(c => c.name.startsWith('Miraj'));
  const show = cinema.shows[0];
  const area = show.areas[0];
  const seen = [];
  const centre = '<script id="__NEXT_DATA__">{"props":{"pageProps":{"data":{"serverState":{"locationData":{"lat":12.97,"long":77.59}}}}}}</script>';
  const fetchText = async url => {
    seen.push(url);
    if (url.includes('sitemap')) return xml;
    if (url.endsWith('/bengaluru-movie-tickets')) return listHtml.replaceAll('mysuru', 'bengaluru') + centre;
    if (url.includes('district.in')) return broken ? '<html>new design</html>' : movieHtml;
    const name = movieList(listHtml, 'bengaluru')[0].name;
    if (url.endsWith('now-showing')) return JSON.stringify({ data: [{ Film_strCode: 'HO1', Film_strTitle: `3D ${name} (${show.language})`, language_name: show.language }] });
    if (url.includes('/session/')) return JSON.stringify({ data: { sessionsArr: [{ sessionDetails: [{ id: '0099', name: 'Miraj', address: cinema.address, timing: [{ id: 7, time: `${show.date} ${show.time}:00.000` }] }] }] } });
    return JSON.stringify({ data: raw([{ intGridRowID: 1, strRowPhyID: 'A', seats: ['0', '0', '1'].map((c, i) => ({ strGridSeatNum: String(i + 1), strSeatNumber: String(i + 1), strSeatStatus: c })) }]) }).replace('"GOLD"', JSON.stringify(area.label));
  };
  const routes = createRoutes({ fetchText, today: () => TODAY, locate: async () => ({ city: 'Bangalore', lat: 12.97, lon: 77.59 }) });
  return { routes, seen, show, area, id: movieList(listHtml, 'bengaluru')[0].id };
}

test('whole chain offline: cities, seats, picked seats and sections', async () => {
  const { routes, seen, show, area, id } = stub();
  assert.ok((await routes.cities()).cities.some(c => c.name === 'New Delhi'));
  const found = await routes.movies({ q: '560001' });
  assert.deepEqual([found.city, found.city_name, found.from], ['bengaluru', 'Bengaluru', 'bengaluru']);
  const listed = await routes.shows({ city: 'bengaluru', movie: id, lat: '12.97', lon: '77.59', from: 'bengaluru' });
  assert.equal(listed.origin.kind, 'you');
  assert.ok(listed.cinemas[0].km <= listed.cinemas.at(-1).km);
  assert.deepEqual(listed.blocked.map(u => u.platform), ['bookmyshow', 'cinepolis']);
  const seats = await routes.seats({ city: 'bengaluru', movie: id, show: show.id });
  assert.equal(seats.map.platform, 'miraj');
  assert.ok(seats.map.read_at);
  const base = { city: 'bengaluru', movie: id, show: show.id, cards: 'axis-myzone', fee_district: '40' };
  for (const what of [{ seats: '0-0-1,0-0-2' }, { picks: `${area.code}:2` }]) {
    const out = await routes.price({ ...base, ...what });
    assert.equal(out.options.find(o => o.platform === 'miraj').slip.total, 400);
    assert.equal(out.options.find(o => o.platform === 'district').slip.total, area.price * 2 + 40 - 200);
  }
  await assert.rejects(routes.price({ ...base, seats: '0-0-3' }), /not free/);
  assert.ok(seen.every(u => !u.includes('?') && !/\/cinemas$|transaction/.test(u)));
});

// A fake PVR INOX that answers for the District sample's PVR Directors Cut show.
function pvrStub() {
  const cinema = movieShows(movieHtml).cinemas.find(c => c.name.startsWith('PVR'));
  const show = cinema.shows[0];
  const seen = [];
  const centre = '<script id="__NEXT_DATA__">{"props":{"pageProps":{"data":{"serverState":{"locationData":{"lat":12.97,"long":77.59}}}}}}</script>';
  const fetchText = async (url, opts = {}) => {
    seen.push({ url, opts });
    if (url.includes('sitemap')) return xml;
    if (url.endsWith('/bengaluru-movie-tickets')) return listHtml.replaceAll('mysuru', 'bengaluru').replaceAll('King', 'Avengers: Doomsday') + centre;
    if (url.includes('district.in')) return movieHtml;
    if (url === pvrUrl('v1/booking/content/city')) return read('./samples/pvrinox_city.json');
    if (url === pvrUrl('v1/booking/content/search')) return read('./samples/pvrinox_search.json');
    if (url === pvrUrl('v1/booking/content/msessions')) return read('./samples/pvrinox_msessions.json');
    if (url === pvrUrl('v1/booking/ticketing/seatlayout')) {
      const body = JSON.parse(opts.body);
      assert.deepEqual([body.dated, body.encrypted, body.onPage, body.layoutType], [show.date, 'token-audi-02', false, 'NEW']);
      return read('./samples/pvrinox_seat_layout.json');
    }
    throw new Error(`Unexpected call: ${url}`);
  };
  const routes = createRoutes({ fetchText, today: () => TODAY, locate: async () => ({ city: 'Bangalore', lat: 12.97, lon: 77.59 }) });
  return { routes, seen, show, id: movieList(listHtml, 'bengaluru')[0].id };
}

test('whole PVR INOX chain offline: seats, section price, offer and fee', async () => {
  const { routes, seen, show, id } = pvrStub();
  const listed = await routes.shows({ city: 'bengaluru', movie: id, lat: '12.97', lon: '77.59', from: 'bengaluru' });
  assert.deepEqual(listed.blocked.map(u => u.platform), ['bookmyshow', 'cinepolis']);
  const seats = await routes.seats({ city: 'bengaluru', movie: id, show: show.id });
  assert.deepEqual([seats.map.platform, seats.map.name, seats.map.url, seats.map.screen], ['pvrinox', PVR_NAME, PVR_HOME, 'top']);
  assert.deepEqual([seats.map.sections[0].label, seats.map.sections[0].price, seats.map.sections[0].tax], ['RECLINER', 2000, 305.08]);
  assert.deepEqual(seats.unavailable, []);
  const out = await routes.price({ city: 'bengaluru', movie: id, show: show.id, seats: '0-0-2,0-0-3', cards: 'kotak-pvrinox-discount', fee_district: '40', fee_pvrinox: '69' });
  const district = out.options.find(o => o.platform === 'district'), pvr = out.options.find(o => o.platform === 'pvrinox');
  assert.deepEqual([district.slip.total, district.final], [2340, true]);
  assert.deepEqual([pvr.slip.total, pvr.final, pvr.cards['kotak-pvrinox-discount'].saving], [3869, true, 200]);
  assert.equal(pvr.source.source_url, pvrUrl('v1/booking/ticketing/seatlayout'));
  assert.deepEqual(out.unavailable, []);
  const published = await routes.price({ city: 'bengaluru', movie: id, show: show.id, seats: '0-0-2,0-0-3', cards: 'kotak-pvrinox-discount' });
  const pvrOnly = published.options.find(o => o.platform === 'pvrinox');
  assert.deepEqual([pvrOnly.slip.total, pvrOnly.final, pvrOnly.total_label, pvrOnly.fee_source, pvrOnly.published_fee], [3962.84, true, 'You pay', 'published', 162.84]);
  assert.ok(pvrOnly.slip.lines.some(l => l.label === 'Convenience fee, including GST' && l.amount === 162.84));
  const calls = seen.filter(x => x.url.includes('pvrcinemas.com'));
  assert.ok(calls.length >= 4 && calls.every(x => x.opts.method === 'POST' && x.url.startsWith('https://api3.pvrcinemas.com/api/v1/booking/')));
  assert.ok(calls.every(x => !x.url.includes('?') && !/\/cinemas$|csessions|transaction/.test(x.url)));
  assert.ok(calls.some(x => x.opts.headers?.city === 'Bengaluru'));
});

test('PVR INOX direct fallback: movies, shows, seats and the bill without District', async () => {
  const seen = [];
  const refused = Object.assign(new Error('www.district.in answered 403'), { refused: true });
  const fetchText = async (url, opts = {}) => {
    seen.push({ url, opts });
    if (url.includes('sitemap')) return xml;
    if (url.includes('district.in')) throw refused;
    if (url === pvrUrl('v1/booking/content/city')) return read('./samples/pvrinox_city.json');
    if (url === pvrUrl('v1/booking/content/search')) return read('./samples/pvrinox_search.json');
    if (url === pvrUrl('v1/booking/content/msessions')) return read('./samples/pvrinox_msessions.json');
    if (url === pvrUrl('v1/booking/ticketing/seatlayout')) {
      const body = JSON.parse(opts.body);
      assert.deepEqual([body.dated, body.encrypted, body.onPage, body.layoutType], [TODAY, 'token-audi-02', false, 'NEW']);
      return read('./samples/pvrinox_seat_layout.json');
    }
    throw new Error(`Unexpected call: ${url}`);
  };
  const routes = createRoutes({ fetchText, today: () => TODAY, locate: async () => ({ city: 'Bengaluru', lat: 12.97, lon: 77.59 }), now: () => Date.UTC(2026, 11, 23, 5) });

  const found = await routes.movies({ city: 'bengaluru' });
  assert.equal(found.via, 'pvrinox');
  assert.equal(found.unavailable[0].name, 'District');
  const search = json('./samples/pvrinox_search.json');
  assert.equal(pvrMovieList(search).length, found.movies.length);
  Object.assign(search.output.ns[0], { miv: 'https://cdn.pvrcinemas.com/poster.jpg', certificateLk: 'UA16+', mlength: '3h 18m',
    releaseDate: 'Dec 24, 2026', starring: 'One Actor, Two Actors', grs: ['Action', 'Drama'] });
  const rich = pvrMovieList(search)[0];
  assert.deepEqual([rich.poster, rich.certificate, rich.minutes, rich.running_time, rich.release_date, rich.cast, rich.genres],
    ['https://cdn.pvrcinemas.com/poster.jpg', 'UA16+', 198, '3h 18m', '2026-12-24', ['One Actor', 'Two Actors'], ['Action', 'Drama']]);
  const film = found.movies.find(m => m.name === 'AVENGERS: DOOMSDAY');
  assert.ok(film);
  assert.equal(isPvrMovie(film.id), true);

  const shows = await routes.shows({ city: 'bengaluru', movie: film.id, lat: '12.97', lon: '77.59', from: 'bengaluru' });
  assert.equal(shows.via, 'pvrinox');
  assert.equal(shows.origin.kind, 'you');
  assert.equal(shows.date, TODAY);
  assert.deepEqual(shows.days.map(d => [d.date, d.wd]), [[TODAY, 'Today'], ['2026-12-24', 'Tomorrow'], ['2026-12-25', 'Fri']]);
  assert.deepEqual(pvrDays(json('./samples/pvrinox_msessions.json')), shows.days);
  assert.equal(shows.cinemas.length, 1);
  assert.equal(shows.cinemas[0].shows.length, 3);
  assert.ok(shows.cinemas[0].shows.every(s => s.id.startsWith('pvr:') && s.areas.length === 0));
  const show = shows.cinemas[0].shows.find(s => pvrShowKey(s.id).encrypted === 'token-audi-02');
  assert.ok(show);
  assert.equal(pvrShowKey(show.id).date, TODAY);
  const nextDay = await routes.shows({ city: 'bengaluru', movie: film.id, lat: '12.97', lon: '77.59', from: 'bengaluru', date: '2026-12-24' });
  assert.equal(nextDay.date, '2026-12-24');
  assert.ok(seen.some(x => x.url === pvrUrl('v1/booking/content/msessions') && JSON.parse(x.opts.body).dated === '2026-12-24'));
  await assert.rejects(routes.shows({ city: 'bengaluru', movie: film.id, date: '2026-12-22' }), /today onwards/);
  await assert.rejects(routes.shows({ city: 'bengaluru', movie: film.id, date: '2026-02-30' }), /valid date/);

  const seats = await routes.seats({ city: 'bengaluru', movie: film.id, show: show.id });
  assert.equal(seats.map.platform, 'pvrinox');
  assert.deepEqual([seats.sections[0].code, seats.sections[0].label, seats.sections[0].price], ['pvr0', 'RECLINER', 2000]);
  assert.equal(seats.show.areas, seats.sections);
  assert.deepEqual(pvrSections(seats.map), seats.sections);
  assert.deepEqual(seats.unavailable, []);

  const paid = await routes.price({ city: 'bengaluru', movie: film.id, show: show.id, seats: '0-0-2,0-0-3', cards: 'kotak-pvrinox-discount', fee_pvrinox: '69' });
  assert.equal(paid.options.length, 1);
  assert.deepEqual([paid.options[0].platform, paid.options[0].slip.total, paid.options[0].final, paid.options[0].cards['kotak-pvrinox-discount'].saving],
    ['pvrinox', 3869, true, 200]);
  const picked = await routes.price({ city: 'bengaluru', movie: film.id, show: show.id, picks: 'pvr0:2', cards: 'kotak-pvrinox-discount', fee_pvrinox: '69' });
  assert.equal(picked.options[0].slip.total, 3869);
  const afterClose = createRoutes({ fetchText, today: () => TODAY, locate: async () => ({ city: 'Bengaluru', lat: 12.97, lon: 77.59 }), now: () => Date.UTC(2026, 11, 23, 18) });
  const closed = await afterClose.shows({ city: 'bengaluru', movie: film.id });
  assert.equal(closed.cinemas.length, 0);
  await assert.rejects(afterClose.seats({ city: 'bengaluru', movie: film.id, show: show.id }), /already started/);
  assert.ok(seen.filter(x => x.url.includes('pvrcinemas.com')).every(x => x.opts.method === 'POST'));
  assert.ok(seen.filter(x => x.url.includes('district.in')).every(x => x.url.includes('sitemap') || /\/movies\//.test(x.url)));
});

test('a city away from the located point measures from the city centre', async () => {
  const { routes, id } = stub();
  for (const extra of [{ from: 'mumbai', lat: '19.0', lon: '73.1' }, { lat: '28.6', lon: '77.2' }]) {
    const out = await routes.shows({ city: 'bengaluru', movie: id, ...extra });
    assert.equal(out.origin.kind, 'centre');
    assert.equal(out.distance_note, 'Distances are from central Bengaluru.');
    assert.ok(out.cinemas.every(c => c.km < 150));
  }
});

test('a changed District page gives an unavailable entry, not a crash', async () => {
  const { routes, id, show, area } = stub({ broken: true });
  const listed = await routes.shows({ city: 'bengaluru', movie: id });
  assert.deepEqual([listed.cinemas.length, listed.unavailable[0].name], [0, 'District']);
  const out = await routes.price({ city: 'bengaluru', movie: id, show: show.id, picks: `${area.code}:1` });
  assert.deepEqual([out.options.length, out.unavailable[0].name], [0, 'District']);
});

test('input validation', async () => {
  const { routes, id, show, area } = stub();
  const ok = { city: 'bengaluru', movie: id, show: show.id, picks: `${area.code}:2` };
  for (const bad of [{ city: '../x' }, { movie: 'abc' }, { show: '1' }, { picks: '<b>:1' }, { picks: `${area.code}:0` }, { picks: `${area.code}:11` }, { picks: `${area.code}:6,${area.code}:6` }, { seats: '0-0' }, { seats: '0-0-1,0-0-1' }, { seats: '9-0-1' }, { fee_district: '-1' }, { fee_district: '1e9' }, { fee_pvrinox: '-1' }, { fee_pvrinox: '1e9' }, { movie: '999999' }, { city: 'atlantis' }]) {
    await assert.rejects(routes.price({ ...ok, ...bad }), { constructor: (await import('../shared/http.mjs')).UserError }, JSON.stringify(bad));
  }
  assert.ok(await routes.price({ ...ok, cards: 'offer-since-removed' }));
  await assert.rejects(routes.movies({}), /Enter a pincode/);
  await assert.rejects(routes.movies({ q: '560001', city: 'Atlantis' }), /does not list that city/);
  await assert.rejects(routes.shows({ city: 'bengaluru', movie: id, lat: '0', lon: '0' }), /outside India/);
});

test('sections run from the screen to the back when their names say so', () => {
  const names = (...labels) => fromScreen(labels.map(label => ({ label })));
  assert.deepEqual(names('PRIME ROWS', 'RECLINER', 'CLASSIC PLUS ROWS', 'CLASSIC ROWS').list.map(a => a.label), ['CLASSIC ROWS', 'CLASSIC PLUS ROWS', 'PRIME ROWS', 'RECLINER']);
  const odd = names('BALCONY', 'CLASSIC');
  assert.equal(odd.usual, false);
  assert.deepEqual(odd.list.map(a => a.label), ['BALCONY', 'CLASSIC']);
});

test('every live offer has a short line for its card, with no missing figures', () => {
  assert.equal(benefit(offer('axis-myzone')), 'Buy 1 get 1, up to ₹200');
  for (const o of liveOffers(OFFERS, TODAY)) assert.doesNotMatch(benefit(o), /null|undefined/, o.id);
});

test('card pictures come from a bank page over https', () => {
  for (const { id, image } of OFFERS) if (image) assert.ok([image.url, image.page].every(u => new URL(u).protocol === 'https:'), id);
});

test('card savings on a typed price', async () => {
  const { cards } = createRoutes({});
  const r = await cards({ price: '250', count: '2', date: '2026-12-26' });
  assert.equal(r.total, 500);
  const best = r.cards.find(c => c.id === 'axis-myzone');
  assert.deepEqual([best.saving, best.pay], [200, 300]);
  await assert.rejects(cards({ price: '0' }), /price of one ticket/);
  await assert.rejects(cards({ price: '250', count: '11' }), /1 to 10/);
  await assert.rejects(cards({ price: '250', date: 'x' }), /date/);
});

test('event filters: dates, price and order', () => {
  const e = (name, starts, price, more = {}) => ({ name, starts, ends: null, kind: 'comedy', km: 1, listings: [{ price_from: price, free: price === 0 }], ...more });
  const list = [e('Run', '2026-12-01', 300, { ends: '2027-01-30' }), e('Tonight', '2026-12-24T20:00', 700), e('Sunday', '2026-12-27T18:00', 0), e('Unknown', null, null)];
  const names = (f, today = '2026-12-24') => pickEvents(list, f, today).map(x => x.name);
  assert.deepEqual(names({}), ['Tonight', 'Run', 'Sunday', 'Unknown']);
  assert.deepEqual(names({ when: 'weekend' }), ['Run', 'Sunday']);
  assert.deepEqual(names({ when: 'today', price: '500' }), ['Run']);
  assert.deepEqual(names({ price: 'free' }), ['Sunday']);
  assert.deepEqual(names({ order: 'cheap' }), ['Sunday', 'Run', 'Tonight', 'Unknown']);
  assert.deepEqual(names({ text: 'sun' }), ['Sunday']);
  assert.deepEqual(range('weekend', '2026-12-27'), ['2026-12-27', '2026-12-27']);
  assert.deepEqual(range('weekend', '2026-12-26'), ['2026-12-26', '2026-12-27']);
});
