// TG-89. Real routes over the street graph of Havana (OpenStreetMap, ODbL), in both directions:
// what every vehicle is given today and the way round the bay (fixtures/vehicleRoutes.json).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { routeLine as line, routePlace as place } from './fixtures/vehicleRoutes';
import type { NavigationRouteResult, NavigationStep } from '../geo';
import { computeManeuverAlongDistances } from '../navigation';
import { VEHICLE_ROUTE_RULES, type VehicleRouteRule } from '../vehicleRouteRules';
import { bayDetourM, checkRoute, crossesBay, dropSilentStops, routeVehicle, waypointsAround } from '../vehicleRoutes';

const enums = readFileSync(new URL('../../../types/src/enums.ts', import.meta.url), 'utf8');
const HOME = 'habana-vieja';
const ACROSS = ['casablanca', 'morro', 'guanabo'];
const BANNED = ['moto_standard', 'moto_deportiva', 'triciclo_basico', 'triciclo_premium', 'bicicleta_envio'];
const ids = (r: ReturnType<typeof checkRoute>) => r.stretches.map((s) => s.rule);
const bothWays = (to: string): [string, string][] => [[HOME, to], [to, HOME]];

describe('the bay tunnel', () => {
  it.each(ACROSS)("today's route to %s and back is forbidden to motorbikes, tricycles and bicycles", (to) => {
    for (const [a, b] of bothWays(to)) {
      for (const service of BANNED) {
        const result = checkRoute(line(a, b, 'today'), service);
        expect([service, result.status, ids(result)]).toEqual([service, 'forbidden', ['bay-tunnel']]);
        expect(result.stretches[0]!.toward).toBe(b === HOME ? 'Habana Vieja' : 'Habana del Este');
      }
    }
  });

  it.each(ACROSS)('a car keeps its route to %s, and the way round is allowed to all', (to) => {
    for (const [a, b] of bothWays(to)) {
      expect(checkRoute(line(a, b, 'today'), 'auto_standard').status).toBe('allowed');
      expect(checkRoute(line(a, b, 'today'), 'auto_confort').status).toBe('allowed');
      for (const service of BANNED) expect(checkRoute(line(a, b, 'allowed'), service).status).toBe('allowed');
    }
  });

  it('streets beside and above the tunnel are not the tunnel, in either direction', () => {
    for (const [a, b] of [[HOME, 'la-punta'], ['casablanca', 'morro'], ['morro', 'la-cabana'], ['regla', 'casablanca'], [HOME, 'regla']] as const) {
      const there = line(a, b, 'today');
      expect(checkRoute(there, 'triciclo_basico').status).toBe('allowed');
      expect(checkRoute([...there].reverse(), 'triciclo_basico').status).toBe('allowed');
    }
  });

  it('a route drawn with few points is still caught', () => {
    for (const to of ACROSS) {
      for (const [a, b] of bothWays(to)) {
        const thin = (p: [number, number][]) => p.filter((_, i) => i % 7 === 0 || i === p.length - 1);
        expect(checkRoute(thin(line(a, b, 'today')), 'triciclo_basico').status).toBe('forbidden');
        expect(checkRoute(thin(line(a, b, 'allowed')), 'triciclo_basico').status).toBe('allowed');
      }
    }
  });

  it('a badly placed waypoint that comes back through the tunnel shows', () => {
    expect(checkRoute(line('casablanca', HOME, 'bad-waypoint'), 'triciclo_basico').status).toBe('forbidden');
  });

  it('a driver already inside the tunnel is not told to turn round', () => {
    const route = line(HOME, 'morro', 'today');
    const inside = route.findIndex(([lat]) => lat > 23.147);
    expect(checkRoute(route.slice(inside), 'moto_standard').status).toBe('allowed');
  });
});

describe('the vehicle', () => {
  it('every service the product knows has one, and the old delivery without a vehicle has none', () => {
    const slugs = [...enums.match(/export type ServiceTypeSlug =([^;]+);/)![1]!.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
    expect(slugs.length).toBeGreaterThan(8);
    expect(slugs.filter((slug) => routeVehicle(slug) === null)).toEqual(['mensajeria']);
  });

  it('a vehicle nobody named keeps the route and the price of today', () => {
    for (const service of ['mensajeria', 'patinete', '', null, undefined, 'toString']) {
      expect(checkRoute(line(HOME, 'morro', 'today'), service).status).toBe('allowed');
    }
  });
});

describe('what cannot be read as a route is unknown, never a yes', () => {
  const real = line(HOME, 'morro', 'today');
  it.each<[string, unknown]>([
    ['nothing', undefined],
    ['one point', [real[0]]],
    ['a point without numbers', [real[0], [Number.NaN, -82.35], ...real.slice(1)]],
    ['the point 0,0', [real[0], [0, 0], ...real.slice(1)]],
    ['a straight line over the water', [real[0], real.at(-1)]],
    ['a hole of several kilometres', [...line(HOME, 'guanabo', 'allowed').slice(0, 40), ...line(HOME, 'guanabo', 'allowed').slice(-40)]],
  ])('%s', (_name, coordinates) => {
    expect(checkRoute(coordinates as [number, number][], 'triciclo_basico')).toEqual({ status: 'unknown', stretches: [] });
  });
});

describe('the list', () => {
  it('every entry says who, where, why it is there and what state it is in', () => {
    expect(new Set(VEHICLE_ROUTE_RULES.map((r) => r.id)).size).toBe(VEHICLE_ROUTE_RULES.length);
    for (const rule of VEHICLE_ROUTE_RULES) {
      expect(rule.denied.length, rule.id).toBeGreaterThan(0);
      expect(rule.source.length, rule.id).toBeGreaterThan(0);
      expect(['confirmed', 'to_confirm'], rule.id).toContain(rule.state);
      expect((rule.lines ?? []).length > 0 || (rule.area ?? []).length > 2, rule.id).toBe(true);
    }
  });

  // Only what a source settles may move a route or a price.
  it('only the bay tunnel is confirmed', () => {
    expect(VEHICLE_ROUTE_RULES.filter((r) => r.state === 'confirmed').map((r) => r.id)).toEqual(['bay-tunnel']);
  });

  it('what is still to be confirmed changes nothing, and would be found if it were', () => {
    const confirmed = VEHICLE_ROUTE_RULES.map((r): VehicleRouteRule => ({ ...r, state: 'confirmed' }));
    const cases: [string, string, string, string][] = [
      ['vedado', 'miramar', 'moto_standard', 'quinta-tunnel'],
      ['vedado-13', 'miramar-18', 'triciclo_basico', 'linea-tunnel'],
      ['vedado', 'habana-del-este', 'bicicleta_envio', 'malecon'],
    ];
    for (const [a, b, service, rule] of cases) {
      expect(ids(checkRoute(line(a, b, 'today'), service))).not.toContain(rule);
      expect(ids(checkRoute(line(a, b, 'today'), service, confirmed))).toContain(rule);
    }
    expect(ids(checkRoute(line('vedado', 'habana-del-este', 'today'), 'triciclo_basico', confirmed))).toEqual(['bay-tunnel']);
  });

  it('an area is caught when both ends are outside it (an invented rectangle)', () => {
    const area: VehicleRouteRule = {
      id: 'area', name: 'Área', version: 'x', state: 'confirmed', denied: ['auto'], source: ['example'],
      area: [[23.14, -82.36], [23.14, -82.357], [23.143, -82.357], [23.143, -82.36]],
    };
    const through = line(HOME, 'la-punta', 'today');
    expect(ids(checkRoute(through, 'auto_standard', [area]))).toEqual(['area']);
    const moved = { ...area, area: area.area!.map(([lat, lng]): [number, number] => [lat, lng - 0.004]) };
    expect(checkRoute(through, 'auto_standard', [moved]).status).toBe('allowed');
  });
});

describe('the way round', () => {
  it('goes by the head of the bay, on the side of the road of its direction', () => {
    const east = waypointsAround(checkRoute(line(HOME, 'morro', 'today'), 'triciclo_basico').stretches)!;
    const west = waypointsAround(checkRoute(line('morro', HOME, 'today'), 'triciclo_basico').stretches)!;
    expect(east).toHaveLength(1);
    expect(west).toHaveLength(1);
    expect(east).not.toEqual(west);
    for (const p of [...east, ...west]) expect(p.lat).toBeLessThan(23.121);
  });

  it('is null when a stretch has none, so nobody is sent anywhere', () => {
    expect(waypointsAround([{ rule: 'x', name: 'X', toward: null, fromM: 100, toM: 300 }])).toBeNull();
  });

  it('only a trip with an end on each side of the channel can need it', () => {
    expect(crossesBay(place(HOME), place('morro'))).toBe(true);
    expect(crossesBay(place('morro'), place(HOME))).toBe(true);
    expect(crossesBay(place('casablanca'), place('morro'))).toBe(false);
    expect(crossesBay(place(HOME), place('la-punta'))).toBe(false);
  });
});

// What _vehicle_path_m (00829) adds to the straight line for each path, in metres. The device
// measures on a sphere and PostGIS on an ellipsoid: up to 1 % apart.
it.each<[metres: number, path: [number, number][]]>([
  [12387, [[23.14118, -82.35193], [23.15072, -82.35621]]],
  [23848, [[23.15072, -82.35621], [23.14118, -82.35193], [23.14198, -82.34456]]],
  [1452, [[23.13933, -82.38238], [23.13143, -82.3362]]],
  [1141, [[23.13933, -82.38238], [23.1692, -82.14198]]],
  [3620, [[23.14118, -82.35193], [23.158, -82.289], [23.1062, -82.3803]]],
  [15000, [[23.39, -82.358], [23.39, -82.356]]],
  [31146, [[23.1062, -82.3803], [23.14198, -82.34456], [23.13933, -82.38238], [23.15072, -82.35621]]],
])('the way round adds %i m on the device as on the server', (expected, path) => {
  const points = path.map(([lat, lng]) => ({ lat, lng }));
  expect(Math.abs(bayDetourM(points, 'moto_standard') - expected)).toBeLessThan(expected * 0.01);
  expect(bayDetourM(points, 'auto_standard')).toBe(0);
});

describe('the waypoint is silent for the driver', () => {
  const step = (over: Partial<NavigationStep>): NavigationStep => ({
    distance_m: 0, duration_s: 0, name: 'Vía Blanca', maneuver_type: 'turn', maneuver_modifier: 'left',
    maneuver_location: [23.1, -82.3], geometry: [], ...over,
  });
  // One leg to the waypoint, one to a stop of the passenger, one to the end.
  const route: NavigationRouteResult = {
    coordinates: [[23.1, -82.36], [23.1, -82.35], [23.1, -82.34], [23.1, -82.33], [23.1, -82.32]],
    distance_m: 4096, duration_s: 600,
    steps: [
      step({ maneuver_type: 'depart', distance_m: 700, duration_s: 100 }),
      step({ distance_m: 324, duration_s: 50, geometry: [[23.1, -82.353], [23.1, -82.35]] }),
      step({ maneuver_type: 'arrive', waypoint_index: 0 }),
      step({ maneuver_type: 'depart', distance_m: 1024, duration_s: 150, geometry: [[23.1, -82.35], [23.1, -82.34]] }),
      step({ maneuver_type: 'arrive', waypoint_index: 1 }),
      step({ maneuver_type: 'depart', distance_m: 2048, duration_s: 300 }),
      step({ maneuver_type: 'arrive' }),
    ],
  };

  it('drops its arrival and its departure and keeps the metres, the minutes and the real stop', () => {
    const quiet = dropSilentStops(route, [0]);
    expect(quiet.steps.map((s) => [s.maneuver_type, s.distance_m, s.duration_s, s.waypoint_index])).toEqual([
      ['depart', 700, 100, undefined],
      ['turn', 1348, 200, undefined],
      ['arrive', 0, 0, 0],
      ['depart', 2048, 300, undefined],
      ['arrive', 0, 0, undefined],
    ]);
    expect(quiet.steps[1]!.geometry).toHaveLength(4);
    expect(quiet.coordinates).toBe(route.coordinates);
    expect(route.steps).toHaveLength(7);
  });

  it('leaves the next maneuver where the route puts it', () => {
    const at = (r: NavigationRouteResult, i: number) => Math.round(computeManeuverAlongDistances(r.coordinates, r.steps)[i]!);
    expect(at(dropSilentStops(route, [0]), 2)).toBe(at(route, 4));
  });

  it('without silent stops the route is untouched', () => {
    expect(dropSilentStops(route, [])).toBe(route);
  });
});
