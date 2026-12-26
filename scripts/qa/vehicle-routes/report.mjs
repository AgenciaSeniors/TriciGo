// What each trip measures and costs today and by the way its vehicle may use.
//   node scripts/qa/vehicle-routes/report.mjs          a table for each vehicle
//   node scripts/qa/vehicle-routes/report.mjs --json   the same, for the drawing in docs/
import { pathToFileURL } from 'node:url';
import { baseFare, riderMinutes } from './fares.mjs';
import { places, rates, route } from './fixtures.mjs';
import { checkRoute } from './vehicle-routes.mjs';

const TRIPS = [
  ['vedado', 'habana-del-este'],
  ['habana-vieja', 'casablanca'],
  ['habana-vieja', 'regla'],
  ['habana-vieja', 'morro'],
  ['habana-vieja', 'guanabo'],
];
const SERVICES = ['triciclo_basico', 'moto_standard', 'auto_standard', 'bicicleta_envio'];

export function report() {
  return TRIPS.flatMap(([a, b]) => [[a, b], [b, a]]).map(([from, to]) => {
    const today = route(from, to, 'today');
    return {
      from, to,
      vehicles: Object.fromEntries(SERVICES.map((service) => {
        const allowed = checkRoute(today.coordinates, service).status === 'allowed' ? today : route(from, to, 'allowed');
        const read = (r) => ({
          km: r.distance_m / 1000,
          minutes: riderMinutes(service, r.distance_m),
          cup: Object.fromEntries(Object.entries(rates[service]).map(([band, rate]) => [band, baseFare(rate, r.distance_m, r.duration_s)])),
        });
        return [service, { changes: allowed !== today, today: read(today), allowed: read(allowed) }];
      })),
    };
  });
}

function print() {
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(report()));
  } else {
    for (const service of SERVICES) {
      console.log(`\n${service}\n| Trip | km today | km allowed | min | 00-06 | 06-12 | 12-18 | 18-24 |\n| --- | ---: | ---: | --- | --- | --- | --- | --- |`);
      for (const { from, to, vehicles } of report()) {
        const { today, allowed, changes } = vehicles[service];
        const pair = (x, y) => (changes ? `${x} → ${y}` : `${x}`);
        const cup = Object.keys(today.cup).map((band) => pair(today.cup[band].toLocaleString('en-US'), allowed.cup[band].toLocaleString('en-US')));
        console.log(`| ${places[from].name} → ${places[to].name} | ${today.km.toFixed(2)} | ${allowed.km.toFixed(2)} | ${pair(today.minutes, allowed.minutes)} | ${cup.join(' | ')} |`);
      }
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) print();
