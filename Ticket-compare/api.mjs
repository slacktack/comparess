import { readFileSync } from 'node:fs';
import { fetchText as sharedFetch, UserError } from '../shared/http.mjs';
import { locate as sharedLocate, distanceKm } from '../shared/geo.mjs';
import { BASE, CITY_SITEMAP, citiesUrl, cityCentre, cityName, citySlugs, matchCity, movieList, movieShows } from './district.mjs';
import { CHAINS, chainOf, directUrl, findSection, matchFilms, matchTiming, parseLayout } from './direct.mjs';
import { PVR_HOME, PVR_NAME, isPvrMovie, matchPvrFilm, matchPvrShow, parsePvrLayout, pvrChainOf, pvrCinemas, pvrCity, pvrDays, pvrHeaders, pvrMovieList, pvrSections, pvrShowKey, pvrUrl } from './pvrinox.mjs';
import { EVENT_SITEMAPS, GENRES, KINDS, PLATFORMS, cheapest, districtCityUrl, districtEvent, districtGenreUrl, districtList, districtSlugs, genrePages, highapeCity, highapeCityUrl, highapeEvent, highapeList, ist, kindOf, merge, parseId } from './events.mjs';
import { benefit, judge, liveOffers, offerNames, quote, platformName } from './pricing.mjs';

const OFFERS = JSON.parse(readFileSync(new URL('./data/offers.json', import.meta.url))).offers;
export const BLOCKED = [
  { platform: 'bookmyshow', name: 'BookMyShow', url: 'https://in.bookmyshow.com/', reason: 'Price not available here. The site blocks automated requests.' },
  { platform: 'cinepolis', name: 'Cinepolis direct', url: 'https://cinepolisindia.com/', reason: 'Price not available here. The site blocks automated requests.' },
];
const EVENT_BLOCKED = [
  ['BookMyShow', 'https://in.bookmyshow.com/', 'Not compared. The site blocks automated requests.'],
  ['SortMyScene', 'https://www.sortmyscene.com/', 'Not compared. The site blocks automated requests.'],
  ['AllEvents', 'https://allevents.in/', 'Not compared. Its robots.txt does not permit collecting its data.'],
  ['Skillbox', 'https://www.skillboxes.com/', 'Not compared. Its pages carry no event data without its app.'],
  ['Eventbrite', 'https://www.eventbrite.com/', 'Not compared. Its terms page refused our request.'],
  ['MeraEvents', 'https://www.meraevents.com/', 'Not compared. Its robots.txt refuses AI crawlers.'],
].map(([name, url, reason]) => ({ name, url, reason }));
const istToday = () => new Date(Date.now() + 19800e3).toISOString().slice(0, 10);

function match(value, pattern, message) {
  if (!pattern.test(value ?? '')) throw new UserError(message);
  return value;
}
  const citySlug = v => match(v, /^[a-z0-9-]{2,60}$/, 'Pick a city first.');
  const movieId = v => match(v, /^\d{1,9}$/, 'Pick a movie from the list.');
  const fee = v => (v == null || v === '' ? null : Number(match(v, /^\d{1,4}(\.\d{1,2})?$/, 'Type the fee as an amount in rupees, such as 70.80.')));

// Beyond this the located point is clearly not where the user means to watch.
const FAR_KM = 150;

export function createRoutes({ fetchText = sharedFetch, locate = sharedLocate, today = istToday, now = () => Date.now() } = {}) {
  const get = (url, ttl = 180, opts = {}) => fetchText(url, { ttl, gap: 1000, ...opts });
  const slugs = async () => citySlugs(await get(CITY_SITEMAP, 86400));
  const down = (name, err, url) => ({ name, url, reason: err.message });
  const layouts = new Map(), timings = new Map(), pvrLayouts = new Map(), cityCentres = new Map();

  const showDate = value => {
    const text = String(value ?? '').trim();
    if (!text) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new UserError('Pick a date for the show.');
    const stamp = Date.parse(`${text}T00:00:00Z`);
    if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== text) throw new UserError('Pick a valid date for the show.');
    if (text < today()) throw new UserError('Pick a date from today onwards.');
    return text;
  };

  async function cityCentreFor(slug) {
    const hit = cityCentres.get(slug);
    if (hit && hit.until > now()) return hit.centre;
    const place = await locate(cityName(slug));
    if (place?.lat == null || place?.lon == null) throw new Error('Could not find this city on the map.');
    const centre = { lat: Number(place.lat), lon: Number(place.lon) };
    if (cityCentres.size > 300) cityCentres.clear();
    cityCentres.set(slug, { centre, until: now() + 86400e3 });
    return centre;
  }

  async function movieFor(city, id) {
    if (!(await slugs()).has(city)) throw new UserError('District does not list that city. Pick one from the city list.');
    const html = await get(citiesUrl(city));
    const movie = movieList(html, city).find(m => m.id === id);
    if (!movie) throw new UserError('That movie is not in the list for this city any more. Search the city again.');
    return { movie, centre: cityCentre(html) };
  }

  async function districtShow(movie, showId) {
    for (const cinema of movieShows(await get(movie.url)).cinemas) {
      const show = cinema.shows.find(s => s.id === showId);
      if (show) return { cinema, show };
    }
    throw new UserError('That show is no longer listed. Load the shows again.');
  }

  // Finds the chain's own session for a District show. Kept 10 minutes: the session list is megabytes.
  async function findTiming(chain, movie, cinema, show) {
    const key = `${chain} ${show.id}`;
    const hit = timings.get(key);
    if (hit && hit.until > now()) return hit.timing;
    const post = { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } };
    const films = matchFilms(JSON.parse(await get(directUrl(chain, 'now-showing'), 180, post)).data ?? [], movie.name, show);
    if (!films.length) throw new Error('Could not match this film on the chain’s own site.');
    for (const film of films) {
      const code = String(film.Film_strCode).replace(/[^A-Za-z0-9]/g, '');
      const data = JSON.parse(await get(directUrl(chain, `session/${code}/${show.date}`), 180, { timeout: 45000 })).data;
      const timing = matchTiming(data, cinema, show);
      if (!timing) continue;
      if (timings.size > 500) timings.clear();
      timings.set(key, { timing, until: now() + 600e3 });
      return timing;
    }
    throw new Error('Could not match this cinema and show time on the chain’s own site.');
  }

  const pvrPost = (path, body, city, ttl = 180, timeout = 20000) =>
    get(pvrUrl(path), ttl, { method: 'POST', body: JSON.stringify(body), headers: pvrHeaders(city), timeout });
  const chainFor = name => pvrChainOf(name) ?? chainOf(name);
  const chainName = chain => (chain === 'pvrinox' ? PVR_NAME : CHAINS[chain].name);
  const chainHome = chain => (chain === 'pvrinox' ? PVR_HOME : CHAINS[chain].home);

  async function pvrCityFor(cinema, centre) {
    const hasPoint = p => p && p.lat != null && p.lon != null && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lon));
    const at = [cinema, centre].find(hasPoint);
    if (!at) throw new Error('Could not find PVR INOX’s city for this cinema.');
    const lat = Number(at.lat), lon = Number(at.lon);
    const city = pvrCity(JSON.parse(await pvrPost('v1/booking/content/city', { lat: String(lat), lng: String(lon) }, 'India', 3600)));
    if (!city) throw new Error('Could not find PVR INOX’s city for this cinema.');
    return { name: city.name, lat: city.lat ?? lat, lon: city.lon ?? lon };
  }

  async function pvrMap(cinema, movie, show, centre) {
    const city = await pvrCityFor(cinema, centre);
    const lat = String(city.lat), lng = String(city.lon);
    const search = JSON.parse(await pvrPost('v1/booking/content/search', { city: city.name, lat, lng, type: 'HOME' }, city.name, 180));
    const filmId = matchPvrFilm(search, movie.name, show);
    if (!filmId) throw new Error('Could not match this film on PVR INOX’s site.');
    const sessions = JSON.parse(await pvrPost('v1/booking/content/msessions', { city: city.name, mid: filmId, lat, lng, dated: 'NA' }, city.name, 180));
    const timing = matchPvrShow(sessions, cinema, show);
    if (!timing) throw new Error('Could not match this cinema and show time on PVR INOX’s site.');
    return pvrLayout(city.name, show.date, timing.encrypted);
  }

  async function pvrLayout(city, date, encrypted) {
    const mapKey = `${city} ${date} ${encrypted}`;
    const hit = pvrLayouts.get(mapKey);
    if (hit && hit.until > now()) return hit.map;
    const source_url = pvrUrl('v1/booking/ticketing/seatlayout');
    const raw = JSON.parse(await pvrPost('v1/booking/ticketing/seatlayout', { dated: date, encrypted, onPage: false, layoutType: 'NEW' }, city, 0));
    const why = String(raw?.msg ?? raw?.message ?? '').trim();
    if (raw?.code === 12002 || /closed for booking/i.test(why)) throw new Error('PVR INOX says this show is closed for booking. Pick a later show.');
    const layout = parsePvrLayout(raw);
    if (!layout) throw new Error('PVR INOX’s own site sent no seat positions for this show.');
    const map = { ...layout, platform: 'pvrinox', name: PVR_NAME, url: PVR_HOME, source_url, read_at: new Date(now()).toISOString() };
    if (pvrLayouts.size > 200) pvrLayouts.clear();
    pvrLayouts.set(mapKey, { map, until: now() + 180e3 });
    return map;
  }

  async function pvrAt(slug) {
    const centre = await cityCentreFor(slug);
    const city = await pvrCityFor(centre, centre);
    return { centre, city };
  }

  const pvrSearch = city => pvrPost('v1/booking/content/search',
    { city: city.name, lat: String(city.lat), lng: String(city.lon), type: 'HOME' }, city.name, 180);

  async function pvrSessions(city, movie, date) {
    return JSON.parse(await pvrPost('v1/booking/content/msessions',
      { city: city.name, mid: movie.replace('pvr:', ''), lat: String(city.lat), lng: String(city.lon), dated: date || 'NA' }, city.name, 180));
  }

  async function pvrMoviesIn(slug) {
    const { city } = await pvrAt(slug);
    const movies = pvrMovieList(JSON.parse(await pvrSearch(city)));
    return { city, movies };
  }

  async function pvrShowsIn(slug, movie, point, from, date) {
    const { centre, city } = await pvrAt(slug);
    const picked = pvrMovieList(JSON.parse(await pvrSearch(city))).find(m => m.id === movie);
    if (!picked) throw new UserError('That movie is not in the list for this city any more. Search the city again.');
    const sessions = await pvrSessions(city, movie, date);
    const { cinemas, languages } = pvrCinemas(sessions, now());
    let days = pvrDays(sessions);
    if (!days.length) days = pvrDays(await pvrSessions(city, movie));
    const placed = cinemas.filter(c => c.lat != null && c.lon != null);
    const elsewhere = point && ((from && from !== slug) || (placed.length && Math.min(...placed.map(c => distanceKm(point, c))) > FAR_KM));
    const origin = point && !elsewhere ? { ...point, kind: 'you' } : { ...centre, kind: 'centre' };
    const distance_note = origin.kind === 'centre' ? `Distances are from central ${cityName(slug)}.` : null;
    for (const c of cinemas) c.km = c.lat != null && c.lon != null ? Math.round(distanceKm(origin, c) * 10) / 10 : null;
    cinemas.sort((a, b) => (a.km ?? Infinity) - (b.km ?? Infinity) || a.name.localeCompare(b.name));
    return { movie: picked, info: picked, date: date || days[0]?.date || today(), days, cinemas, languages, origin, distance_note, blocked: BLOCKED, unavailable: [],
      source: { basis: 'live', source_url: pvrUrl('v1/booking/content/msessions'), checked_on: today() }, via: 'pvrinox' };
  }

  async function pvrSeatsIn(slug, movie, showId) {
    const key = pvrShowKey(showId);
    if (!key) throw new UserError('Pick a show.');
    const { city } = await pvrAt(slug);
    const sessions = await pvrSessions(city, movie, key.date);
    const { cinemas } = pvrCinemas(sessions, now());
    let found = null;
    for (const c of cinemas) {
      const show = c.shows.find(s => s.id === showId);
      if (show) { found = { cinema: c.name, show }; break; }
    }
    if (!found) {
      const old = pvrCinemas(sessions).cinemas.flatMap(c => c.shows).find(s => s.id === showId);
      if (old?.starts && old.starts <= now()) throw new UserError('That show has already started. Pick a later show.');
      throw new UserError('That show is no longer listed. Load the shows again.');
    }
    const map = await pvrLayout(city.name, key.date, key.encrypted);
    const sections = pvrSections(map);
    const name = String(sessions?.output?.movie?.filmName ?? '').trim();
    return { movie: name, cinema: found.cinema, show: { ...found.show, areas: sections }, link: PVR_HOME, sections, map,
      unavailable: [], source: { basis: 'live', source_url: map.source_url, checked_on: today() }, via: 'pvrinox' };
  }

  async function chainMap(chain, movie, cinema, show, centre) {
    return chain === 'pvrinox' ? pvrMap(cinema, movie, show, centre) : directMap(chain, movie, cinema, show);
  }

  async function directMap(chain, movie, cinema, show) {
    const timing = await findTiming(chain, movie, cinema, show);
    const source_url = directUrl(chain, `seat_layout/${timing.sessionId}/${String(timing.cinemaId).replace(/[^A-Za-z0-9]/g, '')}`);
    const hit = layouts.get(source_url);
    if (hit && hit.until > now()) return hit.map;
    const layout = parseLayout(JSON.parse(await get(source_url, 0)).data);
    if (!layout) throw new Error('The chain’s own site sent no seat positions for this show.');
    const map = { ...layout, platform: chain, name: CHAINS[chain].name, url: CHAINS[chain].home, source_url, read_at: new Date(now()).toISOString() };
    if (layouts.size > 200) layouts.clear();
    layouts.set(source_url, { map, until: now() + 180e3 });
    return map;
  }

  // "0-2-14" is section 0, row 2, grid column 14.
  function pickedSeats(map, ids) {
    const counts = new Map();
    for (const id of ids) {
      const [s, r, col] = id.split('-').map(Number);
      const section = map.sections[s], row = section?.rows[r], seat = row?.seats.find(x => x.col === col);
      if (!seat || !section.price) throw new UserError('One of those seats is not on this map. Load the show again.');
      if (seat.status !== 'free') throw new UserError(`Row ${row.name}, seat ${seat.n} is not free any more. Pick another seat.`);
      counts.set(section, (counts.get(section) ?? 0) + 1);
    }
    return [...counts].map(([section, count]) => ({ label: section.label, price: section.price, tax: section.tax, fee: section.fee, count }));
  }

  // The city meant by `q` and/or `city`, against District's city list.
  async function where(q, city, fallback) {
    if (!q.trim() && !city.trim()) throw new UserError('Enter a pincode, an address or coordinates, or pick a city.');
    if (q.length > 200 || city.length > 60) throw new UserError('That is too long.');
    let place = null;
    if (q.trim()) {
      try { place = await locate(q); } catch (err) { if (!city.trim()) throw err; }
    }
    let known;
    try { known = await slugs(); } catch (err) {
      if (!fallback) return { failed: err };
      known = fallback;
    }
    const located = matchCity(known, [place?.city, place?.district, place?.state]);
    const slug = city.trim() ? (known.has(city) ? city : matchCity(known, [city])) : located;
    if (!slug) throw new UserError(city.trim() ? 'District does not list that city. Pick one from the city list.' : `District lists no city called "${place?.city}". Pick the nearest big city from the city list.`);
    return { slug, located, point: place?.lat != null ? { lat: place.lat, lon: place.lon } : null };
  }

  const within = (promise, ms) => {
    let timer;
    return Promise.race([promise, new Promise((_, no) => { timer = setTimeout(no, ms, new Error('Did not answer in time. Try again in a minute.')); })])
      .finally(() => clearTimeout(timer));
  };
  const eventPage = (url, ms = 12500) => within(get(url, 1800), ms);
  const source = url => ({ basis: 'live', source_url: url, checked_on: today() });
  const over = e => (e.ends ?? e.starts) != null && (e.ends ?? e.starts) < ist(now());
  const listingOut = ({ key, platform, ...l }, url = l.url) => ({ platform, name: PLATFORMS[platform], ...l, source: source(url) });

  async function districtEvents(city, deadline) {
    const [cities, genres] = await Promise.all([EVENT_SITEMAPS.cities, EVENT_SITEMAPS.genres].map(url => within(get(url, 86400), 6000)));
    if (!districtSlugs(cities).has(city)) return { events: [], problem: 'District lists no events page for this city.' };
    const listed = genrePages(genres);
    // District leaves comedy out of its sitemap but serves the page.
    const wanted = Object.keys(GENRES).filter(g => g === 'comedy' || listed.has(`${g} ${city}`));
    // One refusal ends it: no point asking for the other pages.
    await eventPage(districtCityUrl(city), deadline - Date.now()).catch(err => { if (/answered (401|403|429)$/.test(err.message)) throw err; });
    const pages = [null, ...wanted].map(async genre => {
      const url = genre ? districtGenreUrl(genre, city) : districtCityUrl(city);
      return districtList(await eventPage(url, deadline - Date.now()), genre).map(e => ({ ...e, page: url }));
    });
    const results = await Promise.allSettled(pages);
    if (results.every(r => r.status === 'rejected')) throw results[0].reason;
    const found = new Map();
    for (const e of results.flatMap(r => r.value ?? [])) {
      const had = found.get(e.listing.key);
      // Earlier genres win: comedy before music before nightlife.
      if (had) { had.hint ??= e.hint; had.listing.sold_out ??= e.listing.sold_out; }
      else found.set(e.listing.key, e);
    }
    const missed = results.filter((r, i) => r.status === 'rejected' && !/answered 404/.test(r.reason.message) && i !== 0).length;
    const problem = results[0].status === 'rejected' ? `District's city page: ${results[0].reason.message}` : missed ? `${missed} of District's category pages did not load, so some events may be missing.` : null;
    return { events: [...found.values()], problem };
  }

  async function highapeEvents(city) {
    const there = highapeCity(city);
    if (!there) return { events: [], problem: 'HighApe lists no events for this city.' };
    const url = highapeCityUrl(there);
    return { events: highapeList(await eventPage(url)).map(e => ({ ...e, page: url })), problem: null };
  }

  return {
    async events({ q = '', city = '', kind = '' }) {
      if (kind && !KINDS.some(k => k.id === kind)) throw new UserError('Pick one of the listed kinds of event.');
      const at = await where(q, city, new Set([city].filter(c => /^[a-z0-9-]{2,60}$/.test(c))));
      const deadline = Date.now() + 12500;
      const unavailable = [];
      const jobs = [['District', districtCityUrl(at.slug), districtEvents(at.slug, deadline)], ['HighApe', 'https://highape.com/', highapeEvents(at.slug)]];
      const results = await Promise.allSettled(jobs.map(j => j[2]));
      const found = results.flatMap((r, i) => {
        const [name, url] = jobs[i];
        const problem = r.status === 'rejected' ? r.reason.message : r.value.problem;
        if (problem) unavailable.push({ name, url, reason: problem });
        return r.value?.events ?? [];
      });
      const all = merge(found.filter(e => !over(e)).map(({ page, listing, ...e }) => ({ ...e, listing: { ...listing, page } }))).map(e => {
        const km = at.point && e.lat != null ? Math.round(distanceKm(at.point, e) * 10) / 10 : null;
        const { hint, listings, ...rest } = e;
        listings.sort(cheapest);
        return {
          id: listings.map(l => l.key).join(','), ...rest, kind: kindOf(`${e.name} ${e.venue ?? ''}`, hint),
          km: km > 150 ? null : km,
          listings: listings.map(({ page, ...l }) => listingOut(l, page)),
        };
      }).sort((a, b) => (a.starts ?? '9').localeCompare(b.starts ?? '9') || a.name.localeCompare(b.name));
      return {
        city: at.slug, city_name: cityName(at.slug), point: at.point,
        kinds: KINDS.map(k => ({ ...k, count: all.filter(e => e.kind === k.id).length })).filter(k => k.count),
        events: kind ? all.filter(e => e.kind === kind) : all,
        unavailable: [...unavailable, ...EVENT_BLOCKED],
      };
    },

    async event({ id }) {
      const parts = parseId(id);
      if (!parts) throw new UserError('Pick an event from the list.');
      const parse = { district: districtEvent, highape: highapeEvent };
      const results = await Promise.allSettled(parts.map(async p => ({ ...p, ...parse[p.platform](await eventPage(p.url)) })));
      const unavailable = results.flatMap((r, i) => r.status === 'rejected' ? [{ name: PLATFORMS[parts[i].platform], url: parts[i].url, reason: r.reason.message }] : []);
      const pages = results.flatMap(r => r.value ? [r.value] : []).sort(cheapest);
      const pick = key => pages.map(p => p[key]).find(v => v != null && v.length !== 0) ?? null;
      const event = { id, name: pick('name'), image: pick('image'), starts: pick('starts'), ends: pick('ends'), venue: pick('venue'), area: pick('area'),
        lat: pick('lat'), lon: pick('lon'), km: null, languages: pick('languages') ?? [], age: pick('age') };
      if (pages.length && over(event)) throw new UserError('That event is over.');
      const kind = pages.length ? kindOf(`${event.name} ${event.venue ?? ''}`, pick('hint')) : 'other';
      const facts = [event.venue && `${kind === 'other' ? 'Event' : KINDS.find(k => k.id === kind).label} at ${event.venue}.`, event.languages.length && `In ${event.languages.join(', ')}.`,
        pick('duration') && `Runs ${pick('duration').toLowerCase()}.`].filter(Boolean);
      // Whole facts only, up to 160 characters.
      const about = facts.reduce((s, f) => (`${s} ${f}`.trim().length <= 160 ? `${s} ${f}`.trim() : s), '') || null;
      return {
        ...event, kind, about,
        listings: pages.map(p => listingOut({ platform: p.platform, url: p.url, price_from: p.price_from, price_to: p.price_to, free: p.free, sold_out: p.sold_out })),
        tickets: pages.map(p => ({ platform: p.platform, name: PLATFORMS[p.platform], url: p.url, tiers: p.tiers, fee_note: p.fee_note, source: source(p.url) })),
        unavailable,
      };
    },

    async cities() {
      try {
        return { cities: [...await slugs()].map(slug => ({ slug, name: cityName(slug) })).sort((a, b) => a.name.localeCompare(b.name)), unavailable: [] };
      } catch (err) { return { cities: [], unavailable: [down('District', err, `${BASE}/movies/`)] }; }
    },

    async movies({ q = '', city = '' }) {
      const { failed, slug, located, point } = await where(q, city);
      if (failed) return { movies: [], unavailable: [down('District', failed, `${BASE}/movies/`)] };
      const out = { city: slug, city_name: cityName(slug), from: located, point, movies: [], unavailable: [] };
      try { out.movies = movieList(await get(citiesUrl(slug)), slug); } catch (err) { out.unavailable.push(down('District', err, citiesUrl(slug))); }
      if (!out.movies.length) {
        try {
          out.movies = (await pvrMoviesIn(slug)).movies;
          if (out.movies.length) out.via = 'pvrinox';
          else out.unavailable.push(down(PVR_NAME, new Error('lists no films for this city today.'), PVR_HOME));
        } catch (err) { out.unavailable.push(down(PVR_NAME, err, pvrUrl('v1/booking/content/search'))); }
      }
      return out;
    },

    async shows({ city, movie, lat, lon, from, date }) {
      const slug = citySlug(city);
      let point = lat && lon ? { lat: Number(lat), lon: Number(lon) } : null;
      if (point && !(point.lat >= 6 && point.lat <= 38 && point.lon >= 68 && point.lon <= 98)) throw new UserError('Those coordinates are outside India.');
      if (isPvrMovie(movie)) {
        const chosen = showDate(date);
        try { return await pvrShowsIn(slug, movie, point, from, chosen); } catch (err) {
          if (err instanceof UserError) throw err;
          return { movie: { id: movie, name: '', url: PVR_HOME, poster: null, languages: [] }, info: {}, date: chosen, days: [], cinemas: [], languages: [],
            origin: null, distance_note: null, blocked: BLOCKED, unavailable: [down(PVR_NAME, err, pvrUrl('v1/booking/content/msessions'))],
            source: null, via: 'pvrinox' };
        }
      }
      const { movie: picked, centre } = await movieFor(slug, movieId(movie));
      const out = { movie: picked, info: {}, cinemas: [], languages: [], origin: null, distance_note: null, blocked: BLOCKED,
        unavailable: [], source: { basis: 'live', source_url: picked.url, checked_on: today() } };
      try {
        const data = movieShows(await get(picked.url));
        const places = data.cinemas.filter(c => c.lat != null && c.lon != null);
        const elsewhere = point && ((from && from !== city) || (places.length && Math.min(...places.map(c => distanceKm(point, c))) > FAR_KM));
        if (point && !elsewhere) out.origin = { ...point, kind: 'you' };
        else if (centre) {
          out.origin = { lat: centre.lat, lon: centre.lon, kind: 'centre' };
          out.distance_note = `Distances are from central ${cityName(city)}.`;
        }
        Object.assign(out, { languages: data.languages, info: data.movie });
        out.cinemas = data.cinemas
          .map(c => ({ ...c, km: out.origin && c.lat != null && c.lon != null ? Math.round(distanceKm(out.origin, c) * 10) / 10 : null }))
          .sort((a, b) => (a.km ?? Infinity) - (b.km ?? Infinity) || a.name.localeCompare(b.name));
      } catch (err) { out.unavailable.push(down('District', err, picked.url)); }
      return out;
    },

    async seats({ city, movie, show }) {
      const slug = citySlug(city);
      if (isPvrMovie(movie)) {
        if (!pvrShowKey(show)) throw new UserError('Pick a show.');
        try { return await pvrSeatsIn(slug, movie, show); } catch (err) {
          if (err instanceof UserError) throw err;
          return { cinema: null, show: null, link: null, sections: [], map: null,
            unavailable: [down(PVR_NAME, err, pvrUrl('v1/booking/ticketing/seatlayout'))], source: null, via: 'pvrinox' };
        }
      }
      const showId = match(show, /^\d{1,10}-\d{1,10}$/, 'Pick a show.');
      const { movie: picked, centre } = await movieFor(slug, movieId(movie));
      let found;
      try { found = await districtShow(picked, showId); } catch (err) {
        if (err instanceof UserError) throw err;
        return { map: null, sections: [], unavailable: [down('District', err, picked.url)] };
      }
      const chain = chainFor(found.cinema.name);
      const out = { cinema: found.cinema.name, show: found.show, link: found.show.link ?? picked.url, sections: found.show.areas, map: null, unavailable: [],
        source: { basis: 'live', source_url: picked.url, checked_on: today() } };
      if (chain) {
        try { out.map = await chainMap(chain, picked, found.cinema, found.show, centre); }
        catch (err) { out.unavailable.push(down(chainName(chain), err, chainHome(chain))); }
      }
      return out;
    },

    async offers() {
      const live = liveOffers(OFFERS, today());
      const names = offerNames(live);
      return { offers: live.map(o => ({ id: o.id, name: names.get(o.id), platform: platformName(o.platform), key: o.platform,
        bank: o.provider, card: o.instrument.replace(/ (Kotak )?credit card.*/, ''), benefit: benefit(o), image: o.image ?? null })) };
    },

    // Card savings on a price the visitor read on the booking app.
    async cards({ price, count = '2', date = today() }) {
      const each = Number(price), n = Number(count);
      if (!(each >= 1 && each <= 10000)) throw new UserError('Enter the price of one ticket, from ₹1 to ₹10,000.');
      if (!Number.isInteger(n) || n < 1 || n > 10) throw new UserError('Choose 1 to 10 tickets.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw new UserError('Pick the date of the show.');
      const prices = Array(n).fill(each), total = Math.round(each * n * 100) / 100;
      return { total, cards: liveOffers(OFFERS, today()).map(o => {
        const { saving, reason } = judge(o, { platform: o.platform, prices, date, today: today() });
        return { id: o.id, saving, reason, pay: Math.round((total - (saving ?? 0)) * 100) / 100 };
      }) };
    },

    // Either seats (ids from the seat map) or picks ("code:count" per District section).
    async price(p) {
      const city = citySlug(p.city);
      let ids = null, picks = null;
      if (p.seats) {
        ids = match(p.seats, /^\d{1,2}-\d{1,3}-\d{1,3}(,\d{1,2}-\d{1,3}-\d{1,3}){0,9}$/, 'Pick 1 to 10 seats.').split(',');
        if (new Set(ids).size !== ids.length) throw new UserError('The same seat was picked twice.');
      } else {
        picks = match(p.picks, /^[A-Za-z0-9_]{1,12}:([1-9]|10)(,[A-Za-z0-9_]{1,12}:([1-9]|10)){0,9}$/, 'Pick a seat section and 1 to 10 tickets.')
          .split(',').map(x => x.split(':'));
        if (picks.reduce((n, [, c]) => n + Number(c), 0) > 10) throw new UserError('Choose 1 to 10 tickets.');
      }
      // A saved card whose offer has since been removed is ignored.
      const cards = String(p.cards ?? '').split(',');
      const live = liveOffers(OFFERS, today());
      const held = live.filter(o => cards.includes(o.id)), names = offerNames(live);
      const fees = { district: fee(p.fee_district), miraj: fee(p.fee_miraj), moviemax: fee(p.fee_moviemax), pvrinox: fee(p.fee_pvrinox) };
      const optionFor = (show, platform, name, url, source_url, items) => ({
        platform, name, url, items, source: { basis: 'live', source_url, checked_on: today() },
        ...quote({ items, fee: fees[platform], offers: held, names, platform, date: show.date, today: today() }),
        cards: Object.fromEntries(live.map(o => judge(o, { platform, prices: items.flatMap(i => Array(i.count).fill(i.price)), date: show.date, today: today() }))
          .filter(r => r.offer.platform === platform).map(r => [r.offer.id, { saving: r.saving, reason: r.reason }])),
      });

      if (isPvrMovie(p.movie)) {
        if (!pvrShowKey(p.show)) throw new UserError('Pick a show.');
        let got;
        try { got = await pvrSeatsIn(city, p.movie, p.show); } catch (err) {
          if (err instanceof UserError) throw err;
          return { movie: '', cinema: '', show: null, options: [],
            unavailable: [down(PVR_NAME, err, pvrUrl('v1/booking/ticketing/seatlayout'))] };
        }
        const areas = pvrSections(got.map);
        const wanted = ids ? pickedSeats(got.map, ids) : picks.map(([code, count]) => {
          const area = areas.find(a => a.code === code);
          if (!area) throw new UserError('That seat section is no longer listed. Load the show again.');
          if (!(area.price > 0)) throw new UserError('PVR INOX does not publish a price for that section.');
          return { label: area.label, price: area.price, tax: area.tax, fee: area.fee, count: Number(count) };
        });
        const option = optionFor(got.show, 'pvrinox', PVR_NAME, PVR_HOME, got.map.source_url, wanted);
        return { movie: got.movie, cinema: got.cinema, show: got.show, options: [option], unavailable: [] };
      }

      const id = movieId(p.movie);
      const showId = match(p.show, /^\d{1,10}-\d{1,10}$/, 'Pick a show.');
      const { movie, centre } = await movieFor(city, id);

      let cinema, show;
      try { ({ cinema, show } = await districtShow(movie, showId)); } catch (err) {
        if (err instanceof UserError) throw err;
        return { options: [], unavailable: [down('District', err, movie.url)] };
      }
      const option = (platform, name, url, source_url, items) => optionFor(show, platform, name, url, source_url, items);
      const chain = chainFor(cinema.name);
      const unavailable = [], options = [];
      let map = null;
      if (chain) {
        try { map = await chainMap(chain, movie, cinema, show, centre); }
        catch (err) { unavailable.push(down(chainName(chain), err, chainHome(chain))); }
      }
      if (ids && !map) throw new UserError('The seat map for this show cannot be read now. Pick a section instead.');

      const wanted = ids ? pickedSeats(map, ids) : picks.map(([code, count]) => {
        const area = show.areas.find(a => a.code === code);
        if (!area) throw new UserError('That seat section is no longer listed. Load the show again.');
        return { label: area.label, price: area.price, count: Number(count) };
      });

      // District by section name; the direct figures come from the map itself.
      const fromDistrict = wanted.map(w => {
        const area = ids ? findSection(show.areas, w.label) : w;
        return area?.price > 0 ? { label: w.label, price: area.price, count: w.count } : null;
      });
      if (fromDistrict.every(Boolean)) options.push(option('district', 'District', show.link ?? movie.url, movie.url, fromDistrict));
      else unavailable.push({ name: 'District', url: show.link ?? movie.url, reason: 'No published price for one of these sections, or District names it differently.' });
      if (map) {
        const fromChain = ids ? wanted : wanted.map(w => {
          const s = findSection(map.sections, w.label);
          return s && { label: w.label, price: s.price, tax: s.tax, fee: s.fee, count: w.count };
        });
        if (fromChain.every(Boolean)) options.push(option(map.platform, map.name, map.url, map.source_url, fromChain));
        else unavailable.push({ name: map.name, url: map.url, reason: 'This section has a different name or several prices on the chain’s own site.' });
      }
      options.sort((a, b) => a.slip.total - b.slip.total);
      return { movie: movie.name, cinema: cinema.name, show, options, unavailable };
    },
  };
}

export default createRoutes();
