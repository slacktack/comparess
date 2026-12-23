// Parsers for District's public pages. Every shape problem throws ShapeError.
export const BASE = 'https://www.district.in';
export const CITY_SITEMAP = 'https://cdn.district.in/sitemap/sitemap-movies-city.xml';

export class ShapeError extends Error {}

export const citiesUrl = slug => `${BASE}/movies/${slug}-movie-tickets`;

export function citySlugs(xml) {
  const slugs = new Set([...xml.matchAll(/<loc>https:\/\/www\.district\.in\/movies\/([a-z0-9-]+)-movie-tickets<\/loc>/g)].map(m => m[1]));
  if (!slugs.size) throw new ShapeError('District city list changed shape');
  return slugs;
}

const ALIAS = { bangalore: 'bengaluru', gurugram: 'gurgaon', delhi: 'new-delhi', mysore: 'mysuru', bombay: 'mumbai', cochin: 'kochi' };

export function matchCity(slugs, names) {
  for (const name of names) {
    const s = String(name ?? '').toLowerCase()
      .replace(/\b(district|urban|rural|division|taluk|tehsil|municipal corporation|corporation|suburban)\b/g, ' ')
      .replace(/[^a-z0-9]+/g, ' ').trim().replace(/ /g, '-');
    for (const c of [ALIAS[s], s, s.replace(/-city$/, '')]) if (c && slugs.has(c)) return c;
  }
  return null;
}

const IMAGE_HOSTS = new Set(['cdn.district.in', 'assetscdn1.paytm.com']);
export function safeImage(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && IMAGE_HOSTS.has(u.hostname) ? u.href : null;
  } catch { return null; }
}

const pageState = html => {
  try { return JSON.parse(html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)[1]).props.pageProps.data.serverState; } catch { return null; }
};
const ldJson = html => [...html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].flatMap(([, body]) => {
  try { return [JSON.parse(body)]; } catch { return []; }
});
const text = v => (typeof v === 'string' && v.trim() ? v.trim() : null);
const minutes = v => (Number.isInteger(v) && v > 0 ? v : null);

export const cityName = slug => slug.split('-').map(w => w[0].toUpperCase() + w.slice(1)).join(' ');

// District's own centre point for the city, or null.
export function cityCentre(html) {
  const l = pageState(html)?.locationData;
  return Number.isFinite(l?.lat) && Number.isFinite(l?.long) ? { lat: l.lat, lon: l.long, name: text(l.cityName) } : null;
}

export function movieList(html, slug) {
  const movies = new Map();
  const extra = new Map((pageState(html)?.EDSResponse?.rails ?? []).flatMap(r => r?.items ?? [])
    .map(i => i?.ItemDetails?.MovieData).filter(Boolean).map(m => [String(m.movie_id), m]));
  for (const json of ldJson(html)) {
    if (json?.['@type'] !== 'ItemList' || !Array.isArray(json.itemListElement)) continue;
    for (const entry of json.itemListElement) {
      const item = entry?.item ?? entry;
      const m = String(item?.url ?? '').match(/^https:\/\/www\.district\.in\/movies\/([a-z0-9-]+)-movie-tickets(?:-in-[a-z0-9-]+)?-MV(\d+)$/);
      if (!m || !item.name) continue;
      const x = extra.get(m[2]);
      movies.set(m[2], {
        id: m[2], name: String(item.name), url: `${BASE}/movies/${m[1]}-movie-tickets-in-${slug}-MV${m[2]}`,
        poster: safeImage(item.image ?? x?.image), certificate: text(x?.censor), minutes: minutes(x?.Duration),
        languages: [...new Set((x?.movie_variants ?? []).map(v => text(v?.language)).filter(Boolean))],
      });
    }
  }
  if (!movies.size) throw new ShapeError('District movie list changed shape');
  return [...movies.values()];
}

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const price = v => (num(v) > 0 ? v : null);

function session(s, links) {
  if (!s?.sid || !s.cid || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s.showTimeISO ?? '') || !Array.isArray(s.areas)) return null;
  return {
    id: `${s.cid}-${s.sid}`, start: s.showTimeISO, date: s.showTimeISO.slice(0, 10), time: s.showTimeISO.slice(11, 16),
    language: s.lang ?? null, format: s.scrnFmt ?? null, screen: s.audi ?? null, link: links(s.encSessionId),
    areas: s.areas.filter(a => a?.code).map(a => ({ code: String(a.code), label: String(a.label ?? a.code), price: price(a.price), left: num(a.sAvail), total: num(a.sTotal) })),
  };
}

// District lists only some show links on the page; they differ by session id alone.
// We only hand these to the user, never fetch them.
function seatLinks(html) {
  const templates = new Set([...html.matchAll(/https:\/\/www\.district\.in\/movies\/seat-layout\/[^"\s<]+/g)]
    .map(([raw]) => raw.replace(/\\u0026/g, '&').replace(/&amp;/g, '&').replace(/encsessionid=[^&]+/, 'encsessionid=*')));
  const [template] = templates;
  return id => (templates.size === 1 && template.includes('*') && /^[\w-]+$/.test(id ?? '') ? template.replace('*', id) : null);
}

function movieInfo(m, group) {
  if (!m) return { languages: [] };
  return {
    poster: safeImage(m.poster), certificate: text(m.censor), running_time: text(m.duration_as_string),
    languages: (Array.isArray(m.languages) ? m.languages : []).map(text).filter(Boolean),
    genres: (Array.isArray(m.genre) ? m.genre : []).map(text).filter(Boolean),
    release_date: /^\d{4}-\d{2}-\d{2}$/.test(m.release_date ?? '') ? m.release_date : null,
    cast: (Array.isArray(m.cast_info) ? m.cast_info : []).map(c => text(c?.cast_name)).filter(Boolean).slice(0, 8),
    ratings: (Array.isArray(m.ratings) ? m.ratings : []).map(r => ({ source: text(r?.dwh_source?.name), value: text(String(r?.value ?? '')), out_of: text(String(r?.dwh_source?.rating_base ?? '')) }))
      .filter(r => r.source && r.value && r.out_of),
  };
}

export function movieShows(html) {
  const state = pageState(html);
  if (!state) throw new ShapeError('District page changed shape');
  const block = Object.values(state.movieSessions ?? {})[0];
  if (!Array.isArray(block?.arrangedSessions)) throw new ShapeError('District page has no show list in the expected place');
  const links = seatLinks(html);
  const cinemas = block.arrangedSessions.map(x => ({
    id: String(x?.data?.id ?? ''), name: x?.data?.name ?? null, address: x?.data?.address ?? '', logo: safeImage(x?.data?.cinemaLogoUrl),
    lat: num(x?.data?.latitude ?? x?.data?.lat), lon: num(x?.data?.longitude ?? x?.data?.lon),
    shows: (Array.isArray(x?.sessions) ? x.sessions : []).map(s => session(s, links)).filter(Boolean),
  })).filter(c => c.id && c.name && c.shows.length);
  if (block.arrangedSessions.length && !cinemas.length) throw new ShapeError('District show entries changed shape');
  const info = Object.values(state.movieContents ?? {})[0];
  const languages = [...new Set((info?.languageFormatGroups ?? []).map(g => g.language).filter(Boolean))];
  return { cinemas, languages, movie: movieInfo(block.meta?.movie) };
}
