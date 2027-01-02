"""Overture transportation segments (parquet) -> OSM PBF, so OSRM and Valhalla can build a graph.

One OSM way per stretch between two connectors: a turn restriction then has one from-way and one
to-way. Usage: overture_to_osm.py segments.parquet out.osm.pbf
"""
import sys, math, collections, time, os
import pyarrow.parquet as pq, osmium
from shapely import wkb
R = 6371008.8
def hav(a, b):
    lo1, la1, lo2, la2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2-la1)/2)**2 + math.cos(la1)*math.cos(la2)*math.sin((lo2-lo1)/2)**2
    return 2*R*math.asin(min(1, math.sqrt(h)))
MODE = {'motor_vehicle': 'motor_vehicle', 'car': 'motorcar', 'motorcycle': 'motorcycle', 'bicycle': 'bicycle',
        'foot': 'foot', 'hgv': 'hgv', 'bus': 'bus', 'vehicle': 'vehicle', 'truck': 'hgv', 'hov': 'hov', 'emergency': 'emergency'}
def in_range(b, mid): return b is None or (b[0] or 0) - 1e-9 <= mid <= (1 if b[1] is None else b[1]) + 1e-9
stats = collections.Counter()
def access_value(a):
    w = a['when'] or {}
    if a['access_type'] == 'denied': return 'no'
    rec, use = set(w.get('recognized') or ()), set(w.get('using') or ())
    if 'as_private' in rec: return 'private'
    if 'as_customer' in use: return 'customers'
    if 'to_deliver' in use: return 'delivery'
    if 'at_destination' in use: return 'destination'
    if 'as_permitted' in rec: return 'permit'
    return 'designated' if a['access_type'] == 'designated' else 'yes'
def tags_for(s, mid):
    t = {}
    flags = {v for f in (s['road_flags'] or []) if in_range(f['between'], mid) for v in f['values']}
    if s['subtype'] == 'water': t['route'] = 'ferry'
    else:
        c = s['class'] or 'unknown'
        c = {'unknown': 'road'}.get(c, c)
        if ('is_link' in flags or s['subclass'] == 'link') and c in ('motorway', 'trunk', 'primary', 'secondary', 'tertiary'): c += '_link'
        t['highway'] = c
        if c == 'service' and s['subclass'] in ('alley', 'driveway', 'parking_aisle'): t['service'] = s['subclass']
    if 'is_tunnel' in flags: t['tunnel'] = 'yes'
    if 'is_covered' in flags: t['covered'] = 'yes'
    if 'is_bridge' in flags: t['bridge'] = 'yes'
    if 'is_under_construction' in flags: t['construction'] = t.get('highway', 'road'); t['highway'] = 'construction'
    for l in s['level_rules'] or []:
        if in_range(l['between'], mid) and l['value']: t['layer'] = str(l['value'])
    fwd = bwd = True
    for a in s['access_restrictions'] or []:
        if not in_range(a['between'], mid): continue
        w = a['when'] or {}
        if w.get('during'): stats['conditional access skipped'] += 1; continue
        if w.get('vehicle'):
            for v in w['vehicle']:
                key = {'height': 'maxheight', 'width': 'maxwidth', 'weight': 'maxweight', 'length': 'maxlength'}.get(v['dimension'])
                if key and a['access_type'] == 'denied' and v['comparison'].startswith('greater'): t[key] = str(v['value'])
            continue
        if w.get('heading') and not w.get('mode'):
            if a['access_type'] == 'denied':
                if w['heading'] == 'backward': bwd = False
                else: fwd = False
            continue
        val = access_value(a)
        modes = w.get('mode') or []
        if not modes: t['access'] = val
        for m in modes:
            if m in MODE: t[MODE[m]] = val
            else: stats['mode ' + m] += 1
    if not bwd and fwd: t['oneway'] = 'yes'
    elif not fwd and bwd: t['oneway'] = '-1'
    for v in s['speed_limits'] or []:
        if in_range(v['between'], mid) and v['max_speed'] and not (v['when'] or {}).get('vehicle'):
            k = 'maxspeed' + ({'forward': ':forward', 'backward': ':backward'}.get((v['when'] or {}).get('heading') or '', ''))
            t[k] = str(v['max_speed']['value']) + (' mph' if v['max_speed']['unit'] == 'mph' else '')
    for v in s['road_surface'] or []:
        if in_range(v['between'], mid) and v['value'] not in (None, 'unknown'): t['surface'] = v['value']
    if s['names'] and s['names'].get('primary'): t['name'] = s['names']['primary']
    t['overture:id'] = s['id']
    return t
def main(src, out):
    t0 = time.time()
    cols = ['id', 'names', 'subtype', 'class', 'subclass', 'connectors', 'road_flags', 'level_rules', 'access_restrictions',
            'speed_limits', 'road_surface', 'prohibited_transitions', 'geometry']
    if os.path.exists(out): os.remove(out)
    tmp_nodes, nid, conn_id = {}, [0], {}
    ways, edges_at, by_seg = [], collections.defaultdict(list), {}
    restr = []; worst = 0.0
    pf = pq.ParquetFile(src)
    for batch in pf.iter_batches(20000, columns=cols):
        for s in batch.to_pylist():
            if s['subtype'] not in ('road', 'water') or s['class'] == 'construction': continue
            pts = [(p[0], p[1]) for p in wkb.loads(s['geometry']).coords]
            cum = [0.0]
            for a, b in zip(pts, pts[1:]): cum.append(cum[-1] + hav(a, b))
            L = cum[-1] or 1.0; fr = [c / L for c in cum]
            ids = [None] * len(pts)
            for c in sorted(s['connectors'] or [], key=lambda c: c['at']):
                i = min(range(len(pts)), key=lambda i: abs(fr[i] - c['at']))
                worst = max(worst, abs(fr[i] - c['at']) * L)
                if c['connector_id'] not in conn_id:
                    nid[0] += 1; conn_id[c['connector_id']] = nid[0]; tmp_nodes[nid[0]] = pts[i]
                ids[i] = conn_id[c['connector_id']]
            cuts = {0, len(pts) - 1} | {i for i, x in enumerate(ids) if x}
            for i in range(len(pts)):
                if ids[i] is None: nid[0] += 1; ids[i] = nid[0]; tmp_nodes[nid[0]] = pts[i]
            for rules in (s['road_flags'], s['access_restrictions'], s['speed_limits'], s['level_rules'], s['road_surface']):
                for r in rules or []:
                    for f in (r['between'] or ()):
                        if f is not None: cuts.add(min(range(len(pts)), key=lambda i: abs(fr[i] - f)))
            cuts = sorted(cuts); mine = []
            for a, b in zip(cuts, cuts[1:]):
                tg = tags_for(s, (fr[a] + fr[b]) / 2); wid = len(ways) + 1
                ways.append((wid, ids[a:b + 1], tg)); mine.append((wid, ids[a], ids[b]))
            by_seg[s['id']] = mine
            for p in s['prohibited_transitions'] or []: restr.append((s['id'], p))
    w = osmium.SimpleWriter(out)
    for i in range(1, nid[0] + 1):
        w.add_node(osmium.osm.mutable.Node(id=i, location=tmp_nodes[i], version=1))
    for wid, refs, tg in ways: w.add_way(osmium.osm.mutable.Way(id=wid, nodes=refs, tags=tg, version=1))
    n = 0
    for sid, p in restr:
        seq = p['sequence']; wh = p['when'] or {}
        if len(seq) != 1: stats['multi-step restriction skipped'] += 1; continue
        if wh.get('during') or wh.get('mode') or wh.get('vehicle'): stats['conditional restriction skipped'] += 1; continue
        via = conn_id.get(seq[0]['connector_id'])
        frm = [x for x in by_seg.get(sid, []) if (x[2] if (wh.get('heading') or 'forward') == 'forward' else x[1]) == via]
        to = [x for x in by_seg.get(seq[0]['segment_id'], []) if (x[1] if (p['final_heading'] or 'forward') == 'forward' else x[2]) == via]
        if not (via and frm and to): stats['restriction off the extract'] += 1; continue
        n += 1
        w.add_relation(osmium.osm.mutable.Relation(id=n, version=1, tags={'type': 'restriction', 'restriction': 'no_u_turn' if frm[0][0] == to[0][0] else 'no_straight_on'},
            members=[('w', frm[0][0], 'from'), ('n', via, 'via'), ('w', to[0][0], 'to')]))
    w.close()
    print('nodes', nid[0], 'ways', len(ways), 'restrictions', n, 'worst connector offset', round(worst, 2), 'm', dict(stats), round(time.time() - t0, 1), 's', round(os.path.getsize(out) / 1e6, 1), 'MB')
if __name__ == '__main__': main(*sys.argv[1:3])
