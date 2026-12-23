// Our own look for OpenStreetMap data: pale paper, ink labels, marker-yellow highways.
const INK = '#1a2580';
const cls = (...names) => ['match', ['get', 'class'], names, true, false];
const width = (a, b) => ['interpolate', ['exponential', 1.4], ['zoom'], 10, a, 18, b];
const layer = (id, type, source, paint, rest = {}) => ({ id, type, source: 'osm', 'source-layer': source, paint, ...rest });
const road = (id, classes, color, line, minzoom) => layer(id, 'line', 'transportation', { 'line-color': color, 'line-width': line },
  { minzoom, filter: cls(...classes), layout: { 'line-cap': 'round', 'line-join': 'round' } });
const english = ['coalesce', ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name']];
const label = (id, source, filter, size, minzoom, layout = {}, color = INK) => layer(id, 'symbol', source,
  { 'text-color': color, 'text-halo-color': '#f4f6fc', 'text-halo-width': 1.6 },
  { minzoom, ...(filter && { filter }), layout: { 'text-field': english, 'text-font': ['Noto Sans Regular'], 'text-size': size, 'text-max-width': 8, ...layout } });

const BIG = ['motorway', 'trunk'], MAIN = ['primary', 'secondary', 'tertiary'], SMALL = ['minor', 'service'];

export const style = {
  version: 8,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: { osm: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
  layers: [
    { id: 'paper', type: 'background', paint: { 'background-color': '#e9edf8' } },
    layer('green', 'fill', 'landcover', { 'fill-color': '#cfe5d6', 'fill-opacity': 0.7 }, { filter: cls('wood', 'grass') }),
    layer('park', 'fill', 'park', { 'fill-color': '#c3e0cc', 'fill-opacity': 0.7 }),
    layer('campus', 'fill', 'landuse', { 'fill-color': '#dde3f4' }, { filter: cls('school', 'university', 'college', 'hospital', 'military') }),
    layer('water', 'fill', 'water', { 'fill-color': '#9fbcf2' }),
    layer('river', 'line', 'waterway', { 'line-color': '#9fbcf2', 'line-width': width(1, 6) }),
    road('small-edge', SMALL, '#cdd5ec', width(0.6, 17), 13),
    road('main-edge', MAIN, '#aab6dc', width(2.2, 27), 10),
    road('big-edge', BIG, INK, width(3.6, 33), 7),
    road('small', SMALL, '#ffffff', width(0.3, 14), 13),
    road('main', MAIN, '#ffffff', width(1.3, 23), 10),
    road('big', BIG, '#ffe45c', width(2.2, 28), 7),
    layer('rail', 'line', 'transportation', { 'line-color': '#7f8cc4', 'line-width': 1.4, 'line-dasharray': [4, 3] }, { minzoom: 11, filter: cls('rail', 'transit') }),
    layer('buildings', 'fill-extrusion', 'building', {
      'fill-extrusion-color': '#c9d2ee', 'fill-extrusion-opacity': 0.75, 'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 6],
    }, { minzoom: 14 }),
    label('road-names', 'transportation_name', cls(...BIG, ...MAIN), 12, 13, { 'symbol-placement': 'line' }, '#4a559f'),
    label('small-road-names', 'transportation_name', cls('minor'), 11, 15.5, { 'symbol-placement': 'line' }, '#4a559f'),
    label('water-names', 'water_name', null, 12, 11, {}, '#2f56b0'),
    label('areas', 'place', cls('suburb', 'quarter', 'neighbourhood', 'village'), 13, 11.5),
    { ...label('cities', 'place', ['all', cls('city'), ['<=', ['get', 'rank'], 6]], 13, 3, { 'text-font': ['Noto Sans Bold'] }), maxzoom: 5 },
    label('towns', 'place', cls('city', 'town'), ['interpolate', ['linear'], ['zoom'], 6, 13, 12, 20], 5, { 'text-font': ['Noto Sans Bold'] }),
  ],
};
