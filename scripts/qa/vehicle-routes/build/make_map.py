"""Base map of docs/mockups/tg89-vehicle-routes.html: shore, main roads and names, as SVG paths.

Usage: make_map.py <overture-dir> <out.json>
Units are 5 m on a flat sheet, x to the east and y to the south, from the north-west corner.
"""
import collections, json, math, os, sys
import pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import LineString, box
from shapely.ops import linemerge, unary_union
import shapely

WEST, SOUTH, EAST, NORTH = -82.600, 22.985, -82.030, 23.225
UNIT = 5
KX, KY = math.cos(math.radians(23.13)) * 111195 / UNIT, 111195 / UNIT
FRAME = box(WEST, SOUTH, EAST, NORTH)


def sheet(g): return shapely.transform(g, lambda c: (c * (KX, -KY)) + (-WEST * KX, NORTH * KY))


def path(coords, close=False):
    pts = [(round(x), round(y)) for x, y in coords]
    out, (px, py) = [f'M{pts[0][0]} {pts[0][1]}'], pts[0]
    for x, y in pts[1:]:
        if (x, y) != (px, py): out.append(f'l{x - px} {y - py}'); px, py = x, y
    return ''.join(out).replace(' -', '-') + ('z' if close else '')


def parts(g): return [p for p in getattr(g, 'geoms', [g]) if not p.is_empty]


def main(src, out):
    read = lambda name, cols: pq.read_table(os.path.join(src, name + '.parquet'), columns=cols).to_pylist()
    sea = []
    for r in read('water', ['subtype', 'class', 'names', 'geometry']):
        if r['subtype'] not in ('ocean', 'physical', 'reservoir', 'river'): continue
        g = wkb.loads(r['geometry'])
        if g.geom_type.endswith('Polygon') and g.intersects(FRAME): sea.append(g.intersection(FRAME))
    sea = sheet(unary_union(sea)).simplify(1.6)
    water = ''.join(path(p.exterior.coords, True) + ''.join(path(h.coords, True) for h in p.interiors if h.length > 60)
                    for p in parts(sea) if p.geom_type == 'Polygon' and p.area > 900)
    lines = collections.defaultdict(list)
    for r in read('segment', ['subtype', 'class', 'subclass', 'geometry']):
        kind = {'motorway': 'a', 'trunk': 'a', 'primary': 'b', 'secondary': 'b', 'tertiary': 'c'}.get(r['class'])
        if r['subtype'] != 'road' or not kind or (r['subclass'] == 'link' and kind == 'c'): continue
        g = wkb.loads(r['geometry'])
        if g.intersects(FRAME): lines[kind] += [p for p in parts(g.intersection(FRAME)) if p.geom_type == 'LineString']
    roads = {}
    for kind, tolerance, shortest in (('a', 1.4, 6), ('b', 1.4, 10), ('c', 2, 24)):
        merged = linemerge(lines[kind]) if len(lines[kind]) > 1 else LineString()
        roads[kind] = ''.join(path(p.simplify(tolerance).coords) for p in parts(sheet(merged)) if p.length > shortest)
    # The public stretches of the inventory. Restricted areas are never read, counted or drawn here.
    named = collections.defaultdict(list)
    for r in read('segment', ['subtype', 'class', 'names', 'road_flags', 'access_restrictions', 'geometry']):
        if r['subtype'] != 'road': continue
        name = (r['names'] or {}).get('primary') or ''
        no_moto = any(a['access_type'] == 'denied' and 'motorcycle' in ((a['when'] or {}).get('mode') or []) for a in r['access_restrictions'] or [])
        tunnel = any('is_tunnel' in f['values'] for f in r['road_flags'] or [])
        g = wkb.loads(r['geometry'])
        if not g.intersects(FRAME): continue
        if 'nel de la Bah' in name: key = 'bay'
        elif tunnel and name == 'Avenida 31': key = 'linea'
        elif tunnel and name == 'Malecón' and r['class'] == 'trunk': key = 'quinta'
        elif name == '5ta Avenida' and no_moto: key = 'fifth'
        elif r['class'] == 'pedestrian' and box(-82.372, 23.130, -82.346, 23.145).contains(g): key = 'walk'
        elif r['class'] == 'motorway' or (r['class'] == 'trunk' and name in ('Vía Blanca', 'Vía Monumental')): key = 'fast'
        else: continue
        named[key] += [p for p in parts(g.intersection(FRAME)) if p.geom_type == 'LineString']
    stretches = {k: ''.join(path(p.simplify(1).coords) for p in parts(sheet(linemerge(v)))) for k, v in named.items()}
    json.dump({'west': WEST, 'north': NORTH, 'kx': KX, 'ky': KY, 'water': water, 'roads': roads, 'stretches': stretches}, open(out, 'w'), separators=(',', ':'))
    print({k: len(v) for k, v in {**roads, **stretches}.items()}, 'water', len(water), 'bytes', os.path.getsize(out))


main(*sys.argv[1:3])
