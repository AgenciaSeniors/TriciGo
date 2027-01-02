"""Writes fixtures/routes.json, pairs.json and channel.json from the local engines (see ../README.md).

Usage: make_fixtures.py <matrix.npz> <valhalla.json> <out-dir>
Needs two osrm-routed servers: 5051 with the stock car profile (what the public server and every
app use today) and 5052 with car.lua.diff applied (it can exclude the bay tunnel).
"""
import json, os, sys, urllib.error, urllib.request
import numpy as np
import valhalla

PLACES = {  # rider-facing POIs (cuba_pois) and street corners; no address of a person
    'habana-vieja': ('Habana Vieja (Parque Central)', 23.13750, -82.35873),
    'casablanca': ('Casablanca (embarcadero)', 23.14198, -82.34456),
    'regla': ('Regla (iglesia)', 23.13143, -82.33620),
    'morro': ('El Morro', 23.15072, -82.35621),
    'guanabo': ('Guanabo (Playas del Este)', 23.16920, -82.14198),
    'la-punta': ('La Punta (Prado y Malecón)', 23.14555, -82.35868),
    'la-cabana': ('La Cabaña', 23.14760, -82.35010),
    'vedado': ('Vedado (Coppelia)', 23.13933, -82.38238),
    'habana-del-este': ('Habana del Este (Camilo Cienfuegos)', 23.15941, -82.32786),
    'miramar': ('Miramar (5ta y 42)', 23.11500, -82.43300),
    'vedado-13': ('Vedado (calle 13)', 23.13120, -82.40400),
    'miramar-18': ('Miramar (calle 18)', 23.12220, -82.41850),
}
# rules.mjs `round`: a silent waypoint that takes a router without exclusions round the bay
ROUND = {'east': (23.12000, -82.32352), 'west': (23.11945, -82.32385)}
TOO_FAR = (23.13903, -82.30551)  # further along Vía Blanca: the router comes back through the tunnel
# both banks of the channel: a few hundred metres apart in a straight line, 16 to 21 km by land
WEST = {'Castillo de la Punta': (23.14560, -82.35835), 'Plaza de la Catedral': (23.14230, -82.35080),
        'Plaza de Armas': (23.14010, -82.34940), 'Muelle de Luz': (23.13400, -82.34700),
        'Parque Central': (23.13750, -82.35873), 'Prado y Malecón': (23.14470, -82.35830)}
EAST = {'El Morro': (23.15072, -82.35621), 'La Cabaña': (23.14725, -82.35008),
        'Casablanca': (23.14198, -82.34456), 'Cristo de La Habana': (23.14394, -82.34496)}
http = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def encode(points, scale=1e5):
    out, prev = [], (0, 0)
    for lat, lng in points:
        cur = (round(lat * scale), round(lng * scale))
        for v in (cur[0] - prev[0], cur[1] - prev[1]):
            v = ~(v << 1) if v < 0 else v << 1
            while v >= 0x20:
                out.append(chr((0x20 | (v & 0x1f)) + 63)); v >>= 5
            out.append(chr(v + 63))
        prev = cur
    return ''.join(out)


def decode6(s):
    out, i, lat, lng = [], 0, 0, 0
    while i < len(s):
        d = []
        for _ in range(2):
            r = shift = 0
            while True:
                b = ord(s[i]) - 63; i += 1; r |= (b & 31) << shift; shift += 5
                if b < 32: break
            d.append(~(r >> 1) if r & 1 else r >> 1)
        lat += d[0]; lng += d[1]; out.append((lat / 1e6, lng / 1e6))
    return out


def osrm(port, points, exclude=None):
    coords = ';'.join(f'{lng:.6f},{lat:.6f}' for lat, lng in points)
    url = f'http://127.0.0.1:{port}/route/v1/driving/{coords}?overview=full&geometries=geojson&continue_straight=true'
    if len(points) > 2: url += f'&waypoints=0;{len(points) - 1}'
    if exclude: url += f'&exclude={exclude}'
    r = json.load(http.open(url, timeout=30))
    assert r['code'] == 'Ok', r
    r = r['routes'][0]
    return dict(distance_m=round(r['distance']), duration_s=round(r['duration']),
                polyline=encode([(lat, lng) for lng, lat in r['geometry']['coordinates']]))


def main(matrix, config, out):
    P = {k: v[1:] for k, v in PLACES.items()}
    actor = valhalla.Actor(json.load(open(config)))
    routes = []

    def add(a, b, path, r): routes.append({'from': a, 'to': b, 'path': path, **r})

    def moto(a, b):
        t = actor.route({'locations': [{'lat': P[k][0], 'lon': P[k][1]} for k in (a, b)], 'costing': 'motorcycle',
                         'costing_options': {'motorcycle': {'use_ferry': 0}}, 'units': 'kilometers'})
        t = (t if isinstance(t, dict) else json.loads(t))['trip']
        return dict(distance_m=round(t['summary']['length'] * 1000), duration_s=round(t['summary']['time']),
                    polyline=encode(decode6(t['legs'][0]['shape'])))

    for place in ('casablanca', 'regla', 'morro', 'guanabo'):
        for a, b, side in (('habana-vieja', place, 'east'), (place, 'habana-vieja', 'west')):
            add(a, b, 'today', osrm(5051, [P[a], P[b]]))
            add(a, b, 'allowed', osrm(5052, [P[a], P[b]], 'ferry,baytunnel'))
            add(a, b, 'round', osrm(5051, [P[a], ROUND[side], P[b]]))
        add('habana-vieja', place, 'valhalla-motorcycle', moto('habana-vieja', place))
    # an everyday trip between two neighbourhoods
    for a, b, side in (('vedado', 'habana-del-este', 'east'), ('habana-del-este', 'vedado', 'west')):
        add(a, b, 'today', osrm(5051, [P[a], P[b]]))
        add(a, b, 'allowed', osrm(5052, [P[a], P[b]], 'ferry,baytunnel'))
        add(a, b, 'round', osrm(5051, [P[a], ROUND[side], P[b]]))
    add('casablanca', 'habana-vieja', 'bad-waypoint', osrm(5051, [P['casablanca'], TOO_FAR, P['habana-vieja']]))
    # streets beside and above the tunnel, and the two tunnels under the Almendares
    for a, b in (('habana-vieja', 'la-punta'), ('casablanca', 'morro'), ('morro', 'la-cabana'), ('regla', 'casablanca'),
                 ('vedado', 'miramar'), ('miramar', 'vedado'), ('vedado-13', 'miramar-18'), ('miramar-18', 'vedado-13')):
        add(a, b, 'today', osrm(5051, [P[a], P[b]]))
    json.dump({
        'as_of': '2026-12-23',
        'attribution': '© OpenStreetMap contributors (ODbL 1.0), via Overture Maps 2026-12-16.0',
        'engine': 'OSRM 26.10 with the stock car profile; valhalla-motorcycle comes from Valhalla 3.9.3',
        'places': {k: {'name': v[0], 'lat': v[1], 'lng': v[2]} for k, v in PLACES.items()},
        'routes': routes,
    }, open(os.path.join(out, 'routes.json'), 'w'), ensure_ascii=False, indent=1)

    z = np.load(matrix); pts, today, allowed = z['pts'], z['base_d'], z['bay_d']
    ok = np.isfinite(allowed) & (allowed > 0)
    uses, other = np.argwhere(ok & (allowed - today > 50)), np.argwhere(ok & (np.abs(allowed - today) < 1))
    rng = np.random.default_rng(89)
    pick = np.concatenate([uses[rng.choice(len(uses), 200, replace=False)], other[rng.choice(len(other), 200, replace=False)]])
    json.dump({
        'as_of': '2026-12-23',
        'attribution': '© OpenStreetMap contributors (ODbL 1.0), via Overture Maps 2026-12-16.0',
        'note': 'Random street points of La Habana. from lat, lng, to lat, lng, metres today, metres without the bay tunnel.',
        'pairs': [[round(float(v), 5) for v in (*pts[i], *pts[j])] + [round(float(today[i, j])), round(float(allowed[i, j]))] for i, j in pick],
    }, open(os.path.join(out, 'pairs.json'), 'w'), separators=(',', ':'))

    trips = []
    for west, a in WEST.items():
        for east, b in EAST.items():
            for x, y, p, q in ((west, east, a, b), (east, west, b, a)):
                r = osrm(5052, [p, q], 'ferry,baytunnel')
                trips.append({'from': x, 'to': y, 'points': [p, q], 'distance_m': r['distance_m'], 'duration_s': r['duration_s']})
    json.dump({
        'as_of': '2026-12-23',
        'attribution': '© OpenStreetMap contributors (ODbL 1.0), via Overture Maps 2026-12-16.0',
        'note': 'Trips between the two banks of the channel, without the bay tunnel.',
        'trips': trips,
    }, open(os.path.join(out, 'channel.json'), 'w'), ensure_ascii=False, indent=0)


main(*sys.argv[1:4])
