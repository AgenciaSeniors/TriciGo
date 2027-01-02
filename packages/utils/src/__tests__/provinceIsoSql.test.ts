/**
 * TG-33: the server's copy of provinceIsoFromValue (`_province_iso_from_value`, migration 00877) has
 * the same sixteen pairs. The reminder to offline drivers compares the province of a driver with no
 * known position with the polygon of the pickup; a missing or wrong pair would leave him out, or wake
 * him for a ride of another province.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CUBA_PROVINCES, provinceIsoFromValue } from '../cuba-geo';

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '../../../../supabase/migrations');
const START = 'CREATE OR REPLACE FUNCTION public._province_iso_from_value(';

// The newest migration that defines it is the one in production.
const sql = readdirSync(MIGRATIONS)
  .filter((f) => /^\d+_.+\.sql$/.test(f))
  .sort()
  .map((f) => readFileSync(join(MIGRATIONS, f), 'utf8'))
  .filter((text) => text.includes(START))
  .pop() ?? '';
const body = sql.split(START)[1]?.split('$function$')[1] ?? '';
const pairs = [...body.matchAll(/WHEN '([^']+)' THEN '([^']+)'/g)].map((m) => [m[1], m[2]]);

describe('_province_iso_from_value is provinceIsoFromValue', () => {
  it('has every province the driver can choose, with its code, and no other', () => {
    expect(pairs).toHaveLength(16);
    expect(Object.fromEntries(pairs)).toEqual(
      Object.fromEntries(CUBA_PROVINCES.map(({ value }) => [value, provinceIsoFromValue(value)])),
    );
  });
});
