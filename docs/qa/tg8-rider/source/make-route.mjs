// The ride of the sheet, over the streets of Mapbox's own tiles: no routing service is asked, so it
// costs nothing. Writes route.json. Usage: node make-route.mjs
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(here, '../../../..');
const require = createRequire(join(REPO, 'node_modules/mapbox-gl/package.json'));
const { VectorTile } = await import(require.resolve('@mapbox/vector-tile'));
const { PbfReader, default: Pbf = PbfReader } = await import(require.resolve('pbf'));
const token = JSON.parse(readFileSync(join(REPO, 'apps/client/eas.json'), 'utf8')).build.base.env.EXPO_PUBLIC_MAPBOX_TOKEN;

const CAPITOLIO = [-82.3594, 23.1352];
const HOTEL_NACIONAL = [-82.3818, 23.1424];
/** Where the driver accepts, about 900 m from the pickup. */
const DRIVER = [-82.3523, 23.1302];
const Z = 14;
const SPEED = { motorway: 60, trunk: 50, primary: 42, secondary: 36, tertiary: 30, street: 20, motorway_link: 40, trunk_link: 36, primary_link: 30, secondary_link: 28, tertiary_link: 24 };

const tileOf = ([lng, lat]) => {
  const n = 2 ** Z;
  const r = (lat * Math.PI) / 180;
  return [Math.floor(((lng + 180) / 360) * n), Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n)];
};
const metres = (a, b) => Math.hypot((b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180), b[1] - a[1]) * 111_195;

const [x0, y1] = tileOf([-82.392, 23.122]);
const [x1, y0] = tileOf([-82.345, 23.152]);
const segments = [];
for (let x = x0; x <= x1; x++) {
  for (let y = y0; y <= y1; y++) {
    const res = await fetch(`https://api.mapbox.com/v4/mapbox.mapbox-streets-v8/${Z}/${x}/${y}.vector.pbf?access_token=${token}`);
    if (!res.ok) throw new Error(`tile ${x}/${y}: ${res.status}`);
    const roads = new VectorTile(new Pbf(new Uint8Array(await res.arrayBuffer()))).layers.road;
    for (let i = 0; i < roads.length; i++) {
      const feature = roads.feature(i);
      const speed = SPEED[feature.properties.class];
      if (!speed || feature.type !== 2) continue;
      const { geometry } = feature.toGeoJSON(x, y, Z);
      for (const line of geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates) {
        for (let k = 1; k < line.length; k++) {
          segments.push({ a: line[k - 1], b: line[k], speed, oneway: feature.properties.oneway === 'true', level: feature.properties.structure, cuts: [] });
        }
      }
    }
  }
}

// A tile keeps only the points a line needs to be drawn, so two streets that cross rarely share one:
// every segment is cut where another one crosses it, and points a couple of metres apart are one corner.
const K = Math.cos((23.137 * Math.PI) / 180);
const flat = ([lng, lat]) => [lng * K * 111_195, lat * 111_195];
const CELL = 60;
const cells = new Map();
segments.forEach((segment, i) => {
  const [p, q] = [flat(segment.a), flat(segment.b)];
  for (let cx = Math.floor((Math.min(p[0], q[0]) - 3) / CELL); cx <= Math.floor((Math.max(p[0], q[0]) + 3) / CELL); cx++) {
    for (let cy = Math.floor((Math.min(p[1], q[1]) - 3) / CELL); cy <= Math.floor((Math.max(p[1], q[1]) + 3) / CELL); cy++) {
      const cell = `${cx},${cy}`;
      if (!cells.has(cell)) cells.set(cell, []);
      cells.get(cell).push(i);
    }
  }
});
const REACH = 2.5;
for (const inside of cells.values()) {
  for (const i of inside) for (const j of inside) {
    if (i >= j || segments[i].level !== segments[j].level) continue;
    const [p, q, r, s] = [flat(segments[i].a), flat(segments[i].b), flat(segments[j].a), flat(segments[j].b)];
    const [d, e] = [[q[0] - p[0], q[1] - p[1]], [s[0] - r[0], s[1] - r[1]]];
    const cross = d[0] * e[1] - d[1] * e[0];
    if (Math.abs(cross) < 1e-6) continue;
    const t = ((r[0] - p[0]) * e[1] - (r[1] - p[1]) * e[0]) / cross;
    const u = ((r[0] - p[0]) * d[1] - (r[1] - p[1]) * d[0]) / cross;
    const [lt, lu] = [REACH / Math.hypot(...d), REACH / Math.hypot(...e)];
    if (t < -lt || t > 1 + lt || u < -lu || u > 1 + lu) continue;
    segments[i].cuts.push(Math.min(1, Math.max(0, t)));
    segments[j].cuts.push(Math.min(1, Math.max(0, u)));
  }
}

const graph = new Map();
const places = new Map();
const corners = new Map();
/** The corner within reach of a point, or a new one. */
const cornerOf = (point) => {
  const f = flat(point);
  const [cx, cy] = f.map((n) => Math.floor(n / 4));
  for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) {
    for (const id of corners.get(`${x},${y}`) ?? []) if (metres(places.get(id), point) <= REACH) return id;
  }
  const id = places.size;
  places.set(id, point);
  graph.set(id, []);
  corners.set(`${cx},${cy}`, [...(corners.get(`${cx},${cy}`) ?? []), id]);
  return id;
};
for (const { a, b, speed, oneway, cuts } of segments) {
  const at = [0, ...cuts.sort((m, n) => m - n), 1].map((t) => cornerOf([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]));
  for (let i = 1; i < at.length; i++) {
    if (at[i] === at[i - 1]) continue;
    const w = metres(places.get(at[i - 1]), places.get(at[i])) / speed;
    graph.get(at[i - 1]).push([at[i], w]);
    if (!oneway) graph.get(at[i]).push([at[i - 1], w]);
  }
}

const nearest = (to) => [...places].reduce((best, [k, p]) => { const d = metres(p, to); return d < best.d ? { k, d } : best; }, { k: -1, d: Infinity }).k;
function path(from, to) {
  const [start, end] = [nearest(from), nearest(to)];
  const cost = new Map([[start, 0]]);
  const before = new Map();
  const open = [[0, start]];
  while (open.length) {
    open.sort((a, b) => b[0] - a[0]);
    const [c, k] = open.pop();
    if (k === end) break;
    if (c > cost.get(k)) continue;
    for (const [next, w] of graph.get(k) ?? []) {
      if (c + w < (cost.get(next) ?? Infinity)) {
        cost.set(next, c + w);
        before.set(next, k);
        open.push([c + w, next]);
      }
    }
  }
  const line = [];
  if (!before.has(end)) throw new Error('no way through');
  for (let k = end; k !== undefined; k = before.get(k)) line.unshift(places.get(k).map((n) => Number(n.toFixed(6))));
  return line;
}

const trip = path(CAPITOLIO, HOTEL_NACIONAL);
const approach = path(DRIVER, CAPITOLIO);
const long = (l) => Math.round(l.slice(1).reduce((s, p, i) => s + metres(l[i], p), 0));
const beside = (at, heading, type) => [...places.get(nearest(at)).map((n) => Number(n.toFixed(6))), heading, type];
const nearby = [
  beside([-82.3560, 23.1337], 40, 'moto'), beside([-82.3642, 23.1337], 200, 'triciclo'), beside([-82.3605, 23.1392], 120, 'auto'),
  beside([-82.3690, 23.1378], 300, 'triciclo'), beside([-82.3532, 23.1378], 15, 'confort'),
];
writeFileSync(join(here, 'route.json'), `${JSON.stringify({ trip, approach, nearby })}\n`);
console.log(`trip ${long(trip)} m, ${trip.length} points; approach ${long(approach)} m, ${approach.length} points`);
