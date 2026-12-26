// ============================================================
// The address of a point asked for during a cut of the signal (TG-8). "No answer" was kept for a
// day, so every retry of the pickers read it from memory and nobody asked again.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearPoiCaches, reverseGeocode } from '../geo';

const POINT = [23.13, -82.38] as const;
let down = true;
let asked = 0;
let later = 0;
const now = Date.now;

beforeEach(() => {
  clearPoiCaches();
  down = true;
  asked = 0;
  later = 0;
  vi.spyOn(Date, 'now').mockImplementation(() => now.call(Date) + later);
  vi.stubEnv('EXPO_PUBLIC_SUPABASE_URL', 'https://test.supabase.co');
  vi.stubEnv('EXPO_PUBLIC_SUPABASE_ANON_KEY', 'test');
  vi.stubGlobal('fetch', async (url: string) => {
    asked += 1;
    if (down) throw new TypeError('Network request failed');
    const streets = [{ main_street: 'Calle 21', cross_streets: ['L', 'M'], municipality: 'Plaza de la Revolución', province: 'La Habana', distance_m: 5 }];
    return new Response(JSON.stringify(String(url).includes('get_nearest_cross_streets') ? streets : []), { status: 200, headers: { 'content-type': 'application/json' } });
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('reverseGeocode', () => {
  it('that could not be read is asked again, and its answer is kept', async () => {
    expect(await reverseGeocode(...POINT)).toBeNull();
    const during = asked;
    // Another screen right after does not wait for it again.
    expect(await reverseGeocode(...POINT)).toBeNull();
    expect(asked).toBe(during);
    down = false;
    later = 11_000;
    expect(await reverseGeocode(...POINT)).toContain('Calle 21');
    const before = asked;
    expect(await reverseGeocode(...POINT)).toContain('Calle 21');
    expect(asked).toBe(before);
  });
});
