import { esc } from './ui.js';
import { style } from './map-style.js';

const CDN = 'https://unpkg.com/maplibre-gl@5.6.0/dist/maplibre-gl';
const FAILED = 'The map did not load. The list has the same places.';
let loading;
const maplibre = () => loading ??= new Promise((done, fail) => {
  const tag = (name, props) => document.head.append(Object.assign(document.createElement(name), { crossOrigin: '', ...props }));
  tag('link', { rel: 'stylesheet', href: `${CDN}.css`, integrity: 'sha384-Nq6PQ+9vJPvw7U/VfDELyrWoGQMsy0gi6QShhaSrGzkpF5KkM40csg2leky+YMTd' });
  tag('script', { src: `${CDN}.js`, integrity: 'sha384-GfxBM9x46BaAFxtCq39Fxir8fNZ4VDnwgfi6Kzi5/F1tAFsm0amuuV8kd+Pxzuf/', onload: () => done(window.maplibregl), onerror: () => fail(new Error(FAILED)) });
}).catch(err => { loading = null; throw err; });

// Browsers allow only a few live maps, so replaced ones are closed.
const open = new Set();
function closeOld() {
  for (const map of open) if (!map.getContainer().isConnected) { map.remove(); open.delete(map); }
}

function draw(host, gl, options) {
  closeOld();
  host.classList.add('map');
  try {
    const map = new gl.Map({ container: host, style, maxPitch: 60, ...options });
    open.add(map);
    map.addControl(new gl.NavigationControl({ visualizePitch: true }), 'top-right');
    return map;
  } catch { throw new Error(FAILED); }
}

// A map with a pin fixed at its centre. onMove({ lat, lon }, close) runs whenever the map stops.
export async function pickPoint(host, start, onMove) {
  const gl = await maplibre();
  const map = draw(host, gl, { center: start ? [start.lon, start.lat] : [79.5, 22.5], zoom: start ? 15 : 3.6 });
  const tell = () => { const { lat, lng } = map.getCenter(); onMove({ lat, lon: lng }, map.getZoom() >= 11); };
  map.on('moveend', tell);
  if (start) tell();
}

// points: [{ lat, lon, text, title, id, kind, best }]. `line` is a route as [lon, lat] pairs.
// onPick(id) runs on click or Enter. Returns select(id).
export async function showMap(host, you, points, onPick = () => {}, { line } = {}) {
  const gl = await maplibre();
  const all = [you, ...points].map(p => [p.lon, p.lat]).concat(line ?? []);
  const lons = all.map(p => p[0]), lats = all.map(p => p[1]);
  const map = draw(host, gl, {
    cooperativeGestures: true, pitch: line ? 0 : 35,
    bounds: [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]],
    fitBoundsOptions: { padding: line ? { top: 60, bottom: 60, left: 50, right: 90 } : 50, maxZoom: 15.5, pitch: line ? 0 : 35 },
  });
  if (line) map.on('load', () => {
    map.addSource('route', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } } });
    const layout = { 'line-cap': 'round', 'line-join': 'round' };
    map.addLayer({ id: 'route-edge', type: 'line', source: 'route', layout, paint: { 'line-color': '#1a2580', 'line-width': 9 } });
    map.addLayer({ id: 'route', type: 'line', source: 'route', layout, paint: { 'line-color': '#f7b9c8', 'line-width': 5 } });
  });
  const pin = (p, name, tag = 'button') => {
    const spot = document.createElement('div');
    spot.innerHTML = `<${tag} class="pin ${name}" title="${esc(p.title)}"${tag === 'button' ? ` type="button" aria-label="${esc(p.title)}"` : ''}>${esc(p.text)}</${tag}>`;
    new gl.Marker({ element: spot, anchor: 'bottom' }).setLngLat([p.lon, p.lat]).addTo(map);
    return spot;
  };
  const home = pin({ ...you, text: you.text ?? 'You', title: 'Your location' }, 'you', 'span');
  home.style.zIndex = 4;
  const pins = new Map();
  let chosen = null;
  // Labels that would overlap shrink to dots; zooming in brings them back.
  const declutter = () => {
    const taken = [], rank = p => (p.id === chosen ? 2 : p.best ? 1 : 0);
    const fits = (p, face) => {
      const { x, y } = map.project([p.lon, p.lat]), w = face.offsetWidth / 2 + 2;
      const box = [x - w, y - face.offsetHeight - 10, x + w, y];
      if (taken.some(t => box[0] < t[2] && t[0] < box[2] && box[1] < t[3] && t[1] < box[3])) return false;
      return taken.push(box);
    };
    fits(you, home.firstChild);
    for (const p of [...points].sort((a, b) => rank(b) - rank(a))) {
      const spot = pins.get(p.id), face = spot.firstChild;
      face.classList.remove('dot');
      const dot = !fits(p, face) && p.id !== chosen;
      face.classList.toggle('dot', dot);
      spot.style.zIndex = p.id === chosen ? 5 : p.best ? 3 : dot ? 1 : 2;
    }
  };
  const select = id => {
    chosen = id;
    for (const [k, spot] of pins) spot.firstChild.classList.toggle('on', k === id);
    const p = points.find(x => x.id === id);
    declutter();
    if (p) map.easeTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), 14) });
  };
  for (const p of points) {
    const spot = pin(p, `${p.kind ?? ''}${p.best ? ' best' : ''}`);
    pins.set(p.id, spot);
    spot.firstChild.onclick = () => { select(p.id); onPick(p.id); };
  }
  declutter();
  map.on('moveend', declutter);
  return select;
}
