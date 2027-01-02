// TG-89. Real routes over the Havana street graph; see README.md for how they were made.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, test } from 'node:test';
import { bandAt, baseFare, priceCeiling, riderMinutes } from './fares.mjs';
import { channel, pairs, places, rates, route } from './fixtures.mjs';
import { report } from './report.mjs';
import { RULES } from './rules.mjs';
import { checkRoute, metres, overlandFloorM, vehicleClass } from './vehicle-routes.mjs';

const product = (path) => readFileSync(new URL(`../../../packages/${path}`, import.meta.url), 'utf8');

const HOME = 'habana-vieja';
const ACROSS = ['casablanca', 'morro', 'guanabo'];
const BANNED = ['moto_standard', 'moto_deportiva', 'triciclo_basico', 'triciclo_premium', 'triciclo_cargo', 'bicicleta_envio'];
const line = (from, to, path) => route(from, to, path).coordinates;
const ids = (result) => result.stretches.map((s) => s.rule);
const bothWays = (place) => [[HOME, place], [place, HOME]];

describe('the bay tunnel', () => {
  for (const place of ACROSS) {
    test(`today's route to ${place} and back is forbidden to motorbikes, tricycles and bicycles`, () => {
      for (const [from, to] of bothWays(place)) {
        for (const vehicle of BANNED) {
          const result = checkRoute(line(from, to, 'today'), vehicle);
          assert.equal(result.status, 'forbidden', `${vehicle} ${from} -> ${to}`);
          assert.deepEqual(ids(result), ['bay-tunnel']);
          assert.equal(result.stretches[0].toward, to === HOME ? 'Habana Vieja' : 'Habana del Este');
        }
      }
    });

    test(`the same route to ${place} is fine for a car`, () => {
      for (const [from, to] of bothWays(place)) {
        for (const vehicle of ['auto_standard', 'auto_confort']) {
          assert.deepEqual(checkRoute(line(from, to, 'today'), vehicle), { status: 'allowed', stretches: [] });
        }
      }
    });

    test(`the way round to ${place} is allowed, whichever engine or method found it`, () => {
      for (const [from, to] of bothWays(place)) {
        for (const path of ['allowed', 'round']) {
          assert.equal(checkRoute(line(from, to, path), 'triciclo_basico').status, 'allowed', `${from} -> ${to} ${path}`);
        }
      }
      assert.equal(checkRoute(line(HOME, place, 'valhalla-motorcycle'), 'moto_standard').status, 'allowed');
    });
  }

  test('Regla is reached round the bay already: nothing changes for anyone', () => {
    for (const [from, to] of bothWays('regla')) {
      for (const vehicle of [...BANNED, 'auto_standard']) {
        assert.equal(checkRoute(line(from, to, 'today'), vehicle).status, 'allowed', `${vehicle} ${from} -> ${to}`);
      }
      assert.equal(route(from, to, 'allowed').distance_m, route(from, to, 'today').distance_m);
    }
  });

  test('a badly placed waypoint sends the router back through the tunnel, and it shows', () => {
    const result = checkRoute(line('casablanca', HOME, 'bad-waypoint'), 'triciclo_basico');
    assert.equal(result.status, 'forbidden');
    assert.ok(result.stretches[0].fromM > 5000, 'after the waypoint, not at the start');
  });

  test('streets beside and above the tunnel are not the tunnel, in either direction', () => {
    for (const [from, to] of [[HOME, 'la-punta'], ['casablanca', 'morro'], ['morro', 'la-cabana'], ['regla', 'casablanca']]) {
      const there = line(from, to, 'today');
      assert.equal(checkRoute(there, 'triciclo_basico').status, 'allowed', `${from} -> ${to}`);
      assert.equal(checkRoute([...there].reverse(), 'triciclo_basico').status, 'allowed', `${to} -> ${from}`);
    }
  });

  test('a line that runs beside it, or across it, is not it', () => {
    const beside = [[23.1465, -82.35563], [23.14725, -82.35526], [23.148, -82.3549]];
    assert.equal(checkRoute(beside, 'triciclo_basico').status, 'allowed', '90 m to the east, same heading');
    const across = [[23.1483, -82.3575], [23.1478, -82.3561], [23.1473, -82.3547]];
    const wide = { ...RULES[0], minRunM: 20 };
    assert.equal(checkRoute(across, 'triciclo_basico', { rules: [wide] }).status, 'allowed', 'at a right angle');
  });

  test('there and back with a stop is two passes, one each way', () => {
    const trip = [...line(HOME, 'morro', 'today'), ...line('morro', HOME, 'today')];
    const { stretches } = checkRoute(trip, 'moto_standard');
    assert.deepEqual(stretches.map((s) => s.toward), ['Habana del Este', 'Habana Vieja']);
    assert.ok(stretches[0].toM < stretches[1].fromM);
  });

  test('a route drawn with few points is still caught, and a legal one still passes', () => {
    const thin = (points, everyNth) => points.filter((_, i) => i % everyNth === 0 || i === points.length - 1);
    for (const place of ACROSS) {
      for (const [from, to] of bothWays(place)) {
        for (const n of [2, 4, 7]) {
          assert.equal(checkRoute(thin(line(from, to, 'today'), n), 'triciclo_basico').status, 'forbidden', `${from} -> ${to} 1/${n}`);
          assert.equal(checkRoute(thin(line(from, to, 'allowed'), n), 'triciclo_basico').status, 'allowed', `${from} -> ${to} 1/${n}`);
        }
      }
    }
  });
});

describe('the vehicle', () => {
  test('every service the product knows has a class', () => {
    const source = product('types/src/enums.ts');
    const block = /export type ServiceTypeSlug =([^;]+);/.exec(source)[1];
    const slugs = [...block.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    assert.ok(slugs.length >= 9, slugs.join());
    // mensajeria is the old delivery: no vehicle until a driver accepts it.
    assert.deepEqual(slugs.filter((slug) => vehicleClass(slug) === 'unknown'), ['mensajeria']);
  });

  test('an unknown vehicle gets every restriction, never a car\'s freedom', () => {
    for (const vehicle of ['mensajeria', 'patinete', '', null, undefined]) {
      assert.equal(checkRoute(line(HOME, 'morro', 'today'), vehicle).status, 'forbidden', String(vehicle));
      assert.equal(checkRoute(line(HOME, 'morro', 'allowed'), vehicle).status, 'allowed', String(vehicle));
    }
  });
});

describe('what cannot be read as a route', () => {
  const real = line(HOME, 'morro', 'today');
  const cases = {
    'no coordinates': undefined,
    'an empty line': [],
    'one point': [real[0]],
    'a point without numbers': [real[0], [Number.NaN, -82.35], ...real.slice(1)],
    'the point 0,0': [real[0], [0, 0], ...real.slice(1)],
    'longitude before latitude': real.map(([lat, lng]) => [lng, lat]),
    'a straight line over the water': [real[0], real.at(-1)],
    'a hole of several kilometres': [...line(HOME, 'guanabo', 'allowed').slice(0, 40), ...line(HOME, 'guanabo', 'allowed').slice(-40)],
  };
  for (const [name, coordinates] of Object.entries(cases)) {
    test(`${name} is unknown, never allowed`, () => {
      assert.deepEqual(checkRoute(coordinates, 'triciclo_basico'), { status: 'unknown', stretches: [] });
    });
  }

  test('a short trip along one straight block is a route', () => {
    assert.equal(checkRoute([[23.1375, -82.35905], [23.1384, -82.35895]], 'triciclo_basico').status, 'allowed');
  });
});

describe('rules that nobody confirmed yet', () => {
  test('the tunnels under the Almendares are reported only when asked', () => {
    const quinta = line('vedado', 'miramar', 'today');
    assert.equal(checkRoute(quinta, 'moto_standard').status, 'allowed');
    assert.deepEqual(ids(checkRoute(quinta, 'moto_standard', { proposed: true })), ['quinta-tunnel']);
    const linea = line('vedado-13', 'miramar-18', 'today');
    assert.deepEqual(ids(checkRoute(linea, 'triciclo_basico', { proposed: true })), ['linea-tunnel']);
    assert.equal(checkRoute(linea, 'moto_standard', { proposed: true }).status, 'allowed', 'OSM does not ban motorbikes there');
  });

  test('two rules on one trip come in the order of the trip', () => {
    const trip = [...line('miramar', 'vedado', 'today'), ...line('vedado', 'habana-del-este', 'today')];
    assert.deepEqual(ids(checkRoute(trip, 'moto_standard', { proposed: true })), ['quinta-tunnel', 'bay-tunnel']);
  });

  test('every rule says who, where, why and who has to confirm it', () => {
    for (const rule of RULES) {
      assert.ok(rule.id && rule.name && rule.why && rule.source.length && rule.denied.length, rule.id);
      assert.ok(['confirmed', 'proposed'].includes(rule.state), rule.id);
      assert.ok(rule.lines.every((l) => l.toward && l.points.length > 1), rule.id);
    }
  });
});

describe('closures and areas (invented examples)', () => {
  const [bay] = RULES;
  const closure = {
    ...bay, id: 'closure', denied: ['auto', 'moto', 'triciclo', 'bicicleta'],
    lines: bay.lines.filter((l) => l.toward === 'Habana del Este'), oneDirection: true,
    from: '2026-12-23T14:00:00Z', until: '2026-12-24T21:00:00Z',
  };
  const during = new Date('2026-12-23T18:00:00Z');
  const status = (from, to, at) => checkRoute(line(from, to, 'today'), 'auto_standard', { rules: [closure], at }).status;

  test('a closure binds cars too, only in its hours and its direction', () => {
    assert.equal(status(HOME, 'morro', during), 'forbidden');
    assert.equal(status('morro', HOME, during), 'allowed', 'the other tube stays open');
    assert.equal(status(HOME, 'morro', new Date('2026-12-23T13:59:59Z')), 'allowed', 'before');
    assert.equal(status(HOME, 'morro', new Date('2026-12-24T21:00:00Z')), 'allowed', 'after');
  });

  // A made-up rectangle on the Malecón, not a real restricted area.
  const area = {
    id: 'area', name: 'Área de ejemplo', state: 'confirmed', denied: ['auto', 'moto', 'triciclo', 'bicicleta'],
    why: 'example', source: ['example'], lines: [],
    area: [[23.1400, -82.3600], [23.1400, -82.3570], [23.1430, -82.3570], [23.1430, -82.3600]],
  };
  test('an area is caught when both ends are outside, and a street next to it is not', () => {
    const through = line(HOME, 'la-punta', 'today');
    assert.deepEqual(ids(checkRoute(through, 'auto_standard', { rules: [area] })), ['area']);
    const moved = { ...area, area: area.area.map(([lat, lng]) => [lat, lng - 0.004]) };
    assert.equal(checkRoute(through, 'auto_standard', { rules: [moved] }).status, 'allowed');
  });
});

describe('the overland floor (a rule the server can use without a router)', () => {
  test('no legal trip is shorter than it: 400 random pairs', () => {
    let across = 0;
    for (const [aLat, aLng, bLat, bLng, , allowedM] of pairs) {
      const floor = overlandFloorM([aLat, aLng], [bLat, bLng]);
      if (floor === null) continue;
      across += 1;
      assert.ok(floor <= allowedM, `${aLat},${aLng} -> ${bLat},${bLng}: ${floor} > ${allowedM}`);
    }
    assert.ok(across > 150, `only ${across} pairs cross the bay`);
  });

  test('it exposes the quotes through the tunnel that matter, and not the trips on one side', () => {
    const at = Object.fromEntries(Object.entries(places).map(([k, p]) => [k, [p.lat, p.lng]]));
    for (const place of ['casablanca', 'morro']) {
      const floor = overlandFloorM(at[HOME], at[place]);
      assert.ok(route(HOME, place, 'today').distance_m < floor, place);
      assert.ok(route(HOME, place, 'allowed').distance_m >= floor, place);
      assert.equal(overlandFloorM(at[place], at[HOME]), floor, 'same both ways');
    }
    assert.equal(overlandFloorM(at.casablanca, at.morro), null, 'both on the east side');
    assert.equal(overlandFloorM([23.131, -82.3422], [23.1187, -82.3422]), null, 'crosses the line and comes back');
    assert.equal(overlandFloorM(at[HOME], at['la-punta']), null, 'both on the west side');
  });
});

describe('the price', () => {
  test('is the product\'s formula, on every band and vehicle', async () => {
    const { calculateBaseFare } = await fromTypeScript(product('utils/src/fareCalculator.ts'));
    for (const bands of Object.values(rates)) {
      for (const [baseFareCup, perKmRate, perMinRate, minimumFare] of Object.values(bands)) {
        for (const [distanceKm, durationMin] of [[0, 0], [1.2345, 3.21], [3.646, 6.3], [19.408, 25.05], [63.9, 71.2]]) {
          assert.equal(
            baseFare([baseFareCup, perKmRate, perMinRate, minimumFare], distanceKm * 1000, durationMin * 60),
            calculateBaseFare({ distanceKm, durationMin, baseFare: baseFareCup, perKmRate, perMinRate, minimumFare }).fare,
          );
        }
      }
    }
  });

  test('a tricycle in the morning: what the rider is shown today and what the way round costs', () => {
    const cup = (from, to, path) => {
      const { distance_m, duration_s } = route(from, to, path);
      return baseFare(rates.triciclo_basico[bandAt('09:30')], distance_m, duration_s);
    };
    const seen = ['casablanca', 'regla', 'morro', 'guanabo'].map((to) => [to, cup(HOME, to, 'today'), cup(HOME, to, 'allowed')]);
    assert.deepEqual(seen, [
      ['casablanca', 3499, 10172],
      ['regla', 5718, 5718],
      ['morro', 2524, 12081],
      ['guanabo', 16235, 18240],
    ]);
  });

  test('the server would refuse honest quotes over the channel, and the overland floor fixes it', () => {
    const refused = { today: 0, fixed: 0 };
    let quotes = 0;
    for (const { points: [from, to], distance_m, duration_s } of channel) {
      const floor = overlandFloorM(from, to);
      for (const service of ['triciclo_basico', 'moto_standard']) {
        for (const band of Object.values(rates[service])) {
          const honest = baseFare(band, distance_m, duration_s);
          quotes += 1;
          if (honest > priceCeiling(rates[service], metres(from, to))) refused.today += 1;
          if (honest > priceCeiling(rates[service], metres(from, to), floor)) refused.fixed += 1;
        }
      }
    }
    assert.equal(quotes, 384);
    assert.deepEqual(refused, { today: 37, fixed: 0 });
  });

  test('the minutes the rider reads are the product\'s', async () => {
    const geo = product('utils/src/geo.ts');
    const piece = /const SPEED_PROFILES[^]*?\n};/.exec(geo)[0] + geo.slice(geo.indexOf('const URBAN_THRESHOLD_M'), geo.indexOf('/**', geo.indexOf('const TRAFFIC_DELAY_FACTOR')))
      + /function calculateTripDuration\([^]*?\n}/.exec(geo)[0] + '\nexport { calculateTripDuration };';
    const { calculateTripDuration } = await fromTypeScript(piece);
    for (const service of Object.keys(rates)) {
      for (const distanceM of [900, 3646, 7999, 8001, 19408, 35001, 63900]) {
        assert.equal(riderMinutes(service, distanceM), Math.ceil(calculateTripDuration(distanceM, service) / 60), `${service} ${distanceM}`);
      }
    }
  });
});

test('the drawing in docs/mockups shows the numbers of the report', () => {
  const html = readFileSync(new URL('../../../docs/mockups/tg89-vehicle-routes.html', import.meta.url), 'utf8');
  const drawn = JSON.parse(/<script type="application\/json" id="cases">([^<]*)</.exec(html)[1]);
  assert.deepEqual(drawn.map(({ from, to, vehicles }) => ({ from, to, vehicles })), report());
});

async function fromTypeScript(source) {
  const ts = createRequire(import.meta.url)('typescript');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: 'ESNext', target: 'ES2022' } });
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);
}
