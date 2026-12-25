import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real sync-weather-forecast handler (00834). Replaced: supabase-js (esm.sh) with a fake
// client that keeps the two tables in memory, fetch (OpenWeather) and Deno.
const db = vi.hoisted(() => ({
  config: new Map<string, unknown>(),
  rows: new Map<string, Record<string, unknown>>(),
  saveError: null as { code: string; message: string } | null,
  saves: 0,
}));

vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({
  createClient: () => ({
    from: (table: string) => {
      if (table === 'platform_config') {
        return {
          select: () => ({
            in: async (_col: string, keys: string[]) => ({
              data: keys.filter((k) => db.config.has(k)).map((k) => ({ key: k, value: db.config.get(k) })),
              error: null,
            }),
          }),
        };
      }
      if (table !== 'weather_forecast') throw new Error(`unexpected table ${table}`);
      return {
        upsert: async (rows: Record<string, unknown>[], options: { onConflict: string }) => {
          db.saves += 1;
          if (db.saveError) return { error: db.saveError };
          for (const row of rows) db.rows.set(String(row[options.onConflict]), row);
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
const SLOT = Date.UTC(2026, 11, 29, 9) / 1000;

let handler: (req: Request) => Promise<Response>;
/** What OpenWeather answers at each point, by latitude; one that is not here answers 500. */
let owm: Record<string, unknown[]>;
let calls: URL[];

beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: (name: string) => env[name] }, serve: (h: typeof handler) => { handler = h; } });
  vi.stubGlobal('fetch', async (url: string) => {
    const u = new URL(String(url));
    if (u.hostname !== 'api.openweathermap.org') throw new Error(`unexpected fetch ${url}`);
    calls.push(u);
    const list = owm[u.searchParams.get('lat')!];
    return list ? new Response(JSON.stringify({ list }), { status: 200 }) : new Response('boom', { status: 500 });
  });
  await import('./index.ts');
});

const { HAVANA_POINTS } = await import('../_shared/weather-rules.ts');
const step = (over: Record<string, unknown> = {}) => ({ dt: SLOT, weather: [{ id: 800 }], main: { temp: 27 }, pop: 0, ...over });

beforeEach(() => {
  db.config = new Map<string, unknown>([['openweather_api_key', 'owm-test-key'], ['weather_surge_enabled', 'true']]);
  db.rows = new Map();
  db.saveError = null;
  db.saves = 0;
  calls = [];
  owm = Object.fromEntries(HAVANA_POINTS.map((p) => [String(p.lat), [step()]]));
});

const run = async (apikey = KEY) => {
  const res = await handler(new Request('https://example.supabase.co/functions/v1/sync-weather-forecast', { method: 'POST', headers: { apikey } }));
  return { status: res.status, body: await res.json() };
};
const stored = () => [...db.rows.values()];

describe('sync-weather-forecast', () => {
  it('only answers to the service key, and asks nobody before that', async () => {
    expect((await run('sb_publishable_somebody')).status).toBe(401);
    expect(calls).toHaveLength(0);
    expect(db.saves).toBe(0);
  });

  it('reads the five-day forecast of the five points of Havana, in Celsius', async () => {
    expect(await run()).toMatchObject({ status: 200, body: { ok: true, slots: 1, points_ok: 5, points_total: 5 } });
    expect(calls).toHaveLength(5);
    for (const url of calls) {
      expect(url.pathname).toBe('/data/2.5/forecast');
      expect(url.searchParams.get('units')).toBe('metric');
      expect(url.searchParams.get('appid')).toBe('owm-test-key');
    }
  });

  it('stores one row per three hours, with the worst point', async () => {
    const later = step({ dt: SLOT + 10_800 });
    HAVANA_POINTS.slice(0, 3).forEach((p) => { owm[String(p.lat)] = [step(), later]; });
    owm[String(HAVANA_POINTS[2]!.lat)] = [step({ weather: [{ id: 501 }], pop: 0.85, rain: { '3h': 4 } }), later];
    await run();
    expect(stored()).toHaveLength(2);
    expect(stored()[0]).toMatchObject({ slot_at: '2026-12-29T09:00:00.000Z', multiplier: 1.7, condition: 'rain', rain_chance_pct: 85, points_ok: 5 });
    expect(stored()[1]).toMatchObject({ slot_at: '2026-12-29T12:00:00.000Z', multiplier: 1, condition: 'clear', points_ok: 3 });
    expect(Date.parse(String(stored()[0]!.fetched_at))).toBeGreaterThan(Date.now() - 60_000);
  });

  it('with clouds in the code, what falls in the three hours decides', async () => {
    owm[String(HAVANA_POINTS[1]!.lat)] = [step({ weather: [{ id: 804 }], pop: 1, rain: { '3h': 24 } })];
    await run();
    expect(stored()[0]).toMatchObject({ multiplier: 2, condition: 'heavy_rain' });
  });

  it('uses the chance and the cold that the team set, also as the panel saves them (text)', async () => {
    owm[String(HAVANA_POINTS[0]!.lat)] = [step({ weather: [{ id: 500 }], pop: 0.45 })];
    await run();
    expect(stored()[0]).toMatchObject({ multiplier: 1 });
    db.config.set('weather_forecast_min_rain_chance_pct', '40');
    await run();
    expect(stored()[0]).toMatchObject({ multiplier: 1.7 });
    owm = Object.fromEntries(HAVANA_POINTS.map((p) => [String(p.lat), [step({ main: { temp: 14 } })]]));
    db.config.set('weather_cold_threshold_c', '15');
    db.config.set('weather_cold_multiplier', '1.4');
    await run();
    expect(stored()[0]).toMatchObject({ multiplier: 1.4, condition: 'cold' });
  });

  it('a chance that is not a number, or out of 0 to 100, counts as 60', async () => {
    owm[String(HAVANA_POINTS[0]!.lat)] = [step({ weather: [{ id: 500 }], pop: 0.5 })];
    for (const bad of ['mucho', -5, 400, null]) {
      db.config.set('weather_forecast_min_rain_chance_pct', bad);
      await run();
      expect(stored()[0], String(bad)).toMatchObject({ multiplier: 1 });
    }
  });

  it('goes on with the points that answer', async () => {
    delete owm[String(HAVANA_POINTS[1]!.lat)];
    expect((await run()).body).toMatchObject({ ok: true, points_ok: 4 });
    expect(stored()[0]).toMatchObject({ points_ok: 4 });
    delete owm[String(HAVANA_POINTS[2]!.lat)];
    expect((await run()).body).toMatchObject({ ok: true, points_ok: 3 });
  });

  it('with fewer than three points it keeps what was stored: the storm may be where nobody answered', async () => {
    for (const p of HAVANA_POINTS.slice(2)) delete owm[String(p.lat)];
    expect(await run()).toMatchObject({ status: 502, body: { ok: false, points_ok: 2 } });
    expect(db.saves).toBe(0);
  });

  it('nor stores a step that only two points know', async () => {
    const later = step({ dt: SLOT + 3 * 3600 });
    HAVANA_POINTS.slice(0, 2).forEach((p) => { owm[String(p.lat)] = [step(), later]; });
    expect((await run()).body).toMatchObject({ ok: true, slots: 1 });
    HAVANA_POINTS.forEach((p, i) => { owm[String(p.lat)] = [step({ dt: SLOT + i * 3 * 3600 })]; });
    db.saves = 0;
    expect((await run()).status).toBe(502);
    expect(db.saves).toBe(0);
  });

  it('keeps what was stored and fails out loud when nobody answers, there is no key or it cannot be saved', async () => {
    owm = {};
    expect((await run()).status).toBe(502);
    expect(db.saves).toBe(0);
    owm = Object.fromEntries(HAVANA_POINTS.map((p) => [String(p.lat), [step()]]));
    db.saveError = { code: '42P01', message: 'no table' };
    expect((await run()).status).toBe(502);
    db.saveError = null;
    db.config.delete('openweather_api_key');
    calls = [];
    expect((await run()).status).toBe(502);
    expect(calls).toHaveLength(0);
  });

  it('skips the steps that make no sense and keeps the good ones', async () => {
    owm = Object.fromEntries(HAVANA_POINTS.map((p) => [String(p.lat), [{ nonsense: true }, step({ dt: 'tomorrow' }), step({ weather: [] }), step()]]));
    expect((await run()).body).toMatchObject({ ok: true, slots: 1 });
  });
});
