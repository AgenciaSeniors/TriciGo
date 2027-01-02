import { useEffect } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { configureStorage, createStorageAdapter, authService, customerService, storedSessionUserId } from '@tricigo/api';
import { identifyUser, resetAnalytics, logger, realEmail } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { useChatStore } from '@/stores/chat.store';
import { useNotificationStore } from '@/stores/notification.store';
import { clearLastBalances } from '@/hooks/useHomeBalance';
import type { User } from '@tricigo/types';
import { SECURE_STORE_SERVICE } from '@/lib/secureStoreService';

// ── Offline auth cache ──
// The Supabase session survives offline in SecureStore, but the in-memory auth
// store does not. When the user fetch fails on a network blip we must NOT sign
// the passenger out — we rehydrate from this last-known snapshot so they stay
// inside the app instead of bouncing to login. When the network returns the
// normal fetch refreshes it.
const USER_CACHE_KEY = 'tricigo_client_user_cache_v1';

async function cacheUser(user: User | null): Promise<void> {
  try {
    if (user) await AsyncStorage.setItem(USER_CACHE_KEY, JSON.stringify(user));
  } catch {
    /* best effort — cache is an optimization, never a hard dependency */
  }
}

async function clearAuthCache(): Promise<void> {
  try {
    await AsyncStorage.removeItem(USER_CACHE_KEY);
  } catch {
    /* best effort */
  }
}

async function readCachedUser(): Promise<User | null> {
  try {
    const raw = await AsyncStorage.getItem(USER_CACHE_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

/**
 * Why the caller has no session to show:
 *  - 'session_missing': GoTrue answered "no session" (getSession resolved null,
 *    or the auth listener fired with a null session).
 *  - 'transient_error': the lookup threw or timed out — nothing is known.
 */
type HydrateReason = 'session_missing' | 'transient_error';

/** Whether a user of this id may be shown: the session's, or any while no session is known. Signed out (null), nobody. */
function fitsSession(userId: string): boolean {
  const { sessionUserId } = useAuthStore.getState();
  return sessionUserId === undefined || sessionUserId === userId;
}

/**
 * Rehydrate the session UI from the offline cache, or reset() only when there
 * is genuinely nothing to show. Keeps the passenger in the app on a network
 * blip instead of ejecting to login.
 */
async function hydrateFromCacheOrReset(
  setUser: (user: User | null) => void,
  reset: () => void,
  isMounted: () => boolean,
  reason: HydrateReason,
): Promise<void> {
  if (!isMounted()) return;
  // While the phone's storage answers, somebody can sign in or out, or a load can end: what this
  // one was going to do is old then, also when that load is of the same account.
  const start = useAuthStore.getState();
  let account = start.sessionUserId;
  const superseded = () => {
    const { user, sessionUserId } = useAuthStore.getState();
    return !isMounted() || sessionUserId !== account
      || (user !== null && user !== start.user && fitsSession(user.id));
  };
  // A null session is only "keep the cached UI" when the store could not be
  // READ (locked keychain, keystore failure). When it answered "nothing here"
  // the session is genuinely gone, and rendering the cached passenger would run
  // every request as role `anon` (the 2026-09-21 driver-app incident). Only a
  // missing session is judged this way; a transient error with a session
  // present keeps the old behaviour.
  // GoTrue also answers "no session" for one that expired and could not be renewed: the app opened
  // without internet an hour later. That one is still on the phone, and says whose it is (TG-501).
  if (reason === 'session_missing' || account === undefined) {
    const stored = await storedSessionUserId();
    if (superseded()) return;
    if (reason === 'session_missing' && stored === null) {
      logger.warn('[Auth] no session in storage and the read succeeded: signing out the cached UI');
      await clearAuthCache();
      if (!superseded()) reset();
      return;
    }
    if (stored && account === undefined) {
      account = stored;
      useAuthStore.setState({ sessionUserId: stored });
    }
  }
  // Already showing a signed-in user → stay put.
  // One of another account than the session's is not kept, here or from the cache: a failed load of
  // the new account must not leave the previous one's data on screen (as in the driver app, TG-481).
  if (start.user && fitsSession(start.user.id)) return;
  const cached = await readCachedUser();
  if (superseded()) return;
  if (cached && fitsSession(cached.id)) {
    setUser(cached);
    identifyUser(cached.id, { email: realEmail(cached.email) ?? undefined });
    customerService.ensureProfile(cached.id).catch(() => { /* offline — best effort */ });
    return;
  }
  // Signed in, and nothing of the account on this phone: never the login. It waits, and
  // AccountUnread asks again (TG-501). The login is for when nobody is signed in.
  if (account) useAuthStore.getState().waitForAccount();
  else reset();
}

/**
 * Reads the account again while it could not be read. Without a limit of our own, unlike the first
 * read: on a line that takes 14 seconds, a limit of 8 would never let anybody in.
 */
export async function retryAccount(): Promise<void> {
  const { accountUnread, sessionUserId } = useAuthStore.getState();
  if (!accountUnread || !sessionUserId) return;
  try {
    const user = await authService.getUserById(sessionUserId);
    const now = useAuthStore.getState();
    if (!user || !now.accountUnread || now.sessionUserId !== sessionUserId) return;
    now.setUser(user);
    identifyUser(user.id, { email: realEmail(user.email) ?? undefined });
    void cacheUser(user);
    customerService.ensureProfile(user.id).catch(() => { /* best effort */ });
  } catch {
    // Still no answer: it is asked again. A session that ended arrives as SIGNED_OUT.
  }
}

// Use SecureStore on native, localStorage on web
// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const localStorage: any;

const storageOps =
  Platform.OS === 'web'
    ? {
        get: (key: string) => Promise.resolve(localStorage.getItem(key)),
        set: (key: string, value: string) => {
          localStorage.setItem(key, value);
          return Promise.resolve();
        },
        remove: (key: string) => {
          localStorage.removeItem(key);
          return Promise.resolve();
        },
      }
    : (() => {
        const SecureStore = require('expo-secure-store');
        // iOS only: expo-secure-store defaults to WHEN_UNLOCKED, which makes the
        // item unreadable while the device is LOCKED. The passenger app has no
        // background location task, so it is less exposed than the driver app
        // (Sentry TRICIGO-MOBILE-14), but it is still woken while locked — by a
        // push notification — and reads the session on that path. Kept identical
        // to apps/driver/src/hooks/useAuth.ts on purpose. No-op on Android, whose
        // keystore has no equivalent locked-device restriction.
        // See SECURE_STORE_SERVICE for why the service rename is load-bearing.
        const secureStoreOptions = {
          keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
          keychainService: SECURE_STORE_SERVICE,
        };
        return {
          get: (key: string) => SecureStore.getItemAsync(key, secureStoreOptions),
          set: (key: string, value: string) =>
            SecureStore.setItemAsync(key, value, secureStoreOptions),
          remove: (key: string) => SecureStore.deleteItemAsync(key, secureStoreOptions),
        };
      })();

// Entries written before the service rename, under expo-secure-store's default
// service. Read-only: createStorageAdapter adopts them into the current store on
// first read, then clears them.
const legacyStorageOps =
  Platform.OS === 'web'
    ? undefined
    : (() => {
        const SecureStore = require('expo-secure-store');
        return {
          get: (key: string) => SecureStore.getItemAsync(key),
          remove: (key: string) => SecureStore.deleteItemAsync(key),
        };
      })();

const adapter = createStorageAdapter(storageOps, {
  legacy: legacyStorageOps,
  // The error GoTrue never sees; without it a session-less app running as
  // `anon` (2026-09-21, driver app) is undiagnosable.
  onReadError: (key, error) => {
    logger.warn('[Auth] session storage read failed', { key, error: String(error) });
  },
});
configureStorage(adapter);

/** Wrap a promise with a timeout */
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (val) => { clearTimeout(timer); resolve(val); },
      (err) => { clearTimeout(timer); reject(err); },
    );
  });
}

/**
 * On web, fetch the user profile directly via REST API, bypassing the
 * Supabase JS SDK which can hang due to internal lock contention.
 */
async function fetchUserDirectWeb(userId: string, accessToken: string, anonKey: string): Promise<User | null> {
  const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) return null;

  const res = await fetch(`${supabaseUrl}/rest/v1/users?id=eq.${userId}&select=*`, {
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'apikey': anonKey,
      'Accept': 'application/json',
    },
  });
  if (!res.ok) return null;
  const rows = await res.json();
  return rows?.[0] ?? null;
}

/**
 * How the live session was created ('apple' | 'google' | 'phone' | 'email').
 * The onboarding guard in `app/_layout.tsx` needs it: a social sign-in must
 * never be pushed through a mandatory "type your name" screen (Apple
 * Guideline 4 — Apple already gave us the name), while a phone/OTP sign-up
 * still must be, because no provider hands us one there.
 */
function providerOf(sessionUser: unknown): string | null {
  return (
    (sessionUser as { app_metadata?: { provider?: string } } | null | undefined)?.app_metadata
      ?.provider ?? null
  );
}

export function useAuthInit() {
  const setUser = useAuthStore((s) => s.setUser);
  const setAuthProvider = useAuthStore((s) => s.setAuthProvider);
  const reset = useAuthStore((s) => s.reset);

  useEffect(() => {
    let mounted = true;

    async function init() {
      // ── WEB FAST PATH ──
      // On web, the Supabase JS SDK's getSession() frequently hangs due to
      // internal lock contention with navigator.locks. Bypass it entirely:
      // read the session from localStorage, then fetch the user via REST.
      if (Platform.OS === 'web') {
        try {
          const raw = localStorage.getItem('sb-tricigo-auth');
          if (raw) {
            const parsed = JSON.parse(raw);
            const expiresAt = parsed.expires_at ?? 0;
            const now = Math.floor(Date.now() / 1000);

            if (expiresAt > now && parsed.user?.id && parsed.access_token) {
              const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
              const user = await withTimeout(
                fetchUserDirectWeb(parsed.user.id, parsed.access_token, anonKey),
                5000,
                'fetchUserDirectWeb',
              );
              if (mounted && user && fitsSession(user.id)) {
                logger.info('[Auth] Web fast-path: session restored from localStorage');
                setAuthProvider(providerOf(parsed.user));
                setUser(user);
                identifyUser(user.id, { email: realEmail(user.email) ?? undefined });
                customerService.ensureProfile(user.id).catch((err) =>
                  logger.warn('[Auth] Failed to ensure profile:', { error: String(err) }),
                );
                return;
              }
            }
          }
        } catch (err) {
          logger.warn('[Auth] Web fast-path failed, falling back to SDK:', { error: String(err) });
        }
      }

      // ── STANDARD PATH (native + web fallback) ──
      let asked: string | undefined;
      // Somebody signed out, or in with another account, while this one's row was read: neither its
      // answer nor its failure counts any more.
      const isOld = () => !!asked && !fitsSession(asked);
      try {
        const session = await withTimeout(authService.getSession(), 8000, 'getSession');
        if (session && mounted) {
          setAuthProvider(providerOf(session.user));
          asked = session.user?.id;
          const user = asked
            ? await withTimeout(authService.getUserById(asked), 8000, 'getUserById')
            : await withTimeout(authService.getCurrentUser(), 8000, 'getCurrentUser');
          if (isOld()) return;
          if (mounted) setUser(user);
          if (user) {
            identifyUser(user.id, { email: realEmail(user.email) ?? undefined });
            cacheUser(user);
            customerService.ensureProfile(user.id).catch((err) =>
              logger.warn('[Auth] Failed to ensure profile:', { error: String(err) }),
            );
          }
        } else if (mounted) {
          // Same rule as the listener above: a null session is "we could not
          // read one", not "there isn't one". getSession() used to REJECT on a
          // locked keychain and land in the catch below, which hydrates; the
          // adapter now reports that read as null, so this branch must hydrate
          // too. hydrateFromCacheOrReset resets by itself when nothing is cached.
          await hydrateFromCacheOrReset(setUser, reset, () => mounted, 'session_missing');
        }
      } catch (err) {
        if (isOld()) return;
        const errMsg = err instanceof Error ? err.message : String(err);
        if (errMsg.includes('Lock broken') || errMsg.includes('timed out')) {
          logger.warn(`[Auth] SDK init failed (${errMsg}), trying direct fetch...`);
          // Last resort on web: direct REST fetch
          if (Platform.OS === 'web') {
            try {
              const raw = localStorage.getItem('sb-tricigo-auth');
              if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed.user?.id && parsed.access_token) {
                  const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
                  const user = await withTimeout(
                    fetchUserDirectWeb(parsed.user.id, parsed.access_token, anonKey),
                    5000,
                    'fetchUserDirectWeb-fallback',
                  );
                  if (mounted && user && fitsSession(user.id)) {
                    setUser(user);
                    cacheUser(user);
                    return;
                  }
                }
              }
            } catch { /* exhausted all options */ }
          }
        }
        // The user fetch threw (network / timeout / lock) — not proof the
        // session is gone. Keep the passenger in the app via the cache instead
        // of ejecting to login; the next online fetch refreshes it.
        await hydrateFromCacheOrReset(setUser, reset, () => mounted, 'transient_error');
      }
    }

    init();

    // ── AUTH STATE LISTENER ──
    // Still register the Supabase listener for sign-in/sign-out events.
    // This handles OAuth redirects, token refresh, and sign-out.
    const { data: { subscription } } = authService.onAuthStateChange(
      (event, session) => {
        if (!mounted) return;
        // The account changes here, before its row loads (only a store write: no SDK call).
        const sessionUserId = event === 'SIGNED_OUT' ? null : (session as { user?: { id?: string } } | null)?.user?.id;
        if (sessionUserId !== undefined) useAuthStore.setState({ sessionUserId });
        if (event === 'SIGNED_OUT') {
          resetAnalytics();
          reset();
          useRideStore.getState().resetAll();
          useChatStore.getState().reset();
          useNotificationStore.getState().reset();
          // Safe to wipe the offline cache: this is an EXPLICIT sign-out, not a
          // session we merely failed to read.
          clearAuthCache();
          // The last balance shown offline goes too (TG-91).
          void clearLastBalances();
        } else if (!session) {
          // A null session that did NOT arrive as SIGNED_OUT means "we could not
          // read one", not "there isn't one" — the iOS keychain reports a locked
          // read as null now rather than throwing it into the void
          // (createStorageAdapter). Rehydrate from the offline snapshot instead
          // of bouncing to login; it falls back to reset() by itself when there
          // is genuinely nothing cached. Kept in step with the driver app.
          // Deferred: SDK calls inside this callback deadlock
          // _notifyAllSubscribers (see the note below).
          setTimeout(() => {
            if (!mounted) return;
            void hydrateFromCacheOrReset(setUser, reset, () => mounted, 'session_missing');
          }, 0);
        } else if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
          // IMPORTANT: Defer SDK calls to avoid deadlock.
          // _notifyAllSubscribers awaits this callback. If we call
          // supabase.from(...) here, it awaits initializePromise which
          // waits for _notifyAllSubscribers → circular deadlock.
          setTimeout(async () => {
            if (!mounted) return;
            const userId = (session as any).user?.id;
            // An answer, or a failure, about an account that is no longer the session's is dropped.
            const isOld = () => !!userId && !fitsSession(userId);
            if (isOld()) return;
            try {
              setAuthProvider(providerOf((session as any).user));
              const user = userId
                ? await authService.getUserById(userId)
                : await authService.getCurrentUser();
              if (isOld()) return;
              if (mounted) setUser(user);
              if (user) {
                identifyUser(user.id, { email: realEmail(user.email) ?? undefined });
                cacheUser(user);
              }
            } catch {
              // Network/transient failure — never eject on a blip. Keep the
              // passenger in the app via the cache (a real invalidation arrives
              // as a separate SIGNED_OUT event).
              if (isOld()) return;
              await hydrateFromCacheOrReset(setUser, reset, () => mounted, 'transient_error');
            }
          }, 0);
        }
      },
    );

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [setUser, setAuthProvider, reset]);
}
