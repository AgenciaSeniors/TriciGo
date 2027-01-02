// 00813 (the ceiling) and 00829 (the stops) decide in SQL whether a trip crosses Havana's bay; the apps
// decide it in vehicleRouteRules.ts (TG-89). This fails when only one copy of the line or of the list of
// vehicles changes, or when the way round no longer goes by the ends of the lines.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const rules = `${root}packages/utils/src/vehicleRouteRules.ts`;
const vehicles = `${root}packages/utils/src/vehicleRoutes.ts`;

/** The last migration that defines the function: a later one replaces it. */
function sqlBody(name: string): string {
  const folder = `${root}supabase/migrations/`;
  const files = readdirSync(folder).filter((f) => f.endsWith('.sql')).sort().reverse();
  const create = `CREATE OR REPLACE FUNCTION public.${name}(`;
  const text = files.map((f) => readFileSync(folder + f, 'utf8')).find((t) => t.includes(create))!;
  return text.slice(text.indexOf(create)).split('$function$')[1]!;
}

it.each(['_vehicle_bay_detour_km', '_vehicle_path_m'])('%s and the apps draw the same line across the bay, for the same vehicles', (name) => {
  const app = readFileSync(rules, 'utf8');
  const line = app.slice(app.indexOf('export const BAY_CUT')).split('\n];')[0]!;
  const appCut = [...line.matchAll(/\[(2\d\.\d+), (-8\d\.\d+)\]/g)].map((m) => [Number(m[2]), Number(m[1])]);
  const sql = sqlBody(name);
  const sqlCut = /LINESTRING\(([^)]+)\)/.exec(sql)![1]!.split(', ').map((p) => p.split(' ').map(Number));
  expect(appCut).toHaveLength(7);
  expect(sqlCut).toEqual(appCut);
  const restricted = [...readFileSync(vehicles, 'utf8').matchAll(/^ {2}(\w+): '(?:moto|triciclo|bicicleta)',$/gm)].map((m) => m[1]!);
  const listed = [.../NOT IN \(([^)]+)\)/.exec(sql)![1]!.matchAll(/'(\w+)'/g)].map((m) => m[1]!);
  expect(listed.sort()).toEqual(restricted.sort());
});

// The two lines are compared with the app's in bayStops.test.ts; the way round goes by where they end.
it('the way round goes by the ends of the two lines', () => {
  const sql = sqlBody('_vehicle_path_m');
  const ends = [...sql.matchAll(/LINESTRING\(([^)]+)\)/g)].map((m) => m[1]!.split(', ').pop()!.split(' ').map(Number));
  const points = ['c_head', 'c_junct'].map((name) => new RegExp(`${name} .*ST_MakePoint\\((-[\\d.]+), ([\\d.]+)\\)`).exec(sql)!.slice(1, 3).map(Number));
  expect(points).toHaveLength(2);
  expect(points).toEqual(ends);
});
