import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { stopsMayGoRoundBay } from '../bayStops';

const CAPITOLIO = { lat: 23.1352, lng: -82.3597 };
const NACIONAL = { lat: 23.1437, lng: -82.3816 };
const MORRO = { lat: 23.1503, lng: -82.3569 };
const REGLA = { lat: 23.1246, lng: -82.3333 };
const COTORRO = { lat: 23.0476, lng: -82.2633 };
const GUANABACOA = { lat: 23.1246, lng: -82.3006 };

describe('stopsMayGoRoundBay (TG-89)', () => {
  it.each([
    ['a stop at El Morro', [CAPITOLIO, MORRO, NACIONAL]],
    ['a stop in Regla', [CAPITOLIO, REGLA, NACIONAL]],
    ['a stop between Regla and El Morro', [REGLA, MORRO, GUANABACOA]],
    // The stop takes the crossing away: the price without it already had the way round.
    ['a ride across the bay with a stop at its head', [CAPITOLIO, { lat: 23.1, lng: -82.35 }, REGLA]],
  ])('is true with %s', (_name, points) => {
    expect(stopsMayGoRoundBay(points, 'moto_standard')).toBe(true);
    expect(stopsMayGoRoundBay([...points].reverse(), 'triciclo_basico')).toBe(true);
    // A car takes the tunnel.
    expect(stopsMayGoRoundBay(points, 'auto_standard')).toBe(false);
  });

  it('is false on one shore, and south of the bay', () => {
    expect(stopsMayGoRoundBay([CAPITOLIO, { lat: 23.1225, lng: -82.3866 }, NACIONAL], 'moto_standard')).toBe(false);
    expect(stopsMayGoRoundBay([{ lat: 23.1, lng: -82.4 }, { lat: 23.08, lng: -82.35 }, COTORRO], 'moto_standard')).toBe(false);
    expect(stopsMayGoRoundBay([CAPITOLIO, MORRO], null)).toBe(false);
  });

  it('knows the vehicles and the two lines of _vehicle_path_m', () => {
    const dir = resolve(__dirname, '../../../../supabase/migrations');
    const file = readdirSync(dir).filter((f) => /^\d+_.*\.sql$/.test(f)).sort()
      .filter((f) => /CREATE OR REPLACE FUNCTION public\._vehicle_path_m/.test(readFileSync(resolve(dir, f), 'utf8'))).pop()!;
    const sql = readFileSync(resolve(dir, file), 'utf8');
    const ts = readFileSync(resolve(__dirname, '../bayStops.ts'), 'utf8');
    const lines = [...sql.matchAll(/LINESTRING\(([^)]*)\)/g)].map((m) => m[1]!.split(',').map((p) => p.trim().split(/\s+/).map(Number)));
    const inTs = [...ts.matchAll(/^  \[(\[-82.*\])\],$/gm)].map((m) => JSON.parse(`[${m[1]}]`));
    expect(inTs).toHaveLength(2);
    for (const line of inTs) expect(lines).toContainEqual(line);
    const slugs = ts.match(/GOES_ROUND = \[([^\]]*)\]/)![1]!;
    expect(sql.replace(/\s+/g, ' ')).toContain(slugs);
  });
});
