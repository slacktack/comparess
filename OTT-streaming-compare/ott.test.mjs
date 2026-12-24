import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compare, check, bundleCandidates, planCandidates, data } from './solver.mjs';
import api, { parseJio, matchSports, titleNeed } from './api.mjs';
import { parseSitemap, fromSlug, fromTvmaze, kindOf, languages, SITEMAPS } from './build-titles.mjs';
import { group, makeIndex, search, imageOK, distance } from './titles.mjs';
import { planBrowser, SERVICES, COMPETITIONS } from './solver.mjs';
import { readState, writeState } from './public/state.js';
import { buyList } from './public/answer.js';
import { matchShow, ogImage, readFacts, YOUTUBE_ID } from './facts.mjs';

const today = '2026-12-23';
const run = (params, opts) => compare(params, { today, ...opts });
const names = o => o.items.map(i => i.name).sort();
const jio = price => bundleCandidates(data.bundles.bundles, today).find(c => c.provider === 'Jio' && c.price === price);

test('cheapest Netflix plus JioHotstar is Mobile monthly plus Mobile yearly', () => {
  const [best] = run({ services: 'netflix,jiohotstar' }).confirmed;
  assert.deepEqual(names(best), ['JioHotstar Mobile', 'Netflix Mobile']);
  assert.equal(best.monthly.total, 190.58); // 149 + 499/12
  assert.equal(best.today.total, 648); // 149 + 499
});

test('a one month pay-ahead limit changes the bill', () => {
  const [best] = run({ services: 'netflix,jiohotstar', maxmonths: '1', network: 'none' }).confirmed;
  assert.equal(best.monthly.total, 228); // 149 + 79
  assert.equal(best.today.total, 228);
});

test('mobile tiers never satisfy 2 screens or 1080p', () => {
  const r = run({ services: 'netflix,jiohotstar', screens: '2', res: '1080' });
  assert.equal(r.confirmed[0].monthly.total, 682.25); // 499 + 2199/12
  assert.equal(check(jio(149).covers[0], { sport: false }, { screens: 2, res: 0, ads: true }), null);
  for (const o of [...r.confirmed, ...r.check]) for (const i of o.items) assert.ok(!/1299|949|149/.test(i.name), i.name);
});

test('unstated attributes are only offered under check first, with the attribute named', () => {
  const r = run({ services: 'jiohotstar', res: '1080' });
  assert.equal(r.confirmed[0].items[0].name, 'JioHotstar Premium');
  assert.ok(r.check.length);
  for (const o of r.check) assert.match(o.unknowns.join(), /resolution/);
  for (const o of r.confirmed) assert.equal(o.unknowns.length, 0);
});

test('an existing recharge counts only the increment, never below zero', () => {
  const r = run({ services: 'netflix,jiohotstar', network: 'jio', recharge: '349', every: '28' });
  const [best] = r.confirmed;
  // Jio 1299/84d = 463.93 a month, minus 373.93 = 90, plus 499/12 = 41.58.
  assert.equal(best.monthly.total, 131.58);
  assert.equal(best.today.total, 1798);
  // Jio 949/84d = 338.93 is below 373.93, so it adds nothing.
  const cheap = r.confirmed.find(o => o.items.some(i => i.price === 949));
  assert.equal(cheap.items.find(i => i.price === 949).monthly, 0);
});

test('add-on packs never appear without a base pack or an existing recharge', () => {
  const r = run({ services: 'sonyliv,lionsgate', sports: 'formula-1' });
  for (const o of [...r.confirmed, ...r.check]) {
    if (o.items.some(i => i.kind === 'addon')) assert.ok(o.items.some(i => i.kind === 'base'), names(o).join());
  }
});

test('a benefit shorter than its pack is not counted', () => {
  const [c] = bundleCandidates([{ ...data.bundles.bundles[0], includes: ['JioHotstar Mobile (28 days)'], validity: '84 days' }], today);
  assert.equal(c, undefined);
});

test('ETV Win prices come from its own public plans API', () => {
  const [cheap] = run({ services: 'etvwin' }).confirmed;
  assert.deepEqual(names(cheap), ['ETV Win Premium Yearly']);
  assert.equal(cheap.monthly.total, 41.58); // 499/12
  const [noAds] = run({ services: 'etvwin', ads: 'no' }).confirmed;
  assert.deepEqual(names(noAds), ['ETV Win Premium Plus Yearly']);
  assert.equal(noAds.monthly.total, 58.25); // 699/12
});

test('an unpriced service is listed and the rest still returns', () => {
  const r = run({ services: 'netflix,crunchyroll' });
  assert.equal(r.confirmed[0].monthly.total, 149);
  assert.equal(r.unavailable[0].name, 'Crunchyroll');
  assert.match(r.unavailable[0].url, /^https:/);
});

test('direct-only still prices what is sold directly', () => {
  const r = run({ services: 'netflix,lionsgate' });
  assert.equal(r.direct.monthly.total, 149);
  assert.deepEqual(r.directMissing, ['Lionsgate Play']);
});

test('sports: free needs no purchase, Bundesliga needs the ZEE5 sports plan', () => {
  const r = run({ sports: 'isl-2026-27,bundesliga' });
  assert.equal(r.free.length, 1);
  assert.deepEqual(names(r.confirmed[0]), ['ZEE5 All Access + Sports']);
  assert.equal(r.confirmed[0].monthly.total, 141.58); // 1699/12
});

test('no ads uses Prime plus the add-on and flags the press price', () => {
  const [best] = run({ services: 'prime', ads: 'no' }).confirmed;
  assert.equal(best.monthly.total, 183.17); // (1499+699)/12
  assert.match(best.items[0].warnings.join(), /press/);
});

test('cards', () => {
  assert.equal(run({ services: 'sonyliv', card: 'axis-myzone-sonyliv' }).confirmed[0].today.total, 0);
  const [sbi] = run({ services: 'netflix', card: 'sbi-cashback-online' }).confirmed;
  assert.equal(sbi.today.total, 149);
  assert.equal(sbi.monthly.total, 141.55);
});

test('bad input is refused', () => {
  for (const [p, message] of [
    [{}, /at least one/], [{ services: 'nope' }, /Unknown service/], [{ services: '__proto__' }, /Unknown service/],
    [{ services: 'netflix', screens: '9' }, /Screens/], [{ services: 'netflix', res: '999' }, /Resolution/],
    [{ services: 'netflix', recharge: '349' }, /recharge/i], [{ services: 'netflix', recharge: '349', every: '28' }, /network/],
    [{ services: 'netflix', card: 'x' }, /card/], [{ services: 'netflix', network: 'bsnl' }, /Network/],
  ]) assert.throws(() => run(p), message);
});

test('stays fast at the largest allowed request', () => {
  const t = Date.now();
  run({ services: 'netflix,prime,jiohotstar,sonyliv,zee5,youtube,lionsgate,discovery,sunnxt,etvwin,chaupal,hoichoi' });
  assert.ok(Date.now() - t < 3000);
});

test('the saved Jio feed sample parses into the same shape as the stored packs', () => {
  const s = JSON.parse(readFileSync(new URL('samples/jio-prepaid-plan.json', import.meta.url)));
  const [p] = parseJio({ planCategories: [{ type: s.category, subCategories: [{ type: s.subCategory, plans: [s.plan] }] }] }, 1, today);
  assert.equal(p.price_inr, Number(s.plan.amount));
  assert.equal(p.basis, 'live');
  assert.ok(p.includes.length && !p.includes.includes('JioTV'));
});


const row = (name, service, x = {}) => ({ name, service, year: null, type: 'film', lang: null, basis: 'listed', url: `https://example.test/${service}`, image: null, read: today, ...x });
const sample = makeIndex(group([
  row('Don', 'jiohotstar', { year: 1978 }), row('Don', 'netflix', { year: 2006, basis: 'page' }),
  row('Sacred Games', 'netflix', { type: 'series', year: 2018, basis: 'page', alts: ['सेक्रेड गेम्स'] }),
  row('Drishyam', 'jiohotstar'), row('Drishyam', 'netflix', { year: 2015, basis: 'page' }),
]));

test('search forgives spelling and spacing and reads Hindi names', () => {
  for (const q of ['Sacred Gmaes', 'sacredgames', 'सेक्रेड गेम्स', 'sacred ga']) assert.equal(search(sample, q)[0]?.name, 'Sacred Games', q);
  assert.deepEqual(search(sample, 'Zxqv Nonexistent'), []);
  assert.equal(distance('gmaes', 'games', 2), 1);
});

test('remakes stay apart and the same title joins across services', () => {
  assert.deepEqual(search(sample, 'don').filter(g => g.name === 'Don').map(g => g.year).sort(), [1978, 2006]);
  const [d] = search(sample, 'drishyam');
  assert.deepEqual(d.listings.map(l => [l.service, l.basis]), [['jiohotstar', 'listed'], ['netflix', 'page']]);
});

test('an ID or origin claim is never confirmed cover', () => {
  const need = titleNeed(search(sample, 'sacred games')[0]);
  assert.deepEqual(need.unsure, ['netflix']);
  const r = run({ network: 'none' }, { titleNeeds: [need] });
  assert.equal(r.confirmed.length, 0);
  assert.match(r.check[0].unknowns.join(), /streams on it in India/);
});

test('sitemaps: names, years, dead entries and image hosts', () => {
  const url = (loc, more = '') => `<url><loc>${loc}</loc>${more}</url>`;
  const [a] = parseSitemap('lionsgate', url('https://lionsgateplay.com/movies/my-spy/M_MY_SPY_2020'));
  assert.deepEqual([a.name, a.year, a.type], ['My Spy', 2020, 'film']);
  const video = '<video:title>Entry &amp; Exit</video:title><video:thumbnail_loc>https://evil.test/a.jpg</video:thumbnail_loc>';
  const [b] = parseSitemap('manoramamax', url('https://www.manoramamax.com/movies/detail/1/entry', video));
  assert.deepEqual([b.name, b.image], ['Entry & Exit', null]);
  assert.deepEqual(parseSitemap('manoramamax', url('https://www.manoramamax.com/movies/detail/1/entry', `${video}<video:expiration_date>2020-01-01T00:00:00Z</video:expiration_date>`)), []);
  assert.equal(fromSlug('don-t-breathe'), 'Dont Breathe');
  assert.equal(kindOf('Indian film series'), 'skip');
  assert.equal(imageOK('http://static.tvmaze.com/a.jpg'), false);
  assert.equal(fromTvmaze([{ name: 'X', webChannel: { name: 'Prime Video' }, url: 'https://www.tvmaze.com/x' }])[0].service, 'prime');
});

test('sports are found from the search box', () => {
  for (const [q, name] of [['IPL', 'IPL'], ['F1', 'Formula 1'], ['ucl', 'UEFA Champions League']]) assert.ok(matchSports(q).some(s => s.name === name), q);
  assert.deepEqual(matchSports('dangal'), []);
});

test('the built index answers a real search', async () => {
  const [top] = (await api.titles({ q: 'Stranger Things' })).results;
  assert.equal(top.name, 'Stranger Things');
  assert.equal((await api.titles({ keys: `${top.key},nothing` })).results.length, 1);
  await assert.rejects(api.compare({ titles: 'gone~film~' }), /no longer in our list/);
});

test('watch on a TV drops phone-only plans and puts unstated ones under check first', () => {
  const r = run({ services: 'netflix,jiohotstar', tv: 'yes' });
  for (const o of [...r.confirmed, ...r.check]) for (const i of o.items) for (const c of i.covers) assert.notEqual(c.tv, false, i.name);
});

test('twelve months counts every payment', () => {
  const [best] = run({ services: 'netflix,jiohotstar' }).confirmed;
  assert.equal(best.year.total, 2287); // 12 x 149 + 499
});

test('every service, competition and setting gives a sensible answer', () => {
  const sane = (r, label) => {
    assert.ok(r.confirmed.length || r.check.length || r.unavailable.length || r.free.length, label);
    for (const o of [...r.confirmed, ...r.check, ...(r.direct ? [r.direct] : [])]) {
      assert.ok(o.monthly.total >= 0 && o.today.total >= 0 && o.year.total >= 0, label);
      assert.doesNotMatch(JSON.stringify(o), /\bRs\b|undefined|NaN/, label);
    }
  };
  for (const id of Object.keys(SERVICES)) {
    const r = run({ services: id });
    sane(r, id);
    const covered = [...r.confirmed, ...r.check].some(o => o.items.length);
    assert.ok(covered || r.unavailable.some(u => u.name === SERVICES[id]), id);
    assert.equal(planBrowser(id, { today }).service, id);
  }
  for (const id of Object.keys(COMPETITIONS)) sane(run({ sports: id }), id);
  const sweep = { card: data.offers.offers.map(o => o.id), network: ['jio', 'airtel', 'vi', 'none'], screens: ['1', '2', '3', '4'], res: ['0', '480', '720', '1080', '2160'], ads: ['yes', 'no'], maxmonths: ['1', '3', '12'], tv: ['yes'] };
  for (const [k, values] of Object.entries(sweep)) for (const v of values) sane(run({ services: 'netflix,prime,jiohotstar', [k]: v }), `${k}=${v}`);
  sane(run({ services: 'netflix', network: 'jio', recharge: '349', every: '28' }), 'recharge');
});

test('saved and shared state is checked before use', () => {
  const allowed = { services: ['netflix'], competitions: ['ipl'], cards: ['c1'] };
  const s = readState('services=netflix,<b>&screens=99&recharge=-4&card=zz&titles=a~film~2020,<x>&res=1080', allowed);
  assert.deepEqual([s.services, s.screens, s.recharge, s.card, s.titles, s.res], [['netflix'], '1', '', '', ['a~film~2020'], '1080']);
  assert.equal(writeState(s), 'services=netflix&titles=a%7Efilm%7E2020&res=1080');
});

test('two films with one name and year stay apart by id and language', () => {
  const g = group([
    row('Leo', 'netflix', { year: 2023, basis: 'page', qid: 'Q1', lang: 'English' }),
    row('Leo', 'unplaced', { year: 2023, basis: 'known', qid: 'Q2', lang: 'Tamil' }),
    row('Leo', 'sunnxt', { year: 2023, lang: 'Tamil' }),
    row('Leo', 'aha'),
  ]);
  const by = q => g.find(x => x.key.endsWith(q));
  assert.equal(g.length, 3);
  assert.deepEqual(by('Q1').listings.map(l => l.service), ['netflix']);
  assert.deepEqual(by('Q2').listings.map(l => [l.service, l.langs]), [['sunnxt', ['Tamil']]]);
  assert.deepEqual(g.find(x => !/Q\d$/.test(x.key)).listings.map(l => l.service), ['aha']);
  assert.equal(languages('ta te xx- ta'), 'Tamil, Telugu');
});

test('a film nobody lists is found and marked unknown, not priced', async () => {
  const [top] = (await api.titles({ q: 'Natsamrat' })).results;
  assert.equal(top.name, 'Natsamrat');
  assert.deepEqual(top.listings, []);
  const r = await api.compare({ titles: top.key });
  assert.equal(r.unavailable[0].reason, "We don't know who streams this");
  assert.deepEqual(r.confirmed, []);
});

test('the refresh script cannot fetch STAGE or Netflix', () => {
  for (const url of Object.values(SITEMAPS).flat()) assert.doesNotMatch(new URL(url).host, /stage\.in$|netflix\.com$/);
});

test('Casino Royale and Anupama read as one buy list', () => {
  const found = group([
    row('Anupama', 'jiohotstar', { type: 'series' }), row('Anupamaa', 'unplaced', { type: 'serial', year: 2020, basis: 'known' }),
    row('Anupama', 'sunnxt', { year: 1981, lang: 'Kannada' }), row('Casino Royale', 'netflix', { year: 2006, basis: 'page' }),
  ]);
  const serial = found.find(g => g.type === 'serial'), casino = found.find(g => g.name === 'Casino Royale');
  assert.deepEqual([serial.year, serial.listings.map(l => l.service)], [2020, ['jiohotstar']]);
  assert.equal(found.filter(g => g.type === 'film' && g.name === 'Anupama').length, 1);
  const titles = new Map([serial, casino].map(g => [g.key, { ...g, listings: g.listings.map(l => ({ ...l, name: SERVICES[l.service] })) }]));
  const buy = buyList(run({ network: 'none' }, { titleNeeds: [titleNeed(serial), titleNeed(casino)] }), titles);
  assert.deepEqual(buy.lines.map(l => l.sentences.join(' ')), [
    'Buy JioHotstar Mobile, ₹499 a year (₹41.58 a month). It has Anupama. Phone or tablet only, has ads.',
    'Casino Royale has a page on Netflix. Open it to check it plays in India. If it does, add Netflix Mobile at ₹149 a month. Phone or tablet only, no ads.',
  ]);
  assert.deepEqual([buy.monthly, buy.today], [190.58, 648]);
});

test('a show matches by name and language when the year is missing', () => {
  const show = (name, language, premiered) => ({ show: { name, language, premiered } });
  const results = [show('Anupamaa', 'Hindi', '2020-07-13'), show('Anupama', 'Kannada', '1999-01-01')];
  assert.equal(matchShow(results, { name: 'Anupama', year: 2020, lang: null }).language, 'Hindi');
  assert.equal(matchShow(results, { name: 'Anupama', year: null, lang: 'Kannada' }).language, 'Kannada');
  assert.equal(matchShow(results, { name: 'Anupama', year: null, lang: null }), null);
});

test('pictures and facts only take safe values', () => {
  assert.equal(ogImage('<meta property="og:image" content="https://evil.test/a.jpg"/>'), null);
  const b = (p, v) => ({ i: { value: 'http://www.wikidata.org/entity/Q1' }, p: { value: p }, v: { value: v } });
  assert.deepEqual(readFacts([b('cast', 'A'), b('cast', 'A'), b('minutes', '144'), b('video', 'abcdefghijk')]).Q1, { cast: ['A'], minutes: 144, video: 'abcdefghijk' });
  assert.equal(YOUTUBE_ID.test('"><x'), false);
});

test('without one item, a shorter list and watching in turn add up', () => {
  const needs = [{ title: true, label: 'A', key: 'a', anyOf: ['netflix'], unsure: [] }, { title: true, label: 'B', key: 'b', anyOf: ['jiohotstar'], unsure: [] }];
  const r = run({ network: 'none' }, { titleNeeds: needs });
  assert.deepEqual(r.without, [{ label: 'A', saving: 149 }, { label: 'B', saving: 41.58 }]);
  assert.deepEqual([r.fewer.without, r.fewer.monthly], [['A'], 41.58]);
  assert.deepEqual([r.turns.together, r.turns.turn, r.turns.saving], [2287, 1368, 919]);
});

test('a list of 24 stays exact and fast, and 25 is refused', () => {
  const needs = Array.from({ length: 24 }, (_, i) => ({ title: true, label: `t${i}`, key: `t${i}`, anyOf: [i % 2 ? 'netflix' : 'jiohotstar'], unsure: [] }));
  const started = performance.now();
  const r = run({ network: 'none' }, { titleNeeds: needs });
  assert.equal(r.confirmed[0].monthly.total, 190.58);
  assert.ok(performance.now() - started < 1000);
  assert.throws(() => run({ network: 'none' }, { titleNeeds: [...needs, { title: true, label: 'x', key: 'x', anyOf: ['netflix'], unsure: [] }] }), /at most 24/);
});

test('the serial comes first for anupama, anupam and anupamaa', async () => {
  for (const q of ['anupama', 'anupam', 'anupamaa']) {
    const [first] = (await api.titles({ q })).results;
    assert.equal(first.key, 'anupama~series~2020~Q86752959', q);
  }
});

test('the titles shown before a search all exist and have a confirmed service', async () => {
  const { results, sports } = await api.browse({});
  assert.ok(results.length >= 12 && results.length <= 20, String(results.length));
  for (const t of results) assert.ok(t.listings.some(l => l.basis === 'listed'), t.name);
  assert.equal(sports[0].name, 'IPL');
});
