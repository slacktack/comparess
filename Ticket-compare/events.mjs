// Events from District and HighApe: URL builders, parsers and the cross-site merge.
import { distanceKm } from '../shared/geo.mjs';
import { BASE, ShapeError } from './district.mjs';

export const EVENT_SITEMAPS = {
  cities: 'https://cdn.district.in/sitemap/event-upcoming-city-pages.xml',
  genres: 'https://cdn.district.in/sitemap/event-genre-city-pages.xml',
};
const HIGHAPE = 'https://highape.com';
export const PLATFORMS = { district: 'District', highape: 'HighApe' };

export const KINDS = [['comedy', 'Comedy'], ['music', 'Music'], ['theatre', 'Theatre'], ['festival', 'Festivals'], ['workshop', 'Workshops'], ['sport', 'Sports'], ['nightlife', 'Nightlife'], ['other', 'Other']]
  .map(([id, label]) => ({ id, label }));

// District genre page to our kind. "performances" only says it is on a stage.
export const GENRES = { comedy: 'comedy', music: 'music', theatre: 'theatre', nightlife: 'nightlife', sports: 'sport', 'fests-fairs': 'festival', 'fitness-events': 'sport', performances: null };

const HIGHAPE_CITY = { bengaluru: 'bangalore', mumbai: 'mumbai', 'navi-mumbai': 'mumbai', thane: 'mumbai', pune: 'pune', hyderabad: 'hyderabad', chennai: 'chennai', goa: 'goa',
  'new-delhi': 'delhi-ncr', gurgaon: 'delhi-ncr', noida: 'delhi-ncr', 'greater-noida': 'delhi-ncr', ghaziabad: 'delhi-ncr', faridabad: 'delhi-ncr' };
export const highapeCity = slug => HIGHAPE_CITY[slug] ?? null;

export const districtCityUrl = city => `${BASE}/events/upcoming-events-in-${city}`;
export const districtGenreUrl = (genre, city) => `${BASE}/events/${genre}-in-${city}-book-tickets`;
export const highapeCityUrl = city => `${HIGHAPE}/${city}`;

const SLUG = /^[a-z0-9_-]{3,200}$/;
const eventUrl = {
  district: ([slug]) => `${BASE}/events/${slug}-buy-tickets`,
  highape: ([city, slug]) => `${HIGHAPE}/${city}/events/${slug}`,
};

// "district~slug,highape~city~slug". Only these patterns ever become a URL.
export function parseId(id) {
  const seen = new Set();
  const parts = String(id ?? '').slice(0, 600).split(',').map(pair => {
    const [platform, ...rest] = pair.split('~');
    const ok = !seen.has(platform) && (platform === 'district' ? rest.length === 1
      : platform === 'highape' && rest.length === 2 && Object.values(HIGHAPE_CITY).includes(rest[0])) && rest.every(x => SLUG.test(x));
    seen.add(platform);
    return ok ? { platform, key: pair, url: eventUrl[platform](rest) } : null;
  });
  return parts.every(Boolean) ? parts : null;
}

const IMAGE_HOSTS = new Set(['cdn.district.in', 'highape.blr1.cdn.digitaloceanspaces.com']);
export function eventImage(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && IMAGE_HOSTS.has(u.hostname) && /\.(jpe?g|png|webp|avif)$/i.test(u.pathname) ? u.href : null;
  } catch { return null; }
}

const str = v => (typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ') : null);
const num = v => { const n = typeof v === 'string' && v.trim() ? Number(v) : v; return Number.isFinite(n) ? n : null; };
const point = (lat, lon) => (num(lat) > 6 && num(lon) > 68 ? { lat: num(lat), lon: num(lon) } : { lat: null, lon: null });
export const ist = ms => (Number.isFinite(ms) ? new Date(ms + 19800e3).toISOString().slice(0, 16) : null);

const ldJson = html => [...html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].flatMap(([, body]) => {
  try { return [JSON.parse(body)]; } catch { return []; }
});

// Both sites stream their page data as string chunks.
const flight = html => [...html.matchAll(/self\.__next_f\.push\(\[1,("[\s\S]*?")\]\)<\/script>/g)].map(m => {
  try { return JSON.parse(m[1]); } catch { return ''; }
}).join('');

// Every JSON object that follows `"name":` in the text.
function objectsAfter(text, name) {
  const out = [];
  for (let at = text.indexOf(`"${name}":{`); at >= 0; at = text.indexOf(`"${name}":{`, at + 1)) {
    const start = at + name.length + 3;
    for (let i = start, depth = 0, quoted = false; i < text.length; i++) {
      const c = text[i];
      if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false; }
      else if (c === '"') quoted = true;
      else if (c === '{' || c === '[') depth++;
      else if ((c === '}' || c === ']') && !--depth) {
        try { out.push(JSON.parse(text.slice(start, i + 1))); } catch {}
        break;
      }
    }
  }
  return out;
}

export function kindOf(text, hint = null) {
  const t = String(text).toLowerCase();
  if (/workshop|masterclass|master class|pottery|baking class/.test(t)) return 'workshop';
  if (/comedy|stand[ -]?up|\bcomic\b/.test(t)) return 'comedy';
  if (/tour package|\btrip\b|\btrek\b/.test(t)) return 'other';
  if (hint) return hint;
  if (/\bvs\.?\s|marathon|\brun\b|cricket|football|pickleball|badminton|\brac(e|es|ing)\b|turf club|hyrox/.test(t)) return 'sport';
  if (/theatre|theater|\bplay\b|\bmusical\b/.test(t)) return 'theatre';
  if (/new year|\bnye\b|\bparty\b|\bdj\b|\bclub\b|ladies night|bollywood night|\bbash\b/.test(t)) return 'nightlife';
  if (/\bfest(ival)?\b|carnival|\bmela\b/.test(t)) return 'festival';
  if (/concert|live in|\btour\b|unplugged|sufi|\bjazz\b|\bgig\b|\bband\b|music/.test(t)) return 'music';
  return /\bnight\b/.test(t) ? 'nightlife' : 'other';
}

const availability = v => (/SoldOut/.test(v ?? '') ? true : /InStock|LimitedAvailability/.test(v ?? '') ? false : null);

// "₹799" is one price, "₹1499 onwards" only a floor.
function priceText(label) {
  const s = String(label ?? '').trim();
  if (/^free$/i.test(s)) return { price_from: 0, price_to: 0, free: true };
  const m = s.match(/^₹\s?([\d,]+(?:\.\d+)?)( onwards)?$/);
  const price = m ? Number(m[1].replace(/,/g, '')) : null;
  return { price_from: price || null, price_to: price && !m[2] ? price : null, free: false };
}

// District city or genre page. `max` drops events District itself places far from the city.
export function districtList(html, genre = null, max = 80) {
  const stock = new Map(ldJson(html).filter(j => j?.['@type'] === 'ItemList').flatMap(j => j.itemListElement ?? [])
    .map(e => [e?.item?.url, availability(e?.item?.offers?.availability)]));
  const data = objectsAfter(flight(html), 'EventData').filter(e => e.event_slug);
  if (!data.length && !genre) throw new ShapeError('District events page changed shape');
  const out = new Map();
  for (const e of data) {
    const slug = String(e.event_slug), name = str(e.name);
    if (!name || !SLUG.test(slug) || e.distance > max) continue;
    const url = eventUrl.district([slug]);
    out.set(slug, {
      name, hint: GENRES[genre] ?? null, image: eventImage(e.image), starts: ist(e.start_time_epoch * 1000), ends: ist(e.end_time_epoch * 1000),
      venue: str(e.venue_name), area: str(e.locality), ...point(e.lat, e.long), languages: [], age: null,
      listing: { platform: 'district', key: `district~${slug}`, url, ...priceText(e.price_string), sold_out: stock.get(url) ?? null },
    });
  }
  return [...out.values()];
}

const local = v => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}[\d:.]*\+05:30$/.test(v ?? '') ? v.slice(0, 16) : null);
const middle = list => list.sort((a, b) => a - b)[list.length >> 1];

export function highapeList(html) {
  const [listing] = objectsAfter(flight(html), 'initialListing');
  if (!Array.isArray(listing?.events)) throw new ShapeError('HighApe city page changed shape');
  const events = listing.events.flatMap(e => {
    const m = String(e?.href ?? '').match(/^\/([a-z-]+)\/events\/([a-z0-9_-]+)$/);
    const name = str(e?.title);
    if (!m || !name || !parseId(`highape~${m[1]}~${m[2]}`)) return [];
    // "Free" on a listing that cannot be booked is a placeholder.
    const price = priceText(e.bookingEnabled === false && /^free$/i.test(e.priceLabel) ? null : e.priceLabel);
    return [{
      name, hint: null, image: eventImage(e.image), starts: local(e.start), ends: null, venue: str(e.venue), area: str(e.locality), ...point(e.lat, e.lng), languages: [], age: null,
      // HighApe's label is its lowest price, never the only one.
      listing: { platform: 'highape', key: `highape~${m[1]}~${m[2]}`, url: eventUrl.highape([m[1], m[2]]), ...price, price_to: price.free ? 0 : null, sold_out: null },
    }];
  });
  // A city page also carries trips and events elsewhere.
  const placed = events.filter(e => e.lat != null);
  if (!placed.length) return events;
  const centre = { lat: middle(placed.map(e => e.lat)), lon: middle(placed.map(e => e.lon)) };
  return events.filter(e => e.lat == null || distanceKm(centre, e) <= 80);
}

export const districtSlugs = xml => new Set([...xml.matchAll(/\/events\/upcoming-events-in-([a-z0-9-]+)</g)].map(m => m[1]));
export const genrePages = xml => new Set([...xml.matchAll(/\/events\/([a-z-]+?)-in-([a-z0-9-]+)-book-tickets</g)].map(m => `${m[1]} ${m[2]}`));

const clean = s => String(s ?? '').toLowerCase().normalize('NFKD').replace(/['’\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ')
  .replace(/\b(the|bengaluru|bangalore|mumbai)\b/g, ' ').trim().replace(/ +/g, ' ');

function sameVenue(a, b) {
  const km = a.lat != null && b.lat != null ? distanceKm(a, b) : null;
  if (km != null && km > 1.5) return false;
  const x = clean(a.venue), y = clean(b.venue);
  return (km != null && km <= 0.3) || Boolean(x && y && (` ${x} `.startsWith(` ${y} `) || ` ${y} `.startsWith(` ${x} `)));
}

// "Paradise 2027 - ..." names itself before the dash; all-generic openings do not count.
const GENERIC = /^(new|year|years|eve|nye|20\d\d|party|night|biggest|celebration|christmas|bash|live|open|air|mic|comedy|show|standup|stand|up|ladies|bollywood|saturday|friday|sunday)$/;
function head(name) {
  const words = clean(name.split(/\s[|–—-]\s|[:|–—]/)[0]).split(' ');
  return words.length >= 2 && words.some(w => !GENERIC.test(w)) ? words.join(' ') : null;
}

// Same name, opening or headline, same day, within 90 minutes, same place.
export function sameEvent(a, b) {
  if (!a.starts || !b.starts || a.starts.slice(0, 10) !== b.starts.slice(0, 10)) return false;
  if (Math.abs(Date.parse(`${a.starts}Z`) - Date.parse(`${b.starts}Z`)) > 90 * 60e3) return false;
  const [short, long] = [clean(a.name), clean(b.name)].sort((x, y) => x.length - y.length);
  const opens = short.split(' ').length >= 3 && long.startsWith(`${short} `);
  if (!short || (short !== long && !opens && !(head(a.name) && head(a.name) === head(b.name)))) return false;
  return sameVenue(a, b);
}

export const cheapest = (a, b) => (a.price_from ?? Infinity) - (b.price_from ?? Infinity);

export function merge(found) {
  const out = [];
  for (const { listing, ...e } of found) {
    const into = out.find(o => !o.listings.some(l => l.platform === listing.platform) && sameEvent(o, e));
    if (!into) { out.push({ ...e, listings: [listing] }); continue; }
    for (const key of ['hint', 'image', 'ends', 'venue', 'area', 'lat', 'lon', 'age']) into[key] ??= e[key];
    into.listings.push(listing);
  }
  return out;
}

export function districtEvent(html) {
  const ld = ldJson(html).find(j => j?.['@type'] === 'Event');
  if (!ld?.name) throw new ShapeError('District event page changed shape');
  const text = flight(html);
  const guide = key => text.match(new RegExp(`"type":"${key}","heading":"[^"]*","(?:subheading|value)":"([^"]*)"`))?.[1];
  const age = guide('age_restriction_entry');
  const offers = ld.offers ?? {};
  const tiers = (offers.offers ?? []).map(o => ({ label: str(o?.name) ?? 'Ticket', price: num(o?.price), sold_out: availability(o?.availability) }));
  const from = num(offers.lowPrice ?? offers.price);
  const keywords = html.match(/<meta name="keywords" content="([^"]*)"/)?.[1] ?? '';
  return {
    name: str(ld.name), hint: /comedy|standup/i.test(keywords) ? 'comedy' : null, image: eventImage([ld.image].flat()[0]),
    starts: ist(Date.parse(ld.startDate)), ends: ist(Date.parse(ld.endDate)), venue: str(ld.location?.name), area: null,
    ...point(ld.location?.geo?.latitude, ld.location?.geo?.longitude),
    languages: (guide('language') ?? '').split(',').map(str).filter(Boolean), age: age === 'all_ages' ? 'All ages' : /^\d{1,2}$/.test(age) ? `${age}+` : null,
    price_from: from, price_to: num(offers.highPrice ?? offers.price), free: from === 0,
    sold_out: tiers.length ? (tiers.every(t => t.sold_out === true) ? true : tiers.some(t => t.sold_out === false) ? false : null) : availability(offers.availability),
    tiers, duration: str(guide('event_duration')), fee_note: 'District adds its booking fee at checkout.',
  };
}

export function highapeEvent(html) {
  const ld = ldJson(html).find(j => j?.['@type'] === 'Event');
  if (!ld?.name) throw new ShapeError('HighApe event page changed shape');
  const text = flight(html);
  const data = objectsAfter(text, 'event').find(e => e.permalink && 'booking' in e) ?? {};
  // HighApe leaves zero prices out: bookable with no price is what its lists call "Free".
  const from = data.booking ? num(data.min_price) ?? 0 : null, to = data.booking ? num(data.max_price) ?? from : null;
  const sold_out = availability(ld.offers?.availability);
  const categories = (text.match(/"categories":(\["[^\]]*\])/)?.[1] ?? '').toLowerCase();
  return {
    name: str(ld.name), hint: /comedy/.test(categories) ? 'comedy' : null, image: eventImage([ld.image].flat()[0]),
    starts: local(ld.startDate), ends: local(ld.endDate), venue: str(ld.location?.name), area: str(data.venue?.locality?.name ?? data.venue?.locality),
    ...point(ld.location?.geo?.latitude, ld.location?.geo?.longitude), languages: [], age: null,
    price_from: from, price_to: to, free: from === 0, sold_out,
    tiers: from == null ? [] : [{ label: from === 0 ? 'Free entry' : 'Lowest price', price: from, sold_out: null }], duration: null,
    fee_note: from === 0 ? 'HighApe lists this as free. Entry may be by guestlist, with conditions on its page.' : /internet handling fee/i.test(text) ? 'HighApe says an internet handling fee per ticket is added at checkout.' : 'Any booking fee is added at checkout.',
  };
}
