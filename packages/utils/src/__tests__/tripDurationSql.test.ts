/**
 * TG-353: the server's copy of calculateTripDuration (`_vehicle_trip_duration_s`, migration 00795)
 * gives the seconds of the TypeScript. The recalc of a ride's stops writes them to
 * rides.estimated_duration_s, which every screen shows next to the minutes of the booking card.
 *
 * - supabase/tests/<n>/durations.psv holds the seconds calculateTripDuration gives; the rehearsal
 *   checks the SQL against the same file.
 * - The speed table and the constants of the newest migration that defines the function are the
 *   TypeScript's.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { calculateTripDuration, haversineDistance, SPEED_PROFILES } from '../geo';
import type { ServiceTypeSlug } from '@tricigo/types';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const MIGRATIONS = join(REPO, 'supabase/migrations');

const definer = readdirSync(MIGRATIONS)
  .filter((f) => /^\d+_.+\.sql$/.test(f))
  .sort()
  .filter((f) => readFileSync(join(MIGRATIONS, f), 'utf8')
    .includes('CREATE OR REPLACE FUNCTION public._vehicle_trip_duration_s('))
  .pop();
const number = definer?.split('_')[0] ?? '';
const sql = definer ? readFileSync(join(MIGRATIONS, definer), 'utf8').replace(/\r/g, '') : '';
const durations = readFileSync(join(REPO, `supabase/tests/${number}/durations.psv`), 'utf8')
  .replace(/\r/g, '')
  .split('\n')
  .filter(Boolean)
  .map((line) => {
    const [slug, distance, seconds] = line.split('|');
    return { slug: slug as ServiceTypeSlug, distance: Number(distance), seconds: Number(seconds) };
  });

describe('_vehicle_trip_duration_s is calculateTripDuration', () => {
  it('a migration defines it', () => {
    expect(definer).toBeDefined();
  });

  it('durations.psv holds the seconds calculateTripDuration gives', () => {
    expect(durations.length).toBeGreaterThanOrEqual(100);
    for (const row of durations) {
      expect(calculateTripDuration(row.distance, row.slug), `${row.slug} ${row.distance} m`).toBe(row.seconds);
    }
  });

  it('durations.psv covers every vehicle, an unknown slug and the tier limits', () => {
    const slugs = new Set(durations.map((row) => row.slug as string));
    for (const slug of Object.keys(SPEED_PROFILES)) expect(slugs.has(slug), slug).toBe(true);
    expect([...slugs].some((slug) => !(slug in SPEED_PROFILES))).toBe(true);
    const distances = new Set(durations.map((row) => row.distance));
    for (const limit of [8000, 35000]) expect(distances.has(limit)).toBe(true);
  });

  it('the speed table of the migration is SPEED_PROFILES', () => {
    const block = sql.split('-- speed profiles')[1]?.split('-- end of speed profiles')[0] ?? '';
    const rows = [...block.matchAll(
      /\('(\w+)',\s*(\d+)(?:::double precision)?,\s*(\d+)(?:::double precision)?,\s*(NULL|\d+)(?:::double precision)?\)/g,
    )].map(([, slug, urban, suburban, intercity]) => [slug, {
      urban: Number(urban),
      suburban: Number(suburban),
      intercity: intercity === 'NULL' ? null : Number(intercity),
    }]);
    expect(Object.fromEntries(rows)).toEqual(SPEED_PROFILES);
  });

  it('haversine.psv holds the meters haversineDistance gives (the copy _haversine_m is checked against it)', () => {
    const rows = readFileSync(join(REPO, `supabase/tests/${number}/haversine.psv`), 'utf8')
      .replace(/\r/g, '').split('\n').filter(Boolean).map((line) => line.split('|').map(Number));
    expect(rows.length).toBeGreaterThanOrEqual(12);
    for (const [lat1, lng1, lat2, lng2, meters] of rows) {
      expect(haversineDistance({ latitude: lat1!, longitude: lng1! }, { latitude: lat2!, longitude: lng2! }))
        .toBeCloseTo(meters!, 6);
    }
    expect(sql).toContain('RETURN 6371000 * (2 * atan2(sqrt(v_a), sqrt(1 - v_a)));');
    expect(readFileSync(join(REPO, 'packages/utils/src/geo.ts'), 'utf8')).toMatch(/const R = 6_371_000;/);
  });

  it('the tiers and the delay factor of the migration are the TypeScript constants', () => {
    const geo = readFileSync(join(REPO, 'packages/utils/src/geo.ts'), 'utf8');
    expect(geo).toMatch(/const URBAN_THRESHOLD_M = 8_000;/);
    expect(geo).toMatch(/const SUBURBAN_THRESHOLD_M = 35_000;/);
    expect(geo).toMatch(/const TRAFFIC_DELAY_FACTOR = 1\.10;/);
    expect(sql).toContain('LEAST(v_remaining, 8000)');
    expect(sql).toContain('LEAST(v_remaining, 35000 - 8000)');
    expect(sql).toContain('floor(v_seconds * 1.10::double precision + 0.5)');
  });
});
