// 00813 decides in SQL whether a trip crosses Havana's bay; the apps decide it in vehicleRouteRules.ts
// (TG-89). Two copies of one line and one list of vehicles: this fails when only one of them changes.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const rules = `${root}packages/utils/src/vehicleRouteRules.ts`;
const vehicles = `${root}packages/utils/src/vehicleRoutes.ts`;

/** The last migration that defines the function: a later one replaces 00813. */
function sqlBody(): string {
  const folder = `${root}supabase/migrations/`;
  const files = readdirSync(folder).filter((f) => f.endsWith('.sql')).sort().reverse();
  const create = 'CREATE OR REPLACE FUNCTION public._vehicle_bay_detour_km(';
  const text = files.map((f) => readFileSync(folder + f, 'utf8')).find((t) => t.includes(create))!;
  return text.slice(text.indexOf(create)).split('$function$')[1]!;
}

// The apps' side arrives with AgenciaSeniors/TriciGo#2076; until then there is nothing to compare.
it.skipIf(!existsSync(rules))('the server and the apps draw the same line across the bay, for the same vehicles', () => {
  const app = readFileSync(rules, 'utf8');
  const line = app.slice(app.indexOf('export const BAY_CUT')).split('\n];')[0]!;
  const appCut = [...line.matchAll(/\[(2\d\.\d+), (-8\d\.\d+)\]/g)].map((m) => [Number(m[2]), Number(m[1])]);
  const sql = sqlBody();
  const sqlCut = /LINESTRING\(([^)]+)\)/.exec(sql)![1]!.split(', ').map((p) => p.split(' ').map(Number));
  expect(appCut).toHaveLength(7);
  expect(sqlCut).toEqual(appCut);
  const restricted = [...readFileSync(vehicles, 'utf8').matchAll(/^ {2}(\w+): '(?:moto|triciclo|bicicleta)',$/gm)].map((m) => m[1]!);
  const listed = [...sql.slice(sql.indexOf('NOT IN ('), sql.indexOf('OR p_pickup IS NULL')).matchAll(/'(\w+)'/g)].map((m) => m[1]!);
  expect(listed.sort()).toEqual(restricted.sort());
});
