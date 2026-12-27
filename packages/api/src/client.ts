/// <reference lib="dom" />
// ============================================================
// TriciGo — Supabase Client Factory
// Detects environment (Expo vs Next.js) and uses the correct
// env var prefix to create a shared Supabase client.
// ============================================================

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { StorageAdapter } from './storage';
import { makeTimeoutFetch } from './timeoutFetch';
import { makeSessionRecovery } from './sessionRecovery';
import { captureWebLockManager } from './webLockManager';
import { PENDING_LOGIN_STORAGE_KEY, shouldAcceptUrlSession } from '@tricigo/utils/authCallback';
import { setSearchClient } from '@tricigo/utils/searchRpc';

declare const process: { env: Record<string, string | undefined> };

// Use globalThis to survive Metro hot reloads (prevents "Multiple GoTrueClient instances")
const GLOBAL_KEY = '__tricigo_supabase_client__';
const STORAGE_KEY = '__tricigo_storage_adapter__';
// Set when the app handed its own client to setSupabaseClient().
const INJECTED_KEY = '__tricigo_supabase_client_injected__';

function getClientInstance(): SupabaseClient | null {
  return (globalThis as Record<string, unknown>)[GLOBAL_KEY] as SupabaseClient | null ?? null;
}

function setClientInstance(client: SupabaseClient): void {
  (globalThis as Record<string, unknown>)[GLOBAL_KEY] = client;
  // The search box asks the database without this client: with the session of the person, the server
  // gives it 8 s instead of 3 (P33). The address and the key are the ones of this client, never the ones
  // of the variables, which are read here in another order: the token goes nowhere else.
  const { supabaseUrl, supabaseKey } = client as unknown as { supabaseUrl?: string; supabaseKey?: string };
  setSearchClient(supabaseUrl && supabaseKey ? {
    url: supabaseUrl.trim().replace(/\/+$/, ''),
    key: supabaseKey,
    readToken: async () => (await client.auth.getSession()).data.session?.access_token,
  } : null);
}

let storageAdapter: StorageAdapter | undefined =
  (globalThis as Record<string, unknown>)[STORAGE_KEY] as StorageAdapter | undefined;

/**
 * Configure a custom storage adapter for Supabase auth.
 * Must be called before the first getSupabaseClient() call.
 */
export function configureStorage(adapter: StorageAdapter): void {
  storageAdapter = adapter;
  (globalThis as Record<string, unknown>)[STORAGE_KEY] = adapter;
}

/** The key GoTrue persists the session under (createClient `auth.storageKey`). */
export const AUTH_STORAGE_KEY = 'sb-tricigo-auth';

/**
 * Web: whether GoTrue may take the session that arrives in the URL
 * (`#access_token=…` after Google/Apple). Any page of the site parses it, and
 * anyone can build such a link with the tokens of their own account, so it is
 * taken only for a login this browser started minutes ago (the marker the login
 * page writes) and never over another account's session. See
 * @tricigo/utils/authCallback.
 */
function detectWebSessionInUrl(_url: URL, params: { [parameter: string]: string }): boolean {
  try {
    const accept = shouldAcceptUrlSession(params, {
      pendingRaw: window.localStorage.getItem(PENDING_LOGIN_STORAGE_KEY),
      storedSessionRaw: window.localStorage.getItem(AUTH_STORAGE_KEY),
      now: Date.now(),
    });
    if (accept) window.localStorage.removeItem(PENDING_LOGIN_STORAGE_KEY);
    return accept;
  } catch {
    return false;
  }
}

/**
 * Whether the last attempt to READ the persisted session threw, as opposed to
 * finding nothing. A null session from GoTrue means two very different things:
 * an unreadable store (locked iOS keychain, Android keystore failure) is "keep
 * the cached UI and retry"; a readable-but-empty store is "the session is gone,
 * go to login". Rendering the cached user in the second case runs the whole app
 * as role `anon` (2026-09-21: 32 anonymous requests, "permission denied for
 * function current_user_role" in the driver's toast).
 */
export function didAuthStorageReadFail(): boolean {
  return storageAdapter?.lastReadFailed?.(AUTH_STORAGE_KEY) ?? false;
}

/**
 * The account of the session kept on this phone: null when there is none, undefined when it could
 * not be read. GoTrue also says "no session" when the one it keeps expired and could not be renewed
 * (the app opened without internet an hour later, after it gives up trying): the session is still
 * there, and taking it for a sign-out sent people to the login (TG-501).
 */
export async function storedSessionUserId(): Promise<string | null | undefined> {
  const raw = (await storageAdapter?.getItem(AUTH_STORAGE_KEY)) ?? null;
  if (raw === null) return didAuthStorageReadFail() ? undefined : null;
  try {
    const id = (JSON.parse(raw) as { user?: { id?: unknown } } | null)?.user?.id;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}

// Static env references using dot notation so bundlers (webpack/metro)
// can resolve them at compile time. Computed access like
// process.env[`PREFIX_${name}`] is NOT replaced by webpack.
const STATIC_ENV: Record<string, () => string | undefined> = {
  SUPABASE_URL: () =>
    process.env.EXPO_PUBLIC_SUPABASE_URL ??
    process.env.NEXT_PUBLIC_SUPABASE_URL ??
    process.env.SUPABASE_URL,
  SUPABASE_ANON_KEY: () =>
    process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    process.env.SUPABASE_ANON_KEY,
};

function getEnvVar(name: string): string {
  const getter = STATIC_ENV[name];
  const value = typeof process !== 'undefined' && getter ? getter() : undefined;
  if (value) return value;

  throw new Error(
    `Missing environment variable: ${name}. ` +
      `Set EXPO_PUBLIC_${name}, NEXT_PUBLIC_${name}, or ${name}.`,
  );
}

// ── Web Lock Fix ──
// Expo Web + Supabase's GoTrueClient = deadlock. The SDK uses navigator.locks
// internally, which hangs in Metro's web environment. We permanently disable
// navigator.locks on web BEFORE any Supabase client is created so the
// GoTrueClient constructor falls back to its internal lockNoOp.
const _isWeb = typeof window !== 'undefined' && typeof document !== 'undefined';
if (_isWeb && typeof globalThis !== 'undefined') {
  // Keep the browser's manager for the company request lock (TG-273).
  captureWebLockManager();
  try {
    if ((globalThis as any).navigator?.locks) {
      Object.defineProperty((globalThis as any).navigator, 'locks', {
        value: undefined,
        configurable: true,
        writable: true,
      });
    }
  } catch { /* non-fatal */ }
}

/** No-op lock that simply executes the callback without any locking. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const lockNoOp = async (_name: string, _acquireTimeout: number, fn: () => Promise<any>) => fn();

/**
 * Monkey-patch an existing Supabase client's GoTrueClient to use no-op locks.
 * This fixes clients that were created before navigator.locks was removed
 * (e.g., surviving a Metro HMR reload).
 */
function patchClientLocks(client: SupabaseClient): void {
  try {
    const auth = client.auth as any;
    if (!auth) return;
    // Force the lock function to no-op
    auth.lock = lockNoOp;
    // If initializePromise is stuck, replace it with a resolved one
    // so getSession() and other methods don't wait forever.
    if (auth.initializePromise) {
      const testPromise = Promise.race([
        auth.initializePromise,
        new Promise((_, rej) => setTimeout(() => rej('stuck'), 50)),
      ]);
      testPromise.catch(() => {
        // The initializePromise is stuck — resolve it manually
        auth.initializePromise = Promise.resolve();
      });
    }
  } catch { /* non-fatal */ }
}

// Realtime JWT sync fix.
//
// supabase-js 2.49.x has a known gotcha: realtime.setAuth() is supposed to
// be called automatically via onAuthStateChange, but in practice the
// realtime connection gets established with only the apikey (no user JWT)
// when the session is hydrated from storage *after* the client is
// constructed — which is exactly what happens on web (persistSession).
// The result is that postgres_changes events are silently filtered by RLS
// as the `anon` role (auth.uid() = NULL), so authenticated users never
// see updates for rows they own.
//
// We explicitly pump the user's access_token into realtime:
//   1. On initial session load (whatever the auth client finds).
//   2. On every SIGNED_IN / TOKEN_REFRESHED / SIGNED_OUT event.
//
// Verified end-to-end via the .realtime-probe.mjs script (2026-04-23):
// without setAuth, events for rides.customer_id = current user DO NOT
// arrive. With setAuth, events arrive within ~1s of the server-side
// UPDATE, as expected.
function pumpRealtimeAuth(client: SupabaseClient, anonKey: string | null): void {
  const setRealtimeAuth = (token: string | null) => {
    try {
      // Passing null resets realtime auth to the anon apikey (sign-out path).
      const next = token ?? anonKey;
      if (next) client.realtime.setAuth(next);
    } catch { /* best-effort */ }
  };

  // (1) One-shot initial: whatever session is in storage at boot.
  client.auth.getSession().then(({ data }) => {
    setRealtimeAuth(data.session?.access_token ?? null);
  }).catch(() => { /* ignore */ });

  // (2) Subscribe to future auth state changes.
  client.auth.onAuthStateChange((_event, session) => {
    setRealtimeAuth(session?.access_token ?? null);
  });
}

/** Web: delete the session this module's own client persisted (see setSupabaseClient). */
function dropModuleSession(): void {
  if (!_isWeb) return;
  try {
    window.localStorage.removeItem(AUTH_STORAGE_KEY);
  } catch { /* storage blocked: there is no copy to replay */ }
}

/**
 * Use a client the app already owns as the shared one (getSupabaseClient).
 *
 * The admin panel signs in with @supabase/ssr, which keeps the session in
 * cookies so its middleware can read it. Until 2026-10 it also kept a second
 * session in this module's localStorage client and copied it over with
 * setSession() on every page and every auth event. Each copy is a network call
 * to /auth/v1/user made while holding the client's lock, so the data requests
 * waited behind them (7 such calls in the first 3 s of a page, measured
 * 2026-10-12). With one client there is one session and nothing to copy.
 *
 * It also deletes the session that module client left in localStorage, now and
 * each time the handed-over client gets a new token. Nothing in this version
 * reads that copy, but its refresh token belongs to the same session as the
 * cookies, and a panel tab still running the code from before the handover
 * keeps using it (and writing it back). On 2026-10-15 such a tab refreshed with
 * a four-day-old copy a second after the cookie client had rotated the session,
 * and Supabase revoked the whole session as a replayed token: the admin was
 * sent back to the login page.
 *
 * Call it before anything uses getSupabaseClient(). The mobile apps and the web
 * keep the client this module creates.
 */
export function setSupabaseClient(client: SupabaseClient): void {
  const g = globalThis as Record<string, unknown>;
  if (g[GLOBAL_KEY] === client) return;
  g[INJECTED_KEY] = true;
  dropModuleSession();
  client.auth.onAuthStateChange((event) => {
    if (event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN') dropModuleSession();
  });
  let anonKey: string | null = null;
  try {
    anonKey = getEnvVar('SUPABASE_ANON_KEY');
  } catch { /* the pump then leaves realtime alone on sign-out */ }
  pumpRealtimeAuth(client, anonKey);
  setClientInstance(client);
}

let networkFailureListener: (() => void) | null = null;

/**
 * Hear about requests of the shared client that got no answer (no network, a
 * timeout). The rider app re-checks its connection on it, so the offline
 * banner shows within seconds instead of at NetInfo's next check (TG-91).
 */
export function setNetworkFailureListener(listener: (() => void) | null): void {
  networkFailureListener = listener;
}

/**
 * Get or create the shared Supabase client.
 * Uses singleton pattern for client-side usage.
 */
export function getSupabaseClient(): SupabaseClient {
  const existing = getClientInstance();
  if (existing) {
    // Always patch locks on web — the singleton may predate the navigator.locks fix.
    // Not a client the app handed over: that one keeps the locks it was built with.
    if (_isWeb && !(globalThis as Record<string, unknown>)[INJECTED_KEY]) patchClientLocks(existing);
    return existing;
  }

  const supabaseUrl = getEnvVar('SUPABASE_URL');
  const supabaseAnonKey = getEnvVar('SUPABASE_ANON_KEY');

  // Set once the client exists: the fetch has to be built before it.
  let recoverSession: (() => void) | null = null;

  const clientInstance = createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      // Web: only the redirect of a login this browser started. Native apps
      // handle their sign-in links themselves (authCallback.ts).
      detectSessionInUrl: _isWeb ? detectWebSessionInUrl : false,
      ...(_isWeb ? { flowType: 'implicit' as const } : {}),
      storageKey: AUTH_STORAGE_KEY,
      // On web, provide no-op lock to prevent navigator.locks deadlock
      ...(_isWeb ? { lock: lockNoOp } : {}),
      ...(storageAdapter ? { storage: storageAdapter } : {}),
    },
    global: {
      // Bound every HTTP request with a timeout so a stalled connection
      // surfaces as an error instead of an infinite spinner (PASS #3).
      // A token PostgREST rejects starts a refresh (sessionRecovery.ts).
      fetch: makeTimeoutFetch({
        onUserTokenRejected: () => recoverSession?.(),
        onNetworkFailure: () => networkFailureListener?.(),
      }),
    },
    realtime: {
      params: {
        eventsPerSecond: 5, // Rate limit for Cuba's connectivity
      },
    },
  });

  recoverSession = makeSessionRecovery(() => clientInstance.auth.refreshSession());

  // Patch locks as a safety net (belt + suspenders)
  if (_isWeb) patchClientLocks(clientInstance);

  pumpRealtimeAuth(clientInstance, supabaseAnonKey);

  setClientInstance(clientInstance);
  return clientInstance;
}

/**
 * Create a Supabase admin client (server-side only).
 * Uses the service role key which bypasses RLS.
 */
export function getSupabaseAdmin(): SupabaseClient {
  const supabaseUrl = getEnvVar('SUPABASE_URL');
  const serviceRoleKey =
    typeof process !== 'undefined'
      ? process.env['SUPABASE_SERVICE_ROLE_KEY']
      : undefined;

  if (!serviceRoleKey) {
    throw new Error(
      'SUPABASE_SERVICE_ROLE_KEY is required for admin operations.',
    );
  }

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

export type { SupabaseClient };
