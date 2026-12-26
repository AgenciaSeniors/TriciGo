import { useEffect } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { authService, storedSessionUserId, driverService, getSupabaseClient, realtimeStatusLogger, rideService } from '@tricigo/api';
import { logger } from '@tricigo/utils';
import { identifyUser, resetAnalytics, realEmail } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useChatStore } from '@/stores/chat.store';
import { useDriverRideStore } from '@/stores/ride.store';
import { useOfferPauseStore } from '@/stores/offerPause.store';
import { useNotificationStore } from '@/stores/notification.store';
import type { User } from '@tricigo/types';
// Configures the Supabase session storage (SecureStore) on import. The JS entry point loads it
// first, so the client never starts without it, also when Android runs the app with no screen.
import '@/lib/authStorage';

// ── Offline auth cache ──
// The Supabase session lives in SecureStore and survives offline, but the
// in-memory auth store does not. When the profile/user fetch fails on a
// network blip we must NOT sign the driver out — instead we rehydrate the UI
// from this last-known snapshot so they stay inside the app (their profile /
// home) with an offline banner, exactly like Uber/Bolt. See loadUserAndProfile
// below: a thrown user fetch is treated as transient, never as a sign-out.
const USER_CACHE_KEY = 'tricigo_driver_user_cache_v1';
const PROFILE_CACHE_KEY = 'tricigo_driver_profile_cache_v1';

async function cacheAuthSnapshot(user: User | null, profile: unknown | null): Promise<void> {
  try {
    if (user) await AsyncStorage.setItem(USER_CACHE_KEY, JSON.stringify(user));
    if (profile) await AsyncStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(profile));
  } catch {
    /* best effort — cache is an optimization, never a hard dependency */
  }
}

async function clearAuthCache(): Promise<void> {
  try {
    await AsyncStorage.multiRemove([USER_CACHE_KEY, PROFILE_CACHE_KEY]);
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

/** The copy of this account's profile. The one of whoever used the phone before is none (TG-501). */
async function readCachedProfile(userId: string): Promise<unknown | null> {
  try {
    const raw = await AsyncStorage.getItem(PROFILE_CACHE_KEY);
    const profile = raw ? (JSON.parse(raw) as { user_id?: unknown } | null) : null;
    return profile?.user_id === userId ? profile : null;
  } catch {
    return null;
  }
}

// ── Auth identity ──
// The account the Supabase session belongs to (`sessionUserId` in the auth store), and a generation
// bumped every time that account changes (another account, a sign-out). One rule for every async
// path below (the listener's loads and its no-session recovery, init, the web REST paths, the
// safety fallback): it captures the generation before it is scheduled or started, and checks it
// before any reset, setUser, profile update or cache restore. Work of an older generation is
// dropped: a late answer of a previous session never changes the current one (TG-164, B2/B3). A
// token refresh or a new sign-in of the same account keeps the generation, so its loads still apply.

function authGeneration(): number {
  return useAuthStore.getState().sessionGeneration;
}

/**
 * The session now belongs to `userId` (null: signed out). On a change of account the inbox moves
 * to the new one at once, before its profile loads, so the previous account's answers still on
 * their way are dropped (B2). Returns the generation a load for this session must hold.
 */
function claimAuthIdentity(userId: string | null): number {
  const { sessionUserId, sessionGeneration } = useAuthStore.getState();
  if (userId === sessionUserId) return sessionGeneration;
  useAuthStore.setState({ sessionUserId: userId, sessionGeneration: sessionGeneration + 1 });
  if (userId) useNotificationStore.getState().bindOwner(userId);
  return sessionGeneration + 1;
}

/** A guard shaped like `mounted`: current while the hook is mounted and the generation holds. */
function loadGuard(mounted: { current: boolean }, generation: number): { readonly current: boolean } {
  return { get current() { return mounted.current && generation === authGeneration(); } };
}

/** The guard of work starting now, for the session as it is now. */
function guardNow(mounted: { current: boolean }): { readonly current: boolean } {
  return loadGuard(mounted, authGeneration());
}

/** Whether a user of this id may be shown: the session's, or any while no session is known. Signed out (null), nobody. */
function fitsSession(userId: string): boolean {
  const { sessionUserId } = useAuthStore.getState();
  return sessionUserId === undefined || sessionUserId === userId;
}

/**
 * The session the web keeps in localStorage, if it is for the account the session now has (or
 * none is known yet). Claims it before the direct REST load starts, so the listener's own event for
 * the same account keeps the generation, and another account's sign-in drops the load.
 */
function claimStoredWebSession(
  mounted: { current: boolean },
  parsed: { user?: { id?: unknown } },
): { userId: string; guard: { readonly current: boolean } } | null {
  const userId = parsed.user?.id;
  if (typeof userId !== 'string' || !fitsSession(userId)) return null;
  return { userId, guard: loadGuard(mounted, claimAuthIdentity(userId)) };
}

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
 * Load the driver profile resiliently and update the store — the PROFILE layer.
 *
 * A FAILED fetch (network/timeout/token race) must NOT be mistaken for
 * "no profile", otherwise an already-approved driver gets bounced into the
 * registration form. `getProfileResilient` retries transient errors and
 * returns a discriminated result:
 *   - ok + non-null → set the profile (home) and cache the fresh snapshot.
 *   - ok + null → a genuine missing row → route the new applicant to onboarding
 *     immediately (setProfile(null) sets isProfileLoaded), and cache the user
 *     without a profile so a later offline cold start knows a profile is pending.
 *   - !ok (transient survived all retries) → prefer the cached profile so an
 *     approved driver keeps their home offline; if there is no cache, flag the
 *     error so `_layout` holds the spinner and retries — NEVER onboarding.
 */
async function applyDriverProfile(
  user: User,
  setProfile: (profile: any) => void,
  setProfileError: () => void,
  mounted: { current: boolean },
) {
  const result = await driverService.getProfileResilient(user.id);
  if (!mounted.current) return;
  if (result.ok) {
    setProfile(result.profile);
    // Persist the fresh snapshot for offline cold starts. When the profile is
    // null (row absent) only the user is cached — hydrateFromCacheOrReset treats
    // "user cached, no profile cached" as an UNCONFIRMED profile (spinner+retry),
    // never as "onboarding", so an approved-but-not-yet-cached driver is safe.
    cacheAuthSnapshot(user, result.profile);
  } else {
    const cachedProfile = await readCachedProfile(user.id);
    if (!mounted.current) return;
    if (cachedProfile) setProfile(cachedProfile);
    else setProfileError();
  }
}

/**
 * Why the caller has no session to show:
 *  - 'session_missing': GoTrue answered "no session" (getSession resolved null,
 *    or the auth listener fired with a null session).
 *  - 'transient_error': the lookup threw or timed out — nothing is known.
 */
type HydrateReason = 'session_missing' | 'transient_error';

/**
 * Rehydrate the session UI from the offline cache, or reset() only when there
 * is genuinely nothing to show — the USER layer. Called from the transient-error
 * paths so a network blip keeps the driver inside the app instead of bouncing to
 * login.
 *
 * A null session is ambiguous: the keychain may have been unreadable (locked
 * iOS device — keep the cached UI, #802/#804) or genuinely empty (signed out
 * elsewhere, storage wiped). The adapter now tells them apart. When the store
 * answered and held nothing, rehydrating would paint a signed-in driver whose
 * every request goes out as `anon` — the 2026-09-21 "Conectarme" incident — so
 * that case signs out instead.
 */
async function hydrateFromCacheOrReset(
  setUser: (user: any) => void,
  setProfile: (profile: any) => void,
  setProfileError: () => void,
  reset: () => void,
  mounted: { current: boolean },
  reason: HydrateReason,
) {
  if (!mounted.current) return;

  // GoTrue also answers "no session" for one that expired and could not be renewed: the app opened
  // without internet an hour later. That one is still on the phone, and says whose it is (TG-501).
  if (reason === 'session_missing' || useAuthStore.getState().sessionUserId === undefined) {
    const stored = await storedSessionUserId();
    if (!mounted.current) return;
    if (reason === 'session_missing' && stored === null) {
      logger.warn('[Auth] no session in storage and the read succeeded: signing out the cached UI');
      await clearAuthCache();
      if (mounted.current) reset();
      return;
    }
    // The same generation: it is the session this work started for, now with its name.
    if (stored && useAuthStore.getState().sessionUserId === undefined) {
      useAuthStore.setState({ sessionUserId: stored });
      useNotificationStore.getState().bindOwner(stored);
    }
  }

  // Already showing a signed-in user → a prior load already resolved the profile
  // (home) or set the error-spinner+retry state. Do NOT touch the profile gate:
  // forcing setProfileLoaded() here would clear an in-progress profileLoadError
  // and bounce an approved driver to onboarding on a flaky reconnect. Just stay.
  //
  // A user of another account than the session's is not kept: a failed load of the new account
  // must not leave the previous one's data on screen (B2). It is signed out of the UI below.
  const existingUser = useAuthStore.getState().user;
  if (existingUser && fitsSession(existingUser.id)) {
    return;
  }

  // Cold start with no in-memory user (e.g. app launched offline): rebuild the
  // session from the last cached snapshot so the profile/home stays available.
  const cachedUser = await readCachedUser();
  if (!mounted.current) return;
  // A load of this same session ended while the phone's storage answered: it wins.
  const loadedUser = useAuthStore.getState().user;
  if (loadedUser && fitsSession(loadedUser.id)) return;
  if (cachedUser && fitsSession(cachedUser.id)) {
    setUser(cachedUser);
    identifyUser(cachedUser.id, { email: realEmail(cachedUser.email) ?? undefined, role: 'driver' });
    const cachedProfile = await readCachedProfile(cachedUser.id);
    // Only while what is on screen is still that cached user: a load that ended meanwhile wins.
    if (mounted.current && useAuthStore.getState().user === cachedUser) {
      if (cachedProfile) {
        setProfile(cachedProfile);
      } else {
        // Offline with no cached profile: we CANNOT distinguish "new applicant"
        // from "approved but never cached" (the profile cache is only written on
        // a successful online fetch; realtime approval updates do not write it).
        // #801's rule is to never show onboarding on an unconfirmed profile, so
        // flag the error → _layout shows the spinner and retries
        // getProfileResilient every 4s, resolving to home or onboarding the
        // moment connectivity returns. setUser above set authUserId so the retry
        // gate fires.
        setProfileError();
      }
    }
    return;
  }

  // Signed in, and nothing of the account on this phone: never the login. It waits, and
  // AccountUnread asks again (TG-501). The login is for when nobody is signed in.
  if (!mounted.current) return;
  if (useAuthStore.getState().sessionUserId) useAuthStore.getState().waitForAccount();
  else reset();
}

/**
 * Reads the account again while it could not be read. Without a limit of our own, unlike the first
 * read: on a line that takes 14 seconds, a limit of 8 would never let anybody in.
 */
export async function retryAccount(): Promise<void> {
  const { accountUnread, sessionUserId } = useAuthStore.getState();
  if (!accountUnread || !sessionUserId) return;
  const guard = guardNow({ current: true });
  try {
    const user = await authService.getUserById(sessionUserId);
    if (!user || !guard.current || !useAuthStore.getState().accountUnread) return;
    useAuthStore.getState().setUser(user);
    identifyUser(user.id, { email: realEmail(user.email) ?? undefined, role: 'driver' });
    const { setProfile, setProfileError } = useDriverStore.getState();
    await applyDriverProfile(user, setProfile, setProfileError, guard);
  } catch {
    // Still no answer: it is asked again. A session that ended arrives as SIGNED_OUT.
  }
}

/** Helper: load user + driver profile and update stores */
async function loadUserAndProfile(
  setUser: (user: any) => void,
  setProfile: (profile: any) => void,
  setProfileError: () => void,
  reset: () => void,
  mounted: { current: boolean },
  userId?: string,
) {
  try {
    // Use getUserById when userId is known (avoids extra auth.getUser() HTTP call).
    // Time-box the fetch so a hung request on a flaky network fails fast into the
    // cache-hydration path below instead of stalling the loading gate.
    //
    // NOTE (load-bearing invariant): every call site passes session.user?.id, so
    // getUserById is used — it THROWS on offline / 401 (→ caught → cache hydrate),
    // it never resolves to null. getCurrentUser() CAN return null offline (it
    // ignores getUser()'s error), which would hit the reset() branch below; do
    // not drop the userId arg at a call site without revisiting that branch.
    const user = userId
      ? await withTimeout(authService.getUserById(userId), 8000, 'getUserById')
      : await withTimeout(authService.getCurrentUser(), 8000, 'getCurrentUser');
    if (!mounted.current) return;
    // A row of another account than the one asked for never becomes the signed-in user.
    if (user && userId && user.id !== userId) return;
    if (user) {
      setUser(user);
      identifyUser(user.id, { email: realEmail(user.email) ?? undefined, role: 'driver' });
      await applyDriverProfile(user, setProfile, setProfileError, mounted);
    } else {
      // getCurrentUser() returned null → the server says there is no user for
      // this session (a genuine invalidation, NOT offline — offline throws and
      // is handled below). Release the loading gate and surface login.
      if (mounted.current) reset();
    }
  } catch {
    if (!mounted.current) return;
    // The user fetch threw. loadUserAndProfile is only ever invoked with a
    // valid session (from getSession or an auth event), so a throw here is
    // almost always a transient/network error — NOT a real sign-out. Never kick
    // the driver to login on a network blip; a genuine invalidation arrives as
    // a separate SIGNED_OUT event, which is handled elsewhere.
    await hydrateFromCacheOrReset(setUser, setProfile, setProfileError, reset, mounted, 'transient_error');
  }
}

export function useAuthInit() {
  const setUser = useAuthStore((s) => s.setUser);
  const reset = useAuthStore((s) => s.reset);
  const setProfile = useDriverStore((s) => s.setProfile);
  const setProfileError = useDriverStore((s) => s.setProfileError);
  const resetDriver = useDriverStore((s) => s.reset);

  useEffect(() => {
    const mounted = { current: true };

    // ── STEP 1: Register auth state listener FIRST ──
    // This MUST happen before getSession() so we catch the SIGNED_IN event
    // that Supabase fires when it detects OAuth tokens in the URL hash.
    const { data: { subscription } } = authService.onAuthStateChange(
      (event, session) => {
        if (!mounted.current) return;

        if (event === 'SIGNED_OUT') {
          // Loads of the account signing out still on their way are dropped.
          claimAuthIdentity(null);
          resetAnalytics();
          reset();
          resetDriver();
          useChatStore.getState().reset();
          useDriverRideStore.getState().reset();
          useOfferPauseStore.getState().setPausedUntil(null);
          // The bell's count, ids and covered time are this account's (TG-164).
          useNotificationStore.getState().reset();
          // The riders the trip screens loaded (the chat shows them offline, TG-96): the next
          // account on this phone must not see this one's passengers.
          rideService.forgetKnownRiders();
          // Safe to wipe the offline cache: this is an EXPLICIT sign-out, not a
          // session we merely failed to read.
          clearAuthCache();
        } else if (!session) {
          // A null session that did NOT arrive as SIGNED_OUT means "we could not
          // read one", not "there isn't one" — the iOS keychain reports a locked
          // read as null now rather than throwing it into the void
          // (createStorageAdapter). Resetting here would bounce the driver to
          // login for exactly the reason #802/#804 taught us not to, and a
          // re-login needs an OTP SMS. Rehydrate from the offline snapshot
          // instead; it falls back to reset() by itself when there is genuinely
          // nothing cached, so a never-logged-in user still lands on login.
          // Deferred: SDK calls inside this callback deadlock
          // _notifyAllSubscribers (see the note below).
          // Captured now: a sign-in that lands before (or while) it runs drops it.
          const guard = guardNow(mounted);
          setTimeout(() => {
            if (!guard.current) return;
            void hydrateFromCacheOrReset(setUser, setProfile, setProfileError, reset, guard, 'session_missing');
          }, 0);
        } else if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
          // IMPORTANT: Defer SDK calls to avoid deadlock.
          // _notifyAllSubscribers awaits this callback. If we call
          // supabase.from(...) here, it awaits initializePromise which
          // waits for _notifyAllSubscribers → circular deadlock.
          // The account changes here, before its profile loads (only a store write: no SDK call).
          const userId: string | undefined = (session as any)?.user?.id;
          const generation = userId ? claimAuthIdentity(userId) : authGeneration();
          const guard = loadGuard(mounted, generation);
          setTimeout(() => {
            if (!guard.current) return;
            loadUserAndProfile(setUser, setProfile, setProfileError, reset, guard, userId);
          }, 0);
        }
      },
    );

    // ── STEP 2: Check existing session ──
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

            const stored = expiresAt > now && parsed.access_token ? claimStoredWebSession(mounted, parsed) : null;
            if (stored) {
              const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
              const user = await withTimeout(
                fetchUserDirectWeb(stored.userId, parsed.access_token, anonKey),
                5000,
                'fetchUserDirectWeb',
              );
              if (stored.guard.current && user?.id === stored.userId) {
                logger.info('[Auth] Web fast-path: session restored from localStorage');
                setUser(user);
                identifyUser(user.id, { email: realEmail(user.email) ?? undefined, role: 'driver' });
                // Load driver profile in parallel (non-blocking for initial render)
                await applyDriverProfile(user, setProfile, setProfileError, stored.guard);
                return;
              }
            }
          }
        } catch (err) {
          logger.warn('[Auth] Web fast-path failed, falling back to SDK:', { error: String(err) });
        }
      }

      // ── STANDARD PATH (native + web fallback) ──
      // What the listener learns meanwhile wins: this lookup started before it.
      const initGuard = guardNow(mounted);
      try {
        const session = await withTimeout(authService.getSession(), 8000, 'getSession');
        if (!initGuard.current) return;
        if (session) {
          const userId = session.user?.id;
          const generation = userId ? claimAuthIdentity(userId) : authGeneration();
          await loadUserAndProfile(setUser, setProfile, setProfileError, reset, loadGuard(mounted, generation), userId);
        } else {
          // Same rule as the listener above, and for the same reason: a null
          // session here is "we could not read one", not "there isn't one".
          // getSession() used to REJECT when the keychain was locked (the throw
          // propagated out of GoTrue's __loadSession) and landed in the catch
          // below, which hydrates; now the adapter reports the locked read as
          // null, so this branch has to hydrate too or it would bounce the
          // driver to login with an intact session sitting in the keychain.
          // hydrateFromCacheOrReset resets by itself when nothing is cached.
          await hydrateFromCacheOrReset(setUser, setProfile, setProfileError, reset, initGuard, 'session_missing');
        }
      } catch (err) {
        if (!initGuard.current) return;
        // The fallback below claims the stored session's account: the recovery then holds its guard.
        let recoveryGuard = initGuard;
        const errMsg = err instanceof Error ? err.message : String(err);
        if (errMsg.includes('Lock broken') || errMsg.includes('timed out')) {
          logger.warn(`[Auth] SDK init failed (${errMsg}), trying direct fetch...`);
          // Last resort on web: direct REST fetch
          if (Platform.OS === 'web') {
            try {
              const raw = localStorage.getItem('sb-tricigo-auth');
              if (raw) {
                const parsed = JSON.parse(raw);
                const stored = parsed.access_token ? claimStoredWebSession(mounted, parsed) : null;
                if (stored) {
                  recoveryGuard = stored.guard;
                  const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
                  const user = await withTimeout(
                    fetchUserDirectWeb(stored.userId, parsed.access_token, anonKey),
                    5000,
                    'fetchUserDirectWeb-fallback',
                  );
                  if (stored.guard.current && user?.id === stored.userId) {
                    setUser(user);
                    identifyUser(user.id, { email: realEmail(user.email) ?? undefined, role: 'driver' });
                    await applyDriverProfile(user, setProfile, setProfileError, stored.guard);
                    return;
                  }
                }
              }
            } catch { /* exhausted all options */ }
          }
        }
        // getSession() threw (timeout / lock broken) — a transient failure, not
        // proof the session is gone. Keep the driver in the app via the cache
        // instead of ejecting to login.
        await hydrateFromCacheOrReset(setUser, setProfile, setProfileError, reset, recoveryGuard, 'transient_error');
      }
    }

    init();

    // ── STEP 3: Safety timeout ──
    // If isLoading is still true after 10 seconds, try direct REST fallback
    // before giving up. This prevents redirecting to login when session is valid.
    const safetyTimeout = setTimeout(async () => {
      if (!mounted.current) return;
      const state = useAuthStore.getState();
      if (!state.isLoading) return;
      // Captured before any await: a sign-in that lands meanwhile drops this fallback.
      let guard = guardNow(mounted);

      console.warn('[Auth] Safety timeout after 10s — attempting direct REST fallback');

      if (Platform.OS === 'web') {
        try {
          const raw = localStorage.getItem('sb-tricigo-auth');
          if (raw) {
            const parsed = JSON.parse(raw);
            const expiresAt = parsed.expires_at ?? 0;
            const now = Math.floor(Date.now() / 1000);
            const stored = expiresAt > now && parsed.access_token ? claimStoredWebSession(mounted, parsed) : null;
            if (stored) {
              guard = stored.guard;
              const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
              const user = await withTimeout(
                fetchUserDirectWeb(stored.userId, parsed.access_token, anonKey),
                5000,
                'fetchUserDirectWeb-safety',
              );
              if (stored.guard.current && user?.id === stored.userId) {
                console.warn('[Auth] Safety timeout: restored session via direct REST');
                setUser(user);
                identifyUser(user.id, { email: realEmail(user.email) ?? undefined, role: 'driver' });
                await applyDriverProfile(user, setProfile, setProfileError, stored.guard);
                return;
              }
            }
          }
        } catch {
          // direct REST fallback failed
        }
      }

      if (guard.current) {
        console.warn('[Auth] Safety timeout: exiting loading state (offline-safe)');
        // Don't hard-reset on native: a 10s stall is usually a bad network, not
        // a lost session. Rehydrate from cache so the driver stays inside the
        // app; only fall back to login when there is truly nothing to show.
        await hydrateFromCacheOrReset(setUser, setProfile, setProfileError, reset, guard, 'transient_error');
      }
    }, 10000);

    // ── STEP 4: Subscribe to driver profile changes in realtime ──
    let profileChannel: ReturnType<ReturnType<typeof getSupabaseClient>['channel']> | null = null;
    async function subscribeToProfile() {
      try {
        const session = await authService.getSession();
        if (!session?.user || !mounted.current) return;
        const supabase = getSupabaseClient();
        profileChannel = supabase
          .channel(`driver-profile-${session.user.id}`)
          .on(
            'postgres_changes',
            {
              event: 'UPDATE',
              schema: 'public',
              table: 'driver_profiles',
              filter: `user_id=eq.${session.user.id}`,
            },
            (payload) => {
              // A change of this subscription's account never reaches another account's screen.
              if (mounted.current && payload.new && fitsSession(session.user.id)) {
                setProfile(payload.new as any);
              }
            },
          )
          .subscribe(realtimeStatusLogger('driver_profile'));
      } catch {
        // Best effort — profile sync is non-critical
      }
    }
    subscribeToProfile();

    return () => {
      mounted.current = false;
      clearTimeout(safetyTimeout);
      subscription.unsubscribe();
      if (profileChannel) {
        getSupabaseClient().removeChannel(profileChannel);
      }
    };
  }, [setUser, reset, setProfile, setProfileError, resetDriver]);
}
