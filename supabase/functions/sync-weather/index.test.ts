import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real sync-weather handler (TG-168). Replaced: supabase-js (esm.sh) with a fake client that
// keeps platform_config in memory, fetch (OpenWeather and wttr.in), and Deno.
const db = vi.hoisted(() => ({
  config: new Map<string, unknown>(),
  writes: [] as string[],
  areas: [] as Array<{ slug: string; weather_points: Array<{ name: string; lat: number; lng: number }> }>,
  weather: new Map<string, Record<string, unknown>>(),
  failArea: '',
}));

vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({
  createClient: () => ({
    from: (table: string) => {
      if (table === 'service_areas') return { select: () => ({ eq: () => ({ order: async () => ({ data: db.areas, error: null }) }) }) };
      if (table === 'service_area_weather') return { upsert: async (row: { area: string }) => {
        if (row.area === db.failArea) return { error: { message: 'write failed' } };
        db.weather.set(row.area, { ...db.weather.get(row.area), ...row }); return { error: null };
      } };
      if (table !== 'platform_config') throw new Error(`unexpected table ${table}`);
      return {
        select: () => ({
          in: async (_col: string, keys: string[]) => ({
            data: keys.filter((k) => db.config.has(k)).map((k) => ({ key: k, value: db.config.get(k) })),
            error: null,
          }),
        }),
        upsert: async (row: { key: string; value: unknown }) => {
          db.writes.push(row.key);
          db.config.set(row.key, row.value);
          return { error: null };
        },
      };
    },
  }),
}));

const KEY = 'sb_secret_TESTtestTESTtestTESTtest01';
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: KEY }),
};

interface Owm {
  id: number;
  temp?: number;
  rain1h?: number;
  description?: string;
}

let handler: (req: Request) => Promise<Response>;
const points = [
 { name: 'centro', lat: 23.137, lng: -82.359 }, { name: 'playa', lat: 23.112, lng: -82.43 },
 { name: 'boyeros', lat: 22.99, lng: -82.405 }, { name: 'habana_del_este', lat: 23.16, lng: -82.265 },
 { name: 'arroyo_naranjo', lat: 23.045, lng: -82.34 },
];
const matanzas = { slug: 'matanzas', weather_points: [
 { name: 'matanzas', lat: 23.05, lng: -81.58 }, { name: 'cardenas', lat: 23.04, lng: -81.20 },
 { name: 'varadero', lat: 23.15, lng: -81.25 },
] };
// What OpenWeather answers at each point, by its name; a point not listed answers 500.
let owm: Record<string, Owm>;
let owmCalls: string[];
let wttr: { weatherCode: string; temp_C: string; precipMM: string } | null;

beforeAll(async () => {
  vi.stubGlobal('Deno', {
    env: { get: (name: string) => env[name] },
    serve: (h: typeof handler) => {
      handler = h;
    },
  });
  vi.stubGlobal('fetch', async (url: string) => {
    const u = new URL(String(url));
    if (u.hostname === 'api.openweathermap.org') {
      owmCalls.push(u.toString());
      const lat = Number(u.searchParams.get('lat'));
      const lng = Number(u.searchParams.get('lon'));
      const point = db.areas.flatMap(a => a.weather_points).find((p) => p.lat === lat && p.lng === lng);
      const answer = point ? owm[point.name] : undefined;
      if (!answer) return new Response('boom', { status: 500 });
      return new Response(JSON.stringify({
        weather: [{ id: answer.id, description: answer.description ?? `code ${answer.id}` }],
        main: { temp: answer.temp ?? 27 },
        ...(answer.rain1h != null ? { rain: { '1h': answer.rain1h } } : {}),
      }), { status: 200 });
    }
    if (u.hostname === 'wttr.in') {
      if (!wttr) return new Response('boom', { status: 503 });
      return new Response(JSON.stringify({
        current_condition: [{ ...wttr, weatherDesc: [{ value: 'from wttr' }] }],
      }), { status: 200 });
    }
    throw new Error(`unexpected fetch ${url}`);
  });
  await import('./index.ts');
});

beforeEach(() => {
  db.config = new Map<string, unknown>([
    ['openweather_api_key', 'owm-test-key'],
    ['weather_surge_enabled', 'true'],
    ['weather_manual_surge_until', '2030-01-01T00:00:00Z'],
    ['weather_manual_surge_multiplier', 1.7],
  ]);
  db.writes = [];
  db.areas = [{ slug: 'habana', weather_points: points }];
  db.weather.clear(); db.failArea = '';
  owm = Object.fromEntries(points.map((p) => [p.name, { id: 800, description: 'clear sky' }]));
  owmCalls = [];
  wttr = null;
});

const run = async (apikey = KEY) => {
  const res = await handler(
    new Request('https://example.supabase.co/functions/v1/sync-weather', { method: 'POST', headers: { apikey } }),
  );
  return { status: res.status, body: await res.json() };
};
const lastCheck = () => JSON.parse(String(db.config.get('weather_last_check')));
const multiplier = () => Number(db.config.get('weather_surge_multiplier'));

describe('sync-weather (TG-168)', () => {
  it('reads OpenWeather at the five points of Havana', async () => {
    await run();
    expect(points.map((p) => p.name)).toEqual(['centro', 'playa', 'boyeros', 'habana_del_este', 'arroyo_naranjo']);
    expect(owmCalls).toHaveLength(5);
    expect(multiplier()).toBe(1);
    expect(lastCheck()).toMatchObject({ condition: 'clear', points_ok: 5, points_total: 5 });
  });

  it.each([
    [300, 1.3, 'drizzle'],
    [301, 1.3, 'drizzle'],
    [313, 1.7, 'rain'],
    [500, 1.7, 'rain'],
    [501, 1.7, 'rain'],
    [521, 1.7, 'rain'],
    [502, 2, 'heavy_rain'],
    [504, 2, 'heavy_rain'],
    [211, 2.2, 'storm'],
    [511, 2.2, 'extreme'],
    [781, 2.2, 'extreme'],
    [803, 1, 'clear'],
  ])('code %i at one point raises the whole city to x%f (%s)', async (code, mult, condition) => {
    owm.boyeros = { id: code, description: `code ${code}` };
    await run();
    expect(multiplier()).toBe(mult);
    expect(lastCheck()).toMatchObject({ condition, multiplier: mult, ...(mult > 1 ? { point: 'boyeros', code } : {}) });
  });

  it('the worst point wins', async () => {
    owm.centro = { id: 300 };
    owm.playa = { id: 502 };
    owm.habana_del_este = { id: 501 };
    await run();
    expect(multiplier()).toBe(2);
    expect(lastCheck()).toMatchObject({ condition: 'heavy_rain', point: 'playa' });
  });

  it.each([
    [0.2, 1.3, 'drizzle'],
    [0.5, 1.7, 'rain'],
    [2.4, 1.7, 'rain'],
    [7.6, 2, 'heavy_rain'],
  ])('rain in the last hour under a cloud code counts: %f mm/h is x%f', async (mm, mult, condition) => {
    owm.centro = { id: 804, description: 'overcast clouds', rain1h: mm };
    await run();
    expect(multiplier()).toBe(mult);
    expect(lastCheck()).toMatchObject({ condition, point: 'centro' });
  });

  it('a drizzle code keeps x1.3 even with an amount of rain', async () => {
    owm.centro = { id: 300, rain1h: 1.2 };
    await run();
    expect(multiplier()).toBe(1.3);
  });

  it('cold at the coldest point raises x1.3, and rain still beats it', async () => {
    owm.boyeros = { id: 800, temp: 11.5 };
    await run();
    expect(multiplier()).toBe(1.3);
    expect(lastCheck()).toMatchObject({ condition: 'cold', temp: 11.5 });

    owm.centro = { id: 500 };
    await run();
    expect(multiplier()).toBe(1.7);
    expect(lastCheck()).toMatchObject({ condition: 'rain' });
  });

  it('a point that fails is left out; the others decide', async () => {
    delete owm.centro;
    delete owm.playa;
    owm.boyeros = { id: 501 };
    await run();
    expect(multiplier()).toBe(1.7);
    expect(lastCheck()).toMatchObject({ points_ok: 3, points_total: 5 });
  });

  it('falls back to wttr.in when every point fails, with its rain amount', async () => {
    owm = {};
    wttr = { weatherCode: '116', temp_C: '26', precipMM: '1.1' };
    await run();
    expect(multiplier()).toBe(1.7);
    expect(lastCheck()).toMatchObject({ condition: 'rain', point: 'wttr_havana', points_ok: 1 });
  });

  it.each([
    ['263', '0.1', 1.3, 'drizzle'],
    ['266', '0.3', 1.3, 'drizzle'],
    ['296', '0.4', 1.7, 'rain'],
    ['353', '0.0', 1.7, 'rain'],
    ['308', '9.0', 2, 'heavy_rain'],
    ['389', '3.0', 2.2, 'storm'],
  ])('the wttr.in fallback keeps the approved factor: code %s (%s mm) is x%f', async (code, mm, mult, condition) => {
    owm = {};
    wttr = { weatherCode: code, temp_C: '27', precipMM: mm };
    await run();
    expect(multiplier()).toBe(mult);
    expect(lastCheck()).toMatchObject({ condition, point: 'wttr_havana' });
  });

  it('answers 502 and writes nothing when every source fails', async () => {
    owm = {};
    const res = await run();
    expect(res.status).toBe(502);
    expect(db.writes).toEqual([]);
  });

  it('the kill switch writes x1 and asks no weather service', async () => {
    for (const off of ['false', '"false"', false]) {
      db.config.set('weather_surge_enabled', off);
      owmCalls = [];
      owm.centro = { id: 502 };
      const res = await run();
      expect(res.body).toMatchObject({ skipped: true });
      expect(multiplier()).toBe(1);
      expect(owmCalls).toEqual([]);
    }
  });

  it('writes only its own two keys, never the manual rain ones (00775)', async () => {
    owm.centro = { id: 211 };
    await run();
    expect(db.writes).toEqual(['weather_surge_multiplier', 'weather_last_check']);
    expect(db.config.get('weather_manual_surge_until')).toBe('2030-01-01T00:00:00Z');
    expect(db.config.get('weather_manual_surge_multiplier')).toBe(1.7);
  });

  it('refuses a caller without the service key', async () => {
    const res = await run('not-the-key');
    expect(res.status).toBe(401);
    expect(owmCalls).toEqual([]);
  });
});

describe('area weather (TG-33)', () => {
  beforeEach(() => {
    db.areas.push(matanzas);
    for (const p of matanzas.weather_points) owm[p.name] = { id: 800 };
  });
  it.each(['habana', 'matanzas'])('rain in %s stays inside that area', async area => {
    owm[area === 'habana' ? 'boyeros' : 'cardenas'] = { id: 502 };
    db.weather.set('matanzas', { manual_until: '2099-01-01T00:00:00Z' });
    expect((await run()).status).toBe(200);
    expect(db.weather.get(area)?.multiplier).toBe(2);
    expect(db.weather.get(area === 'habana' ? 'matanzas' : 'habana')?.multiplier).toBe(1);
    expect(multiplier()).toBe(area === 'habana' ? 2 : 1);
    expect(db.weather.get('matanzas')?.manual_until).toBe('2099-01-01T00:00:00Z');
    expect(owmCalls).toHaveLength(8);
  });
  it.each(['habana', 'matanzas'])('failed sources in %s do not stop the other area', async area => {
    for (const p of db.areas.find(a => a.slug === area)!.weather_points) delete owm[p.name];
    db.weather.set(area, { multiplier: 1.7 });
    expect((await run()).status).toBe(502);
    expect(db.weather.get(area)).toEqual({ multiplier: 1.7 });
    expect(db.weather.get(area === 'habana' ? 'matanzas' : 'habana')?.multiplier).toBe(1);
  });
  it('a failed database write in Havana still writes Matanzas', async () => {
    db.failArea = 'habana';
    expect((await run()).status).toBe(502);
    expect(db.weather.get('matanzas')?.multiplier).toBe(1);
  });
});
