// 00813 (the ceiling) and 00829 (the stops) decide in SQL whether a trip crosses Havana's bay; the apps
// decide it in vehicleRouteRules.ts (TG-89). This fails when only one copy of the line, of the list of
// vehicles or of the junction changes.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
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

// The apps' side arrives with AgenciaSeniors/TriciGo#2076; until then there is nothing to compare.
it.skipIf(!existsSync(rules)).each(['_vehicle_bay_detour_km', '_vehicle_path_m'])('%s and the apps draw the same line across the bay, for the same vehicles', (name) => {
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

it.skipIf(!existsSync(rules))('the way round leaves for El Morro at the same junction', () => {
  const app = /BAY_JUNCTION[^=]*= \[([\d.]+), (-[\d.]+)\]/.exec(readFileSync(rules, 'utf8'))!;
  const sql = /c_junct .*ST_MakePoint\((-[\d.]+), ([\d.]+)\)/.exec(sqlBody('_vehicle_path_m'))!;
  expect([Number(sql[2]), Number(sql[1])]).toEqual([Number(app[1]), Number(app[2])]);
});
