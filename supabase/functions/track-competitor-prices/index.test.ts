// TG-33: the real observatory handler prices each route with its pickup's weather.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
interface StubQuery {
 select(): StubQuery; eq(): StubQuery; in(): StubQuery; order(): StubQuery; limit(): StubQuery; update(): StubQuery;
 maybeSingle(): Promise<{ data: Record<string, unknown> | null; error: null }>;
 insert(rows: Array<Record<string, unknown>>): Promise<{ error: null }>;
 then(resolve: (value: unknown) => unknown): Promise<unknown>;
}
const db = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>>, calls: [] as Array<Record<string, unknown>>, fail: false }));
vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({ createClient: () => ({
 rpc: async (name: string, args: Record<string, unknown>) => {
  if (name !== 'get_weather_surge_at') throw Error('global weather must not be read');
  db.calls.push(args);
  return { data: args.p_lng === -82.38 ? 1.7 : 1, error: db.fail ? { message: 'unavailable' } : null };
 },
 from: (table: string) => {
  const rows: Record<string, unknown>[] = table === 'platform_config' ? [{ key: 'competitor_tracking_interval_min', value: 0 }]
   : table === 'competitor_routes' ? [
    { id: 'havana', pickup_lat: 23.1, pickup_lng: -82.38, dropoff_lat: 23.12, dropoff_lng: -82.38, distance_m: 3000, duration_s: 600 },
    { id: 'santiago', pickup_lat: 20.02, pickup_lng: -75.82, dropoff_lat: 20.04, dropoff_lng: -75.82, distance_m: 3000, duration_s: 600 },
   ] : table === 'competitor_category_map' ? [{ competitor: 'la_nave', competitor_category: 'moto', tricigo_service_type: 'moto_standard' }]
   : table === 'service_type_configs' ? [{ slug: 'moto_standard', base_fare_cup: 0, per_km_rate_cup: 0, per_minute_rate_cup: 0, min_fare_cup: 1000 }]
   : table === 'competitor_sessions' ? [{ credential: 'test-only' }]
   : table === 'exchange_rates' ? [{ usd_cup_rate: 1000 }] : [];
  const query: StubQuery = {
   select: () => query, eq: () => query, in: () => query, order: () => query, limit: () => query, update: () => query,
   maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
   insert: async (newRows: typeof db.rows) => { db.rows.push(...newRows); return { error: null }; },
   then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve),
  };
  return query;
 },
}) }));
vi.mock('../_shared/competitors/la-nave.ts', () => ({ laNaveAdapter: { quoteAll: async () => ({ ok: false, reason: 'unavailable' }) } }));
vi.mock('../_shared/competitors/cinco.ts', () => ({ cincoAdapter: { quoteAll: async () => ({ ok: false, reason: 'unavailable' }) } }));
let handler: (req: Request) => Promise<Response>;
beforeAll(async () => {
 vi.stubGlobal('Deno', { env: { get: (name: string) => name === 'SUPABASE_URL' ? 'https://example.supabase.co' : 'test-service' },
  serve: (h: typeof handler) => { handler = h; } });
 await import('./index.ts');
});
afterEach(() => vi.restoreAllMocks());
beforeEach(() => { db.rows = []; db.calls = []; db.fail = false; vi.spyOn(Math, 'random').mockReturnValue(0); });
const run = () => handler(new Request('https://example.supabase.co/functions/v1/track-competitor-prices', {
 method: 'POST', headers: { apikey: 'test-service' }, body: JSON.stringify({ competitor: 'la_nave' }),
}));
describe('observatory pickup weather', () => {
 it('Havana rain does not inflate Santiago comparisons', async () => {
  expect((await run()).status).toBe(200);
  expect(db.calls).toEqual([{ p_lat: 23.1, p_lng: -82.38 },{ p_lat: 20.02, p_lng: -75.82 }]);
  expect(db.rows.find(r => r.route_id === 'havana')).toMatchObject({ tricigo_price_cup: 1700, weather_surge: 1.7 });
  expect(db.rows.find(r => r.route_id === 'santiago')).toMatchObject({ tricigo_price_cup: 1000, weather_surge: 1 });
 });
 it('does not persist a comparison based on invented weather after a read failure', async () => {
  db.fail = true;
  expect((await run()).status).toBe(502); expect(db.rows).toEqual([]);
 });
});