import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { AIRPORT_PICKUP, AIRPORT_ROUTES } from './airport-routes';
import { tripKey, type FareConfigRow, type FareRuleRow, type ZoneMinimumRow, type ZoneRead } from './public-fares';

// TG-129: the anonymous read behind the service-page prices. Its own anon
// client, like lib/blog-server.ts, never the browser singleton.
//
// Freshness (R2 of the plan review): one read per process every 10 minutes
// at most, on top of the pages' own `revalidate`. A failure is never kept, so
// the next request reads again. Every read gives up after 2 seconds in total.
// A success keeps its zone minimums too: once 00725 is applied, the airport
// note shows within 10 minutes; a zone read that failed shows no note for as
// long, which never states anything false.

export const PUBLIC_FARE_VEHICLES = ['moto_standard', 'triciclo_basico', 'auto_standard', 'auto_confort'];
export const PUBLIC_FARES_TTL_MS = 600_000;
const TIMEOUT_MS = 2_000;
/** The zone read gives up before the whole read does, so it can never cost the page its prices. */
const ZONE_TIMEOUT_MS = 1_500;

/**
 * The trip the note of the service pages is asked for: from the airport's terminal 3
 * (the centre 00725 draws the zone around) to the Capitolio. get_zone_fare_minimums
 * answers only when one end is inside an active zone and the other outside, so
 * every row it returns is a minimum that applies to that trip, today. The airport
 * pages ask for each of their own trips: another zone at the destination can change it.
 */
export const ZONE_PROBE = {
  pickup: { lat: 22.9972, lng: -82.407 },
  dropoff: { lat: 23.1352, lng: -82.3597 },
} as const;

export interface PublicFaresData {
  configs: FareConfigRow[];
  rules: FareRuleRow[];
  /** platform_config.max_billable_wait_minutes, or null when it could not be read. */
  maxBillableWaitMinutes: number | null;
  /**
   * get_zone_fare_minimums (00725) for ZONE_PROBE. Empty when the function does
   * not exist (00725 is not applied in production), fails, is slow or returns
   * nothing: the page then states no zone minimum.
   */
  zoneMinimums: ZoneMinimumRow[];
  /**
   * The same, for the trip of each airport page, by tripKey(stop). `read` says that the
   * function answered and every row was usable: no rows then means that no minimum applies.
   * With false, that trip has no price: it could be under the real one.
   */
  tripMinimums: Record<string, ZoneRead>;
}

export type PublicFaresResult =
  | { ok: true; data: PublicFaresData }
  | { ok: false; reason: 'env' | 'error' | 'empty' | 'timeout' };

// The narrow slice of supabase-js the read uses.
type Client = ReturnType<typeof createClient>;

interface ReaderOptions {
  client: () => Client | null;
  now?: () => number;
  ttlMs?: number;
  timeoutMs?: number;
  zoneTimeoutMs?: number;
}

function cap(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value.trim()) : value;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : null;
}

const NOT_READ: ZoneRead = { rows: [], read: false };

function zoneRows(data: unknown): ZoneRead {
  if (!Array.isArray(data)) return NOT_READ;
  const rows = data.filter(
    (z): z is ZoneMinimumRow =>
      typeof z?.service_type === 'string' &&
      typeof z?.zone_name === 'string' &&
      z.zone_name.trim() !== '' &&
      typeof z?.min_fare_cup === 'number' &&
      Number.isFinite(z.min_fare_cup) &&
      z.min_fare_cup > 0,
  );
  return { rows, read: rows.length === data.length };
}

/** Never rejects and never waits past `timeoutMs`: any problem is "not read". */
function readZoneMinimums(
  supabase: Client,
  { pickup, dropoff }: { pickup: { lat: number; lng: number }; dropoff: { lat: number; lng: number } },
  signal: AbortSignal,
  timeoutMs: number,
): Promise<ZoneRead> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const giveUp = new Promise<ZoneRead>((resolve) => {
    timer = setTimeout(() => resolve(NOT_READ), timeoutMs);
  });
  const read = (async () => {
    try {
      const res = await supabase
        .rpc('get_zone_fare_minimums', {
          p_pickup_lat: pickup.lat,
          p_pickup_lng: pickup.lng,
          p_dropoff_lat: dropoff.lat,
          p_dropoff_lng: dropoff.lng,
        } as never)
        .abortSignal(signal);
      return res.error ? NOT_READ : zoneRows(res.data);
    } catch {
      return NOT_READ;
    }
  })();
  return Promise.race([read, giveUp]).finally(() => clearTimeout(timer));
}

/** The minimums of the trip of every airport page. Each read stands alone: one that fails takes only its page's prices. */
async function readTripMinimums(supabase: Client, signal: AbortSignal, timeoutMs: number): Promise<Record<string, ZoneRead>> {
  const [lat, lng] = AIRPORT_PICKUP;
  return Object.fromEntries(await Promise.all(AIRPORT_ROUTES.map(async ({ trip: { stop } }) => [
    tripKey(stop),
    await readZoneMinimums(supabase, { pickup: { lat, lng }, dropoff: { lat: stop[0], lng: stop[1] } }, signal, timeoutMs),
  ] as const)));
}

async function readOnce(supabase: Client, signal: AbortSignal, zoneTimeoutMs: number): Promise<PublicFaresResult> {
  const [configs, rules, waitCap, zone, tripMinimums] = await Promise.all([
    supabase
      .from('service_type_configs')
      .select('slug, min_fare_cup, free_wait_minutes, per_wait_minute_rate_cup')
      .in('slug', PUBLIC_FARE_VEHICLES)
      .eq('is_active', true)
      .abortSignal(signal),
    supabase
      .from('pricing_rules')
      .select(
        'service_type, time_window_start, time_window_end, day_of_week, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup, per_wait_minute_rate_cup',
      )
      .in('service_type', PUBLIC_FARE_VEHICLES)
      .eq('is_active', true)
      .is('zone_id', null)
      .abortSignal(signal),
    supabase
      .from('platform_config')
      .select('value')
      .eq('key', 'max_billable_wait_minutes')
      .abortSignal(signal)
      .maybeSingle(),
    readZoneMinimums(supabase, ZONE_PROBE, signal, zoneTimeoutMs),
    readTripMinimums(supabase, signal, zoneTimeoutMs),
  ]);
  if (configs.error || rules.error) return { ok: false, reason: 'error' };
  const c = (configs.data ?? []) as FareConfigRow[];
  const r = (rules.data ?? []) as FareRuleRow[];
  if (c.length === 0 || r.length === 0) return { ok: false, reason: 'empty' };
  const capValue = waitCap.error ? null : cap((waitCap.data as { value?: unknown } | null)?.value);
  return {
    ok: true,
    data: { configs: c, rules: r, maxBillableWaitMinutes: capValue, zoneMinimums: zone.rows, tripMinimums },
  };
}

/** A reader that keeps a success for `ttlMs` and shares one read among requests that arrive together. */
export function createPublicFaresReader({
  client,
  now = Date.now,
  ttlMs = PUBLIC_FARES_TTL_MS,
  timeoutMs = TIMEOUT_MS,
  zoneTimeoutMs = Math.min(ZONE_TIMEOUT_MS, timeoutMs),
}: ReaderOptions): () => Promise<PublicFaresResult> {
  let kept: { at: number; result: PublicFaresResult } | null = null;
  let inFlight: Promise<PublicFaresResult> | null = null;

  async function read(): Promise<PublicFaresResult> {
    const supabase = client();
    if (!supabase) return { ok: false, reason: 'env' };
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<PublicFaresResult>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve({ ok: false, reason: 'timeout' });
      }, timeoutMs);
    });
    try {
      return await Promise.race([
        readOnce(supabase, controller.signal, zoneTimeoutMs).catch((): PublicFaresResult => ({ ok: false, reason: 'error' })),
        timeout,
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  return async () => {
    if (kept && now() - kept.at < ttlMs) return kept.result;
    if (!inFlight) {
      inFlight = read().then((result) => {
        if (result.ok) kept = { at: now(), result };
        inFlight = null;
        return result;
      });
    }
    return inFlight;
  };
}

function anonClient(): Client | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** The prices the service pages show, or why they could not be read. */
export const getPublicFaresServer = createPublicFaresReader({ client: anonClient });
