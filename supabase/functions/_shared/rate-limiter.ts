// ============================================================
// TriciGo — Rate Limiter (DB-backed with in-memory fallback)
// BUG-087/088 fix: Uses PostgreSQL check_rate_limit() RPC for
// persistence across restarts and cross-isolate sharing.
// Falls back to in-memory if DB is unavailable.
// ============================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { getServiceKey } from './service-key.ts';

/**
 * Where a call was counted: the database (check_rate_limit) or this isolate's memory
 * (no service client, or check_rate_limit failed). A give-back has to go to the same
 * place: the database never counted a memory token, so refund_rate_limit cannot free it.
 */
export type RateLimitSource = 'db' | 'memory';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
  source: RateLimitSource;
}

// --------------- In-memory fallback ---------------
const localStore = new Map<string, { count: number; resetAt: number }>();

setInterval(() => {
  const now = Date.now();
  for (const [key, val] of localStore) {
    if (val.resetAt <= now) localStore.delete(key);
  }
}, 30_000);

function rateLimitLocal(
  key: string,
  maxRequests: number,
  windowMs: number,
): RateLimitResult {
  const now = Date.now();
  const entry = localStore.get(key);

  if (!entry || entry.resetAt <= now) {
    localStore.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: maxRequests - 1, retryAfterMs: 0, source: 'memory' };
  }

  // Count every call, denied or not, like check_rate_limit (00105). Callers that give
  // a denied request's token back (send-sms-otp's send lock) would otherwise remove
  // the token of the request that holds the bucket.
  entry.count++;
  if (entry.count > maxRequests) {
    return { allowed: false, remaining: 0, retryAfterMs: entry.resetAt - now, source: 'memory' };
  }
  return { allowed: true, remaining: maxRequests - entry.count, retryAfterMs: 0, source: 'memory' };
}

function refundLocal(key: string): void {
  const entry = localStore.get(key);
  if (entry && entry.count > 0) entry.count--;
}

// --------------- DB-backed rate limiter ---------------

let _supabase: ReturnType<typeof createClient> | null = null;

function getServiceClient() {
  if (!_supabase) {
    const url = Deno.env.get('SUPABASE_URL');
    const key = getServiceKey();
    if (!url || !key) return null;
    _supabase = createClient(url, key);
  }
  return _supabase;
}

export async function rateLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
): Promise<RateLimitResult> {
  try {
    const supabase = getServiceClient();
    if (!supabase) return rateLimitLocal(key, maxRequests, windowMs);

    const windowSeconds = Math.ceil(windowMs / 1000);
    const { data, error } = await supabase.rpc('check_rate_limit', {
      p_key: key,
      p_max_requests: maxRequests,
      p_window_seconds: windowSeconds,
    });

    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) throw new Error('Empty response from check_rate_limit');

    return {
      allowed: row.allowed,
      remaining: Math.max(0, maxRequests - row.current_count),
      retryAfterMs: row.allowed ? 0 : Math.max(0, new Date(row.reset_at).getTime() - Date.now()),
      source: 'db',
    };
  } catch (err) {
    // Graceful degradation: fall back to in-memory
    console.warn('[rate-limiter] DB rate limit failed, using in-memory fallback:', (err as Error).message);
    return rateLimitLocal(key, maxRequests, windowMs);
  }
}

/**
 * Refund one unit of a rate-limit budget for the CURRENT window.
 *
 * `rateLimit` increments the counter unconditionally, before the gated
 * action's outcome is known. Call this when the action ultimately failed and
 * NO real work was done (e.g. the SMS provider rejected the send), so a user
 * who never received a code isn't locked out of retrying — the budget is meant
 * to throttle *successful* sends, not provider failures.
 *
 * Pass the `source` the matching rateLimit() call returned. A token counted in
 * memory (check_rate_limit failed) is given back in memory; sent to
 * refund_rate_limit it would free nothing, and the memory token would stay taken
 * for the whole window (send-sms-otp's send lock then held every retry back for
 * 60 s with a "sent" answer and no SMS). Without `source`, the give-back goes to
 * the database whenever there is a service client, as before.
 *
 * Best-effort: a missing RPC (migration 00500 not yet applied) or any DB error
 * is swallowed so it can never block the caller's failure path.
 */
export async function refundRateLimit(key: string, windowMs: number, source?: RateLimitSource): Promise<void> {
  try {
    const supabase = getServiceClient();
    if (!supabase || source === 'memory') {
      // In-memory fallback path: give the local token back.
      refundLocal(key);
      return;
    }
    const windowSeconds = Math.ceil(windowMs / 1000);
    const { error } = await supabase.rpc('refund_rate_limit', {
      p_key: key,
      p_window_seconds: windowSeconds,
    });
    if (error) throw error;
  } catch (err) {
    // Non-fatal: the token simply stays consumed (conservative).
    console.warn('[rate-limiter] refund failed (non-fatal):', (err as Error).message);
  }
}

export function rateLimitResponse(
  retryAfterMs: number,
  corsHeaders: Record<string, string> = {},
): Response {
  const retryAfterSec = Math.ceil(retryAfterMs / 1000);
  return new Response(
    // `retryAfterSec` is duplicated into the JSON body so a browser can read
    // it even when it can't access the `Retry-After` response header. The
    // header still carries it for native clients (no CORS) and standard tooling.
    JSON.stringify({ error: 'Too many requests. Try again later.', retryAfterSec }),
    {
      status: 429,
      headers: {
        // Spread caller CORS headers first so the 429 is readable cross-origin.
        // Without these the browser blocks the response and the client only
        // sees an opaque network error (can't tell it was a rate limit).
        ...corsHeaders,
        'Content-Type': 'application/json',
        'Retry-After': String(retryAfterSec),
        'Access-Control-Expose-Headers': 'Retry-After',
      },
    },
  );
}
