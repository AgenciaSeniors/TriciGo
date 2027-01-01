import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
const db = vi.hoisted(() => ({ config: new Map<string, unknown>(), rows: [] as Array<Record<string, unknown>>,
  tables: [] as string[], conflict: '', prune: '', failWrite: false }));
vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({ createClient: () => ({ from: (table: string) => {
  db.tables.push(table);
  return {
    select: () => ({ in: async (_: string, keys: string[]) => ({ data: keys.map(key => ({ key, value: db.config.get(key) })), error: null }) }),
    upsert: async (rows: typeof db.rows, options: { onConflict: string }) => {
      db.rows = rows; db.conflict = options.onConflict; return { error: db.failWrite ? { message: 'private details' } : null };
    },
    delete: () => ({ lt: async (_: string, cutoff: string) => { db.prune = cutoff; return { error: null }; } }),
  };
} }) }));
const KEY = 'sb_secret_TESTtestTESTtestTESTtest01';
const env: Record<string, string> = { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SECRET_KEYS: JSON.stringify({ default: KEY }) };
let handler: (req: Request) => Promise<Response>;
let module: typeof import('./index.ts');
const slot = (pop = 0.5, code = 501, rain3h = 0) => ({ dt: Date.parse('2026-12-27T03:00:00Z') / 1000, pop, weather: [{ id: code }], rain: { '3h': rain3h } });
const fetchMock = vi.fn();
beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: (name: string) => env[name] }, serve: (h: typeof handler) => { handler = h; } });
  vi.stubGlobal('fetch', fetchMock); module = await import('./index.ts');
});
beforeEach(() => {
  db.config = new Map([['openweather_api_key', 'forecast-test-key'], ['weather_surge_enabled', 'true']]);
  db.rows = []; db.tables = []; db.conflict = ''; db.prune = ''; db.failWrite = false;
  fetchMock.mockReset().mockImplementation(async () => new Response(JSON.stringify({ list: [slot()] })));
});
const run = async (apikey = KEY) => {
  const res = await handler(new Request('https://example.supabase.co/functions/v1/sync-weather-forecast', { method: 'POST', headers: { apikey } }));
  return { status: res.status, body: await res.json() };
};
describe('scheduled weather forecast (TG-90)', () => {
  it.each([[300, 0, 'drizzle', 1.3], [313, 0, 'rain', 1.7], [501, 0, 'rain', 1.7], [502, 0, 'heavy_rain', 2],
    [211, 0, 'storm', 2.2], [511, 0, 'extreme', 2.2], [804, 0.6, 'drizzle', 1.3], [804, 1.5, 'rain', 1.7],
    [804, 22.8, 'heavy_rain', 2], [800, 0, 'clear', 1], [300, 24, 'drizzle', 1.3]])(
    'code %i with %f mm in THREE hours is %s x%f', (code, rain, condition, multiplier) => {
      expect(module.parseSlots({ list: [slot(0.6, code as number, rain as number)] }, 'centro')).toEqual([{
        slot_start: '2026-12-27T03:00:00.000Z', multiplier, pop: 0.6, condition, point: 'centro', code,
      }]);
    });
  it('does not round 49.9 percent up to the full surcharge in numeric(3,2) storage', () => {
    expect(module.parseSlots({ list: [slot(0.499)] }, 'centro')[0].pop).toBe(0.49);
  });
  it('ignores malformed slots rather than manufacturing a probability', () => {
    expect(module.parseSlots({ list: [null, {}, { ...slot(), pop: 1.1 }, { ...slot(), pop: null }, { ...slot(), dt: 1 }, { ...slot(), weather: [] }] }, 'centro')).toEqual([]);
    expect(module.parseSlots(null, 'centro')).toEqual([]);
  });
  it('upserts 40 slots from five points and prunes only slots older than six hours', async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ list: Array.from({ length: 40 }, (_, i) => ({ ...slot(), dt: slot().dt + i * 10800 })) })));
    expect((await run()).status).toBe(200); expect(db.rows).toHaveLength(40); expect(db.conflict).toBe('slot_start');
    expect(db.rows[0]).toMatchObject({ multiplier: 1.7, pop: 0.5, condition: 'rain', point: 'centro' });
    expect(db.rows[0].codes).toHaveLength(5);
    expect(Date.parse(String(db.rows[0].fetched_at)) - Date.parse(db.prune)).toBe(6 * 3600000);
    expect(fetchMock).toHaveBeenCalledTimes(5);
    for (const [url] of fetchMock.mock.calls) expect(new URL(String(url)).pathname).toBe('/data/2.5/forecast');
    expect(new Set(db.tables)).toEqual(new Set(['platform_config', 'weather_forecast_slots']));
  });
  it('chooses the worst eligible point without borrowing another probability', () => {
    const readings = [...module.parseSlots({ list: [slot(0.99, 300)] }, 'centro'), ...module.parseSlots({ list: [slot(0.49, 211)] }, 'playa'), ...module.parseSlots({ list: [slot(0.5, 501)] }, 'boyeros')];
    expect(module.aggregateSlots(readings, 'now')[0]).toMatchObject({ multiplier: 1.7, pop: 0.5, point: 'boyeros' });
  });
  it('keeps the possible-rain advisory between 30 and 50 percent', () => {
    const readings = [...module.parseSlots({ list: [slot(0.1, 211)] }, 'centro'), ...module.parseSlots({ list: [slot(0.3, 501)] }, 'playa')];
    expect(module.aggregateSlots(readings, 'now')[0]).toMatchObject({ multiplier: 1.7, pop: 0.3, point: 'playa' });
  });
  it('keeps four points if one fails', async () => {
    fetchMock.mockRejectedValueOnce(new Error('failure'));
    expect((await run()).body).toMatchObject({ ok: true, points_ok: 4 }); expect(db.rows[0].codes).toHaveLength(4);
  });
  it('all failed points leave existing slots intact and do not leak the key', async () => {
    fetchMock.mockRejectedValue(new Error('URL with forecast-test-key'));
    const result = await run(); expect(result.status).toBe(502); expect(JSON.stringify(result)).not.toContain('forecast-test-key');
    expect(db.rows).toEqual([]); expect(db.prune).toBe('');
  });
  it('reports write failures to the cron watchdog without pruning', async () => {
    db.failWrite = true; expect((await run()).status).toBe(500); expect(db.prune).toBe('');
  });
  it('rejects non-service callers before reading configuration', async () => {
    expect((await run('not-service')).status).toBe(401); expect(db.tables).toEqual([]); expect(fetchMock).not.toHaveBeenCalled();
  });
  it('honors the kill switch without external requests', async () => {
    db.config.set('weather_surge_enabled', false); expect((await run()).body).toMatchObject({ skipped: true }); expect(fetchMock).not.toHaveBeenCalled();
  });
});
