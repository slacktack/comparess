// Run by hand to renew data/stations.json and data/cng.json: node refresh.mjs
import { writeFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const CNG_PAGE = 'https://pngrb.gov.in/eng-web/png-cng-prices.html';
const save = (name, value) => writeFileSync(new URL(`./data/${name}.json`, import.meta.url), JSON.stringify(value));
const headers = { 'user-agent': 'New-Compares/0.1 (local prototype)' };
const text = html => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();

// The newest month's CNG table comes first on the page.
export function parseCng(html) {
  const table = html.match(/<table[\s\S]*?<\/table>/)?.[0] ?? '';
  const [head, ...rows] = [...table.matchAll(/<tr[\s\S]*?<\/tr>/g)].map(([r]) => [...r.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map(m => text(m[1])));
  const at = name => head.findIndex(h => h.startsWith(name));
  const [seller, area, district, state, since, price] = ['Name of CGD', 'GA Name', 'District', 'State', 'Last Price', 'Retail Selling Price (Rs./kg)'].map(at);
  if ([seller, area, district, state, since, price].includes(-1)) throw new Error('The CNG table has changed shape');
  return rows.map(r => ({ seller: r[seller], area: r[area], district: r[district], state: r[state], since: r[since], price: Number(r[price]) }))
    .filter(r => r.price > 40 && r.price < 200 && r.district);
}

const inRing = (ring, x, y) => ring.reduce((inside, [x1, y1], i) => {
  const [x2, y2] = ring[i ? i - 1 : ring.length - 1];
  return (y1 > y) !== (y2 > y) && x < (x2 - x1) * (y - y1) / (y2 - y1) + x1 ? !inside : inside;
}, false);

// Returns (lat, lon) -> boundary name, from a geoBoundaries file.
export function areaFinder(geojson) {
  const areas = geojson.features.map(f => {
    const rings = f.geometry.type === 'Polygon' ? f.geometry.coordinates : f.geometry.coordinates.flat();
    const xs = rings.flat().map(p => p[0]), ys = rings.flat().map(p => p[1]);
    return { name: f.properties.shapeName, rings, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  });
  const at = (x, y) => areas.find(a => x >= a.box[0] && y >= a.box[1] && x <= a.box[2] && y <= a.box[3]
    && a.rings.reduce((inside, ring) => inside !== inRing(ring, x, y), false))?.name ?? null;
  // Simplified borders miss some coastal points, so look about 3 km around too.
  return (lat, lon) => {
    for (const [dx, dy] of [[0, 0], [.03, 0], [-.03, 0], [0, .03], [0, -.03]]) {
      const name = at(lon + dx, lat + dy);
      if (name) return name;
    }
    return null;
  };
}

export function placeStations(stations, states, districts) {
  const state = areaFinder(states), district = areaFinder(districts);
  return stations.map(s => ({ ...s, district: district(s.lat, s.lon), state: state(s.lat, s.lon) }));
}

// geoBoundaries gbOpen: states are CC BY 2.5 IN (DataMeet), districts are ODbL (Pathways Data, LGD).
async function boundaries(level) {
  const get = async url => {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(120000) });
    if (!res.ok) throw new Error(`geoBoundaries answered ${res.status}`);
    return res.json();
  };
  return get((await get(`https://www.geoboundaries.org/api/current/gbOpen/IND/${level}/`)).simplifiedGeometryGeoJSON);
}

async function overpass(kind) {
  const query = `[out:json][timeout:540][maxsize:1000000000];area['ISO3166-1'='IN'][admin_level=2]->.a;nwr[amenity=${kind}](area.a);out center tags;`;
  for (let left = 4; ; left--) {
    const res = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', headers, body: new URLSearchParams({ data: query }), signal: AbortSignal.timeout(600000) });
    const json = res.ok ? await res.json() : null;
    if (json?.elements?.length && !json.remark) return json;
    if (!left) throw new Error(`OpenStreetMap answered ${res.status} for ${kind}`);
    await new Promise(r => setTimeout(r, 60000));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  // sources.mjs reads both files as it loads, so a first run needs placeholders.
  if (!existsSync(new URL('./data/stations.json', import.meta.url))) save('stations', { stations: [] });
  if (!existsSync(new URL('./data/cng.json', import.meta.url))) save('cng', { areas: [] });
  const { parseStations, today } = await import('./sources.mjs');
  const res = await fetch(CNG_PAGE, { headers });
  if (!res.ok) throw new Error(`pngrb.gov.in answered ${res.status}`);
  const areas = parseCng(await res.text());
  if (areas.length < 300) throw new Error(`Only ${areas.length} CNG rows, file not replaced`);
  save('cng', { source_url: CNG_PAGE, checked_on: today(), areas });
  const stations = [];
  for (const kind of ['fuel', 'charging_station']) stations.push(...parseStations(await overpass(kind)));
  if (stations.length < 15000) throw new Error(`Only ${stations.length} stations, file not replaced`);
  const placed = placeStations(stations, await boundaries('ADM1'), await boundaries('ADM2'));
  save('stations', { source: 'OpenStreetMap contributors, ODbL. Areas from geoBoundaries', checked_on: today(), stations: placed });
  console.log(`${areas.length} CNG areas, ${stations.length} stations`);
}
