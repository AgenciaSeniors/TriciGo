import 'server-only';
import { createClient } from '@supabase/supabase-js';
import type { FareConfigRow, FareRuleRow } from './public-fares';

// TG-129: the anonymous read behind the service-page prices. Its own anon
// client, like lib/blog-server.ts, never the browser singleton.
//
// Freshness (R2 of the plan review): one read per process every 10 minutes
// at most, on top of the pages' own `revalidate`. A failure is never kept, so
// the next request reads again. Every read gives up after 2 seconds in total.

export const PUBLIC_FARE_VEHICLES = ['moto_standard', 'triciclo_basico', 'auto_standard', 'auto_confort'];
export const PUBLIC_FARES_TTL_MS = 600_000;
const TIMEOUT_MS = 2_000;

export interface PublicFaresData {
  configs: FareConfigRow[];
  rules: FareRuleRow[];
  /** platform_config.max_billable_wait_minutes, or null when it could not be read. */
  maxBillableWaitMinutes: number | null;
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
}

function cap(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value.trim()) : value;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : null;
}

async function readOnce(supabase: Client, signal: AbortSignal): Promise<PublicFaresResult> {
  const [configs, rules, waitCap] = await Promise.all([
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
  ]);
  if (configs.error || rules.error) return { ok: false, reason: 'error' };
  const c = (configs.data ?? []) as FareConfigRow[];
  const r = (rules.data ?? []) as FareRuleRow[];
  if (c.length === 0 || r.length === 0) return { ok: false, reason: 'empty' };
  const capValue = waitCap.error ? null : cap((waitCap.data as { value?: unknown } | null)?.value);
  return { ok: true, data: { configs: c, rules: r, maxBillableWaitMinutes: capValue } };
}

/** A reader that keeps a success for `ttlMs` and shares one read among requests that arrive together. */
export function createPublicFaresReader({
  client,
  now = Date.now,
  ttlMs = PUBLIC_FARES_TTL_MS,
  timeoutMs = TIMEOUT_MS,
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
        readOnce(supabase, controller.signal).catch((): PublicFaresResult => ({ ok: false, reason: 'error' })),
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
