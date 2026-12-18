# Rider Offer Raise (TG-34) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the frozen offer countdown and record when an offer reaches the driver's app and screen (PR 1), then let a rider who got no driver in the first round raise the fare by 10, 20 or 30 %, up to 50 %, and re-offer the ride to every driver at the new price (PR 2).

**Architecture:** PR 1 touches only the driver app (ships by OTA): the offer card reads the server clock on every tick and on resume, and two new `validation_events` (`driver_ride_offer_received`, `driver_ride_offer_shown`) complete the offer funnel that `scripts/sql/offer-funnel.sql` reads. PR 2 adds migration 00708 (raise columns, `ride_fare_raises`, `raise_ride_fare` RPC, `admin_ride_fare_raises`, three md5-guarded patches), a pure helper in `@tricigo/utils`, an API service, the rider card in the app and the web, the driver's raised-fare label and dismissal by fare, and a support panel section. The feature ships off (`fare_raise_enabled = false`) and is turned on after the apps are out.

**Tech Stack:** Supabase Postgres 17 (plpgsql, RLS), Expo / React Native (driver and rider apps), Next.js App Router (web, admin), TypeScript strict, vitest, zustand, `@tricigo/i18n`.

**Design:** `docs/superpowers/specs/2026-11-28-rider-offer-raise-design.md`. Jira: TG-34.

---

## Before you start

- Work in your own worktree from `origin/master`, never in the main checkout. In this machine `node_modules` of a worktree is installed with `pnpm install --frozen-lockfile` (about 10 min).
- Read `CLAUDE.md` § "Método de trabajo y revisión de PRs" (PR template, `pnpm review:areas`, cross-review, the PR gate) and § "Pre-flight para elegir número de migración".
- Postgres for the rehearsal: on Windows, the portable binaries described in `CLAUDE.md` § "En Windows, sin sandbox" (`PGBIN`, `PGPORT`, user `pgtest`). Pick a free port and confirm the PID that listens is yours.
- Production writes (applying the migration, deploying, OTA, turning the flag on) each need Eduardo's explicit OK. Push and opening a PR need it too.

## File map

PR 1 (`fix/offer-countdown-tg34`):

| File | Responsibility |
|---|---|
| `apps/driver/src/utils/offerCountdown.ts` (new) | Pure clock math of an offer: deadline, whole seconds left, elapsed fraction |
| `apps/driver/src/utils/offerEvents.ts` (new) | Names and properties of the two new events, and the calls that send them |
| `apps/driver/src/components/IncomingRideCard.tsx` | Countdown from the server clock on every tick and on resume; reports "shown"; `expired_while_away` on the expiry event |
| `apps/driver/src/stores/ride.store.ts` | `addRequest(ride, source)` reports "received" when an offer is new |
| `apps/driver/src/hooks/useDriverRide.ts` | Passes the source (`realtime` or `poll`) |
| `scripts/sql/offer-funnel.sql` (new) | Saved query: each offer's outcome by day |

PR 2 (`feat/rider-offer-raise-tg34`):

| File | Responsibility |
|---|---|
| `supabase/migrations/00708_rider_offer_raise.sql` (new) | Data, config, RPCs, patches |
| `supabase/tests/00708/{run.sh,scaffold.sql,tests.sql}` (new) | Rehearsal |
| `packages/utils/src/fareRaise.ts` (new) | Raise amounts, visible steps and card state, shared by app and web |
| `packages/types/src/ride.ts` | `fare_raise_pct`, `fare_raise_cup`, `fare_raised_at` on `Ride` |
| `packages/api/src/services/fare-raise.service.ts` (new) | `raise`, `getConfig`, `getRaises` |
| `apps/client/src/components/FareRaiseCard.tsx` (new) | Rider card |
| `apps/client/app/(tabs)/index.tsx` | Mounts the card in `SearchingView` |
| `apps/web/src/app/track/[id]/FareRaiseCard.tsx` (new) | Web card |
| `apps/web/src/app/track/[id]/page.tsx` | Mounts it |
| `apps/driver/src/utils/incomingOffer.ts` | A dismissed offer comes back when its fare is higher |
| `apps/driver/src/stores/ride.store.ts` | Remembers the fare at dismissal |
| `apps/driver/src/components/IncomingRideCard.tsx` | "+X CUP del pasajero" label |
| `apps/admin/src/components/support/AssistFareRaise.tsx` (new) | Support section |
| `apps/admin/src/app/rides/[id]/assist/page.tsx` | Mounts it |
| `apps/admin/src/app/settings/platform-config/page.tsx` | `KNOWN_KEYS` for the five config keys |
| `packages/i18n/src/locales/{es,en,pt}/{rider,web,driver,admin}.json` | Copy |

---

# PR 1: countdown from the server clock, and the offer funnel events

Branch: `git switch -c fix/offer-countdown-tg34 origin/master` in a fresh worktree.

### Task 1: Clock math of an offer

**Files:**
- Create: `apps/driver/src/utils/offerCountdown.ts`
- Test: `apps/driver/src/utils/__tests__/offerCountdown.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest';
import { offerDeadlineMs, offerSecondsLeft, offerElapsedFraction, OFFER_FALLBACK_WINDOW_MS } from '../offerCountdown';

const NOW = Date.parse('2026-11-28T12:00:00.000Z');
const at = (s: number) => new Date(NOW + s * 1000).toISOString();

describe('offerDeadlineMs', () => {
  it('is the server expiry when there is one', () => {
    expect(offerDeadlineMs(at(60), NOW)).toBe(NOW + 60_000);
  });
  it('falls back to 30 s from now without an expiry or with an unreadable one', () => {
    expect(offerDeadlineMs(undefined, NOW)).toBe(NOW + OFFER_FALLBACK_WINDOW_MS);
    expect(offerDeadlineMs('not a date', NOW)).toBe(NOW + OFFER_FALLBACK_WINDOW_MS);
  });
});

describe('offerSecondsLeft', () => {
  it('rounds up and never goes below zero', () => {
    expect(offerSecondsLeft(NOW + 59_001, NOW)).toBe(60);
    expect(offerSecondsLeft(NOW + 1, NOW)).toBe(1);
    expect(offerSecondsLeft(NOW, NOW)).toBe(0);
    expect(offerSecondsLeft(NOW - 5_000, NOW)).toBe(0);
  });
  it('is zero after a long background, not the seconds the card had when it froze', () => {
    // The app went to the background with 50 s left and came back 5 minutes later.
    expect(offerSecondsLeft(NOW + 50_000, NOW + 300_000)).toBe(0);
  });
});

describe('offerElapsedFraction', () => {
  it('is 0 at the start, 1 at the deadline, clamped outside', () => {
    expect(offerElapsedFraction(NOW, NOW + 60_000, NOW)).toBe(0);
    expect(offerElapsedFraction(NOW, NOW + 60_000, NOW + 30_000)).toBeCloseTo(0.5);
    expect(offerElapsedFraction(NOW, NOW + 60_000, NOW + 90_000)).toBe(1);
    expect(offerElapsedFraction(NOW, NOW + 60_000, NOW - 1_000)).toBe(0);
  });
  it('is 1 when the window is empty', () => {
    expect(offerElapsedFraction(NOW, NOW, NOW)).toBe(1);
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `pnpm --filter @tricigo/driver exec vitest run src/utils/__tests__/offerCountdown.test.ts`
Expected: FAIL, `Failed to resolve import "../offerCountdown"`.

- [ ] **Step 3: Write the helper**

```ts
/**
 * Clock math of a ride offer (TG-34). Everything is measured against the server's clock
 * (serverNowMs), because offer expiries are server timestamps.
 *
 * Android stops React Native timers while the app is in the background or the screen is off
 * (JavaTimerManager.onHostPause), so a countdown that only subtracts 1 per tick freezes and, on
 * resume, shows seconds that no longer exist. The card recomputes from these functions instead.
 */

/** Window used when an offer has no server expiry (legacy rides). */
export const OFFER_FALLBACK_WINDOW_MS = 30_000;

/** When the offer runs out, in ms: its server expiry, else 30 s after `nowMs`. */
export function offerDeadlineMs(expiresAt: string | null | undefined, nowMs: number): number {
  const ms = expiresAt ? Date.parse(expiresAt) : NaN;
  return Number.isFinite(ms) ? ms : nowMs + OFFER_FALLBACK_WINDOW_MS;
}

/** Whole seconds left, rounded up, never negative. */
export function offerSecondsLeft(deadlineMs: number, nowMs: number): number {
  return Math.max(0, Math.ceil((deadlineMs - nowMs) / 1000));
}

/** Share of the window [startMs, deadlineMs] already gone at `nowMs`, between 0 and 1. */
export function offerElapsedFraction(startMs: number, deadlineMs: number, nowMs: number): number {
  const span = deadlineMs - startMs;
  if (span <= 0) return 1;
  return Math.min(1, Math.max(0, (nowMs - startMs) / span));
}
```

- [ ] **Step 4: Run it to see it pass**

Run: `pnpm --filter @tricigo/driver exec vitest run src/utils/__tests__/offerCountdown.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/driver/src/utils/offerCountdown.ts apps/driver/src/utils/__tests__/offerCountdown.test.ts
git commit -m "feat(driver): offer countdown math from the server clock (TG-34)"
```

### Task 2: The two funnel events

**Files:**
- Create: `apps/driver/src/utils/offerEvents.ts`
- Test: `apps/driver/src/utils/__tests__/offerEvents.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest';

const track = vi.fn();
vi.mock('@tricigo/api', () => ({ trackValidationEvent: (...a: unknown[]) => track(...a) }));

import {
  OFFER_RECEIVED_EVENT,
  OFFER_SHOWN_EVENT,
  offerReceivedProps,
  reportOfferReceived,
  reportOfferShown,
} from '../offerEvents';

const NOW = Date.parse('2026-11-28T12:00:00.000Z');

beforeEach(() => track.mockReset());

describe('offerReceivedProps', () => {
  it('carries where the offer came from, the app state and the seconds left', () => {
    expect(offerReceivedProps(new Date(NOW + 42_500).toISOString(), 'realtime', 'background', NOW)).toEqual({
      source: 'realtime',
      app_state: 'background',
      seconds_left: 43,
    });
  });
  it('counts 30 s for an offer without an expiry', () => {
    expect(offerReceivedProps(undefined, 'poll', 'active', NOW).seconds_left).toBe(30);
  });
});

describe('report functions', () => {
  it('send the events with the ride id', () => {
    reportOfferReceived('r1', { source: 'poll', app_state: 'active', seconds_left: 50 });
    reportOfferShown('r1', { seconds_left: 49, distance_km: 2.3, net_earnings: 1700 });
    expect(track).toHaveBeenNthCalledWith(1, OFFER_RECEIVED_EVENT, { source: 'poll', app_state: 'active', seconds_left: 50 }, 'r1');
    expect(track).toHaveBeenNthCalledWith(2, OFFER_SHOWN_EVENT, { seconds_left: 49, distance_km: 2.3, net_earnings: 1700 }, 'r1');
  });
  it('never throw when sending fails', () => {
    track.mockImplementation(() => { throw new Error('offline'); });
    expect(() => reportOfferReceived('r1', { source: 'poll', app_state: 'active', seconds_left: 1 })).not.toThrow();
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `pnpm --filter @tricigo/driver exec vitest run src/utils/__tests__/offerEvents.test.ts`
Expected: FAIL, `Failed to resolve import "../offerEvents"`.

- [ ] **Step 3: Write the module**

```ts
import { trackValidationEvent } from '@tricigo/api';
import { offerDeadlineMs, offerSecondsLeft } from './offerCountdown';

/**
 * Offer funnel events (TG-34). With driver_ride_rejected and driver_ride_offer_expired they tell,
 * for each offer, whether it reached the app and whether the driver could see it. Read by
 * scripts/sql/offer-funnel.sql. Fire-and-forget: a lost event never blocks the offer.
 */
export const OFFER_RECEIVED_EVENT = 'driver_ride_offer_received';
export const OFFER_SHOWN_EVENT = 'driver_ride_offer_shown';

export type OfferSource = 'realtime' | 'poll';

export interface OfferReceivedProps {
  source: OfferSource;
  /** AppState.currentState when the offer entered the list: 'active', 'background', 'inactive'. */
  app_state: string;
  seconds_left: number;
}

export interface OfferShownProps {
  seconds_left: number;
  distance_km: number | null;
  net_earnings: number;
}

export function offerReceivedProps(
  expiresAt: string | null | undefined,
  source: OfferSource,
  appState: string,
  serverNowMs: number,
): OfferReceivedProps {
  return {
    source,
    app_state: appState,
    seconds_left: offerSecondsLeft(offerDeadlineMs(expiresAt, serverNowMs), serverNowMs),
  };
}

function send(event: string, props: object, rideId: string): void {
  try {
    void Promise.resolve(trackValidationEvent(event, props as Record<string, unknown>, rideId)).catch(() => {});
  } catch {
    // Analytics never breaks the offer flow.
  }
}

export function reportOfferReceived(rideId: string, props: OfferReceivedProps): void {
  send(OFFER_RECEIVED_EVENT, props, rideId);
}

export function reportOfferShown(rideId: string, props: OfferShownProps): void {
  send(OFFER_SHOWN_EVENT, props, rideId);
}
```

- [ ] **Step 4: Run it to see it pass**

Run: `pnpm --filter @tricigo/driver exec vitest run src/utils/__tests__/offerEvents.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/driver/src/utils/offerEvents.ts apps/driver/src/utils/__tests__/offerEvents.test.ts
git commit -m "feat(driver): offer received and shown events (TG-34)"
```

### Task 3: "Received" from the store, with its source

**Files:**
- Modify: `apps/driver/src/stores/ride.store.ts` (interface line 23, `addRequest` lines 46-86)
- Modify: `apps/driver/src/hooks/useDriverRide.ts:611`, `:619`, `:646`
- Test: `apps/driver/src/stores/__tests__/rideStoreOfferEvents.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest';

const NOW = Date.parse('2026-11-28T12:00:00.000Z');
const track = vi.fn();
vi.mock('@tricigo/api', () => ({ trackValidationEvent: (...a: unknown[]) => track(...a) }));
vi.mock('@tricigo/api/serverClock', () => ({ serverNowMs: () => NOW }));
vi.mock('expo-notifications', () => ({ scheduleNotificationAsync: vi.fn(() => Promise.resolve()) }));
vi.mock('react-native', () => ({ AppState: { currentState: 'background' } }));
vi.mock('@tricigo/utils', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

import { useDriverRideStore } from '../ride.store';
import type { Ride } from '@tricigo/types';

const ride = (expiresInS: number, id = 'r1') =>
  ({ id, offer_expires_at: new Date(NOW + expiresInS * 1000).toISOString() }) as unknown as Ride;

const received = () => track.mock.calls.filter((c) => c[0] === 'driver_ride_offer_received');

beforeEach(() => {
  track.mockReset();
  useDriverRideStore.setState({ incomingRequests: [], dismissedRequestIds: [] });
});

describe('addRequest reports a received offer once', () => {
  it('reports a new offer with its source and the app state', () => {
    useDriverRideStore.getState().addRequest(ride(60), 'realtime');
    expect(received()).toEqual([
      ['driver_ride_offer_received', { source: 'realtime', app_state: 'background', seconds_left: 60 }, 'r1'],
    ]);
  });
  it('does not report the same offer heard again by the poll', () => {
    useDriverRideStore.getState().addRequest(ride(60), 'realtime');
    useDriverRideStore.getState().addRequest(ride(60), 'poll');
    expect(received()).toHaveLength(1);
  });
  it('does not report a live copy refreshed in place', () => {
    useDriverRideStore.getState().addRequest(ride(20));
    useDriverRideStore.getState().addRequest(ride(120));
    expect(received()).toHaveLength(1);
  });
  it('does not report a ride the driver dismissed', () => {
    useDriverRideStore.getState().dismissRequest('r1');
    useDriverRideStore.getState().addRequest(ride(60));
    expect(received()).toHaveLength(0);
  });
  it('defaults the source to poll', () => {
    useDriverRideStore.getState().addRequest(ride(60, 'r2'));
    expect(received()[0]![1]).toMatchObject({ source: 'poll' });
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `pnpm --filter @tricigo/driver exec vitest run src/stores/__tests__/rideStoreOfferEvents.test.ts`
Expected: FAIL, 5 tests, `expected [] to deeply equal [...]` (nothing reports yet).

- [ ] **Step 3: Change the store**

In `apps/driver/src/stores/ride.store.ts`, add the imports after line 6:

```ts
import { AppState } from 'react-native';
import { offerReceivedProps, reportOfferReceived, type OfferSource } from '@/utils/offerEvents';
```

Change the interface line `addRequest: (ride: Ride) => void;` to:

```ts
  /** `source`: how the offer reached the app, for the TG-34 funnel event. */
  addRequest: (ride: Ride, source?: OfferSource) => void;
```

Replace the whole `addRequest: (ride) => set((s) => { ... }),` block (lines 46-86) with:

```ts
  addRequest: (ride, source = 'poll') => {
    let added = false;
    set((s) => {
      const cached = s.incomingRequests.find((r) => r.id === ride.id) ?? null;
      // Don't resurrect one the driver just turned down. `addRequest` only
      // ever checked the CURRENT list, which "No me sirve" had just removed
      // from — so the 30s `getSearchingRides` poll re-added the very offer
      // they declined, reopened the full-screen card, and fired another
      // "Nueva solicitud de viaje" notification for it. There is no
      // server-side decline to lean on (ride_offers is REVOKEd from
      // `authenticated` and no decline RPC exists), so the refusal has to be
      // remembered here, for the session: the normal re-offer re-arms it
      // every few minutes with a later expiry.
      //
      // The same offer is heard many times (realtime, then every poll), but a
      // copy that expires LATER than the one on screen is a newer offer:
      // support extended or re-armed it (00628), or re-offered it at a new
      // type and price. It replaces the old copy; see decideIncomingOffer.
      const action = decideIncomingOffer(
        ride.offer_expires_at,
        cached ? { expiresAt: cached.offer_expires_at } : null,
        s.dismissedRequestIds.includes(ride.id),
        // Offer expiries are server timestamps: compare with the server's clock.
        serverNowMs(),
      );
      if (action === 'ignore') return s;
      const fresh: TimestampedRide = { ...ride, _receivedAt: Date.now() };
      // Still on screen: refresh it in place (the card restarts its countdown
      // from the new expiry). No notification, the driver is looking at it.
      if (action === 'replace') {
        return { incomingRequests: s.incomingRequests.map((r) => (r.id === ride.id ? fresh : r)) };
      }
      added = true;
      // Local notification for new ride request
      Notifications.scheduleNotificationAsync({
        content: {
          title: 'TriciGo',
          body: 'Nueva solicitud de viaje',
        },
        trigger: null,
      }).catch(() => { /* best-effort: local notification */ });
      return { incomingRequests: [fresh, ...s.incomingRequests.filter((r) => r.id !== ride.id)] };
    });
    // TG-34 funnel: the offer reached the app. Reported outside set() so the
    // store update stays free of side effects.
    if (added) {
      reportOfferReceived(
        ride.id,
        offerReceivedProps(ride.offer_expires_at, source, AppState.currentState ?? 'unknown', serverNowMs()),
      );
    }
  },
```

- [ ] **Step 4: Pass the source from the hook**

In `apps/driver/src/hooks/useDriverRide.ts`:
- line 611 (`addRequest(ride);` inside the first `getSearchingRides().then`): `addRequest(ride, 'poll');`
- line 619 (inside the `subscribeToNewRides` INSERT callback): `addRequest(ride, 'realtime');`
- line 646 (`for (const ride of rides) addRequest(ride);` in the poll): `for (const ride of rides) addRequest(ride, 'poll');`

- [ ] **Step 5: Run the tests**

Run: `pnpm --filter @tricigo/driver exec vitest run src/stores/__tests__/rideStoreOfferEvents.test.ts src/utils/__tests__/incomingOffer.test.ts`
Expected: PASS (5 + 8 tests).

- [ ] **Step 6: Commit**

```bash
git add apps/driver/src/stores/ride.store.ts apps/driver/src/hooks/useDriverRide.ts apps/driver/src/stores/__tests__/rideStoreOfferEvents.test.ts
git commit -m "feat(driver): report when an offer reaches the app, with its source (TG-34)"
```

### Task 4: The card counts from the server clock and reports "shown"

**Files:**
- Modify: `apps/driver/src/components/IncomingRideCard.tsx` (imports lines 47-53; countdown block lines 204-298)

There is no React Native renderer in the repo (see `apps/driver/vitest.config.ts`), so the card is covered by the pure helpers of Tasks 1-2 and by the emulator check in Task 6.

- [ ] **Step 1: Imports**

Line 48: add `AppState` to the `react-native` import:

```ts
import { View, Animated, Pressable, Text as RNText, Easing, ActivityIndicator, AppState } from 'react-native';
```

After line 58 (`import type { Ride, SearchingDriverPresence } ...`), add:

```ts
import { offerDeadlineMs, offerElapsedFraction, offerSecondsLeft } from '@/utils/offerCountdown';
import { reportOfferShown } from '@/utils/offerEvents';
```

- [ ] **Step 2: Replace the countdown block**

Replace everything from the comment `// ── Offer expiry countdown ────────────────────────────` (line 204) through the end of the effect that starts with `// Side-effect of the offer expiring (outside setState).` (line 298, its closing `}, [secondsLeft]);`) with:

```tsx
  // ── Offer expiry countdown ────────────────────────────
  // Inaction DECLINES the offer: when the window runs out the card calls
  // onExpire and the ride stays `searching` for other drivers.
  //
  // TG-34: the seconds are recomputed from the server clock on every tick and
  // whenever the app comes back to the front. Android stops React Native
  // timers while the app is in the background or the screen is off
  // (JavaTimerManager.onHostPause), so a countdown that only subtracted 1 per
  // tick froze and, on resume, showed seconds that no longer existed: the
  // driver tapped "Aceptar" on an offer that was long gone.
  const deadlineMs = useMemo(
    () => offerDeadlineMs(ride.offer_expires_at, serverNowMs()),
    // A new deadline only when the offer itself changes: support extended or
    // re-armed it (00628), or the rider raised the fare, and the store
    // refreshed this card in place with a later expiry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ride.id, ride.offer_expires_at],
  );

  // An accept is in flight. Two jobs: drive the button's spinner/disabled
  // state, and STOP the countdown from throwing the card away underneath a
  // request that is still travelling. Before this, tapping "Aceptar" gave a
  // haptic buzz and nothing else — no spinner, no disabled state — while the
  // timer kept running; on a stalled connection the offer expired in the
  // driver's hand and he was left certain he had accepted a ride the server
  // never heard about. A ref mirrors it because the interval callback closes
  // over its first render.
  const [accepting, setAccepting] = useState(false);
  const acceptingRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);

  const progressAnim = useRef(new Animated.Value(0)).current;
  const windowStartRef = useRef(serverNowMs());
  const [secondsLeft, setSecondsLeft] = useState(() => offerSecondsLeft(deadlineMs, serverNowMs()));
  // expirePending: the window just ran out and the expiry effect has not run
  // yet. expireDone: it already ran for this deadline, so a later resume does
  // not fire it twice. expiredWhileAway: it ran out while the app was not in
  // front (seen on resume), for the funnel.
  const expirePendingRef = useRef(false);
  const expireDoneRef = useRef(false);
  const expiredWhileAwayRef = useRef(false);

  const syncProgress = useCallback((nowMs: number) => {
    progressAnim.stopAnimation();
    progressAnim.setValue(offerElapsedFraction(windowStartRef.current, deadlineMs, nowMs));
    Animated.timing(progressAnim, {
      toValue: 1,
      duration: Math.max(0, deadlineMs - nowMs),
      easing: Easing.linear,
      useNativeDriver: false,
    }).start();
  }, [deadlineMs, progressAnim]);

  const tick = useCallback((fromResume: boolean) => {
    // Hold the clock while an accept is travelling. Whatever the server
    // replies, useDriverRide removes the request on both paths.
    if (acceptingRef.current) return;
    const left = offerSecondsLeft(deadlineMs, serverNowMs());
    setSecondsLeft(left);
    if (left === 0 && !expireDoneRef.current) {
      expireDoneRef.current = true;
      expirePendingRef.current = true;
      expiredWhileAwayRef.current = fromResume;
    }
  }, [deadlineMs]);

  useEffect(() => {
    expirePendingRef.current = false;
    expireDoneRef.current = false;
    expiredWhileAwayRef.current = false;
    windowStartRef.current = serverNowMs();
    syncProgress(windowStartRef.current);
    tick(false);
    const interval = setInterval(() => tick(false), 1000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      syncProgress(serverNowMs());
      tick(true);
    });
    return () => {
      clearInterval(interval);
      sub.remove();
    };
  }, [deadlineMs, syncProgress, tick]);

  // Side-effect of the offer expiring (outside setState). Declines the
  // offer — the mirror image of the old auto-accept: no action = no ride.
  useEffect(() => {
    if (!expirePendingRef.current || secondsLeft !== 0) return;
    expirePendingRef.current = false;
    triggerHaptic('warning');
    trackValidationEvent('driver_ride_offer_expired', {
      profit_level: profitTier,
      distance_km: pickupDistanceKm,
      net_earnings: netEarnings,
      expired_while_away: expiredWhileAwayRef.current,
    }, ride.id);
    Toast.show({
      type: 'info',
      text1: t('home.offer_expired', { defaultValue: 'Oferta expirada' }),
      visibilityTime: 1500,
    });
    onExpire?.(ride.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [secondsLeft]);

  // TG-34 funnel: the driver could see the offer, because the card is up while
  // the app is in front. Once per offer (ride id and expiry), when the card
  // mounts in front or the app comes back to the front with time left.
  const shownKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const key = `${ride.id}|${ride.offer_expires_at ?? ''}`;
    const report = () => {
      if (shownKeyRef.current === key) return;
      const left = offerSecondsLeft(deadlineMs, serverNowMs());
      if (left === 0) return;
      shownKeyRef.current = key;
      reportOfferShown(ride.id, { seconds_left: left, distance_km: pickupDistanceKm, net_earnings: netEarnings });
    };
    if (AppState.currentState === 'active') report();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') report();
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ride.id, ride.offer_expires_at, deadlineMs]);
```

The block removes `OFFER_WINDOW_MS` and `computeWindowMs`; nothing else in the file used them (check with the grep below). `handleReject`, `handleAccept` and the render keep using `secondsLeft`, `accepting`, `acceptingRef` and `mountedRef`, which the new block still declares.

- [ ] **Step 3: Check nothing else used the removed names**

Run: `git grep -n "computeWindowMs\|OFFER_WINDOW_MS\|expiredFiredRef" apps/driver`
Expected: no output.

- [ ] **Step 4: Type check and lint**

Run: `pnpm --filter @tricigo/driver exec tsc --noEmit -p tsconfig.json`
Expected: exit 0.
Run: `pnpm lint --filter @tricigo/driver`
Expected: no new warnings in `IncomingRideCard.tsx`.

- [ ] **Step 5: Commit**

```bash
git add apps/driver/src/components/IncomingRideCard.tsx
git commit -m "fix(driver): offer countdown recomputed from the server clock on resume (TG-34)"
```

### Task 5: The saved funnel query

**Files:**
- Create: `scripts/sql/offer-funnel.sql`

- [ ] **Step 1: Write the query**

```sql
-- Offer funnel (TG-34): what happened to each ride offer, by day (Havana), last 28 days, without
-- test accounts. Read-only; run it through the Supabase MCP (execute_sql).
--
-- An offer can leave a trace in validation_events, written by the driver app:
--   driver_ride_offer_received  it reached the app (realtime or poll), with the app state (PR 1)
--   driver_ride_offer_shown     the card was up with the app in front (PR 1)
--   driver_ride_rejected        "Rechazar" (it never reaches ride_offers: no decline RPC exists)
--   driver_ride_offer_expired   the card ran out (expired_while_away = it ran out off screen)
-- ride_offers.status alone cannot tell a refusal from an offer nobody saw.
-- The 60 s window is offer_ttl_seconds on 2026-11-28.
WITH o AS (
  SELECT o.id, o.status, o.offered_at, o.ride_id, o.distance_m, dp.user_id AS driver_user_id,
         r.accepted_at, r.canceled_at
  FROM public.ride_offers o
  JOIN public.rides r ON r.id = o.ride_id
  JOIN public.users cu ON cu.id = r.customer_id
  JOIN public.driver_profiles dp ON dp.id = o.driver_profile_id
  JOIN public.users du ON du.id = dp.user_id
  WHERE o.offered_at > now() - interval '28 days'
    AND NOT coalesce(cu.is_test, false) AND NOT coalesce(du.is_test, false)
), ev AS (
  SELECT o.id,
    coalesce(bool_or(v.event_type = 'driver_ride_rejected'), false) AS rejected,
    coalesce(bool_or(v.event_type = 'driver_ride_offer_shown'
      OR (v.event_type = 'driver_ride_offer_expired' AND coalesce((v.properties->>'expired_while_away')::boolean, false) = false)), false) AS seen,
    coalesce(bool_or(v.event_type = 'driver_ride_offer_received'), false) AS received
  FROM o
  LEFT JOIN public.validation_events v ON v.ride_id = o.ride_id AND v.driver_id = o.driver_user_id
  GROUP BY o.id
)
SELECT (o.offered_at AT TIME ZONE 'America/Havana')::date AS day,
  CASE
    WHEN o.status = 'accepted' THEN '1 aceptada'
    WHEN ev.rejected THEN '2 rechazada en la app'
    WHEN ev.seen THEN '3 vista, sin respuesta'
    WHEN o.accepted_at < o.offered_at + interval '60 seconds'
      OR o.canceled_at < o.offered_at + interval '60 seconds' THEN '5 interrumpida (otro la tomó o el pasajero canceló)'
    WHEN ev.received THEN '4a llegó a la app, no se vio a tiempo'
    ELSE '4b sin rastro en la app'
  END AS outcome,
  count(*) AS offers,
  count(DISTINCT o.driver_user_id) AS drivers,
  round(percentile_cont(0.5) WITHIN GROUP (ORDER BY o.distance_m)) AS median_pickup_m
FROM o JOIN ev USING (id)
GROUP BY 1, 2
ORDER BY 1 DESC, 2;
```

- [ ] **Step 2: Run it once against production (read-only) and keep the output for the PR**

Run it with `execute_sql`. Expected: rows by day; until PR 1 is out, `4a` is empty and `4b` holds the offers with no trace.

- [ ] **Step 3: Commit**

```bash
git add scripts/sql/offer-funnel.sql
git commit -m "docs(sql): saved offer funnel query (TG-34)"
```

### Task 6: Verify PR 1 and open it

- [ ] **Step 1: Driver tests and types**

Run: `pnpm --filter @tricigo/driver test` (redirect to a file and read it: `> /tmp/driver-test.txt 2>&1; echo $?`)
Expected: exit 0.
Run: `pnpm check-types`
Expected: exit 0.

- [ ] **Step 2: Emulator check (QA accounts, `CLAUDE.md` § "Rondas de prueba en el emulador")**

1. Start Metro for the driver (`driver-android`) from this worktree and open the driver dev client logged in as QA Moto (via SQL, see the memory note on QA accounts) or ask Eduardo to log in as the demo driver.
2. Put QA Moto online at the pickup and send a ride from QA Pasajero by SQL (`CLAUDE.md` § "Sembrar un viaje de prueba para UN conductor específico").
3. With the card on screen, press HOME, wait 70 s, come back. Expected: the card does not show seconds left; it disappears with "Oferta expirada".
4. Check `validation_events` for that ride: one `driver_ride_offer_received` (`app_state` `active`), one `driver_ride_offer_shown`, one `driver_ride_offer_expired` with `expired_while_away: true`.
5. Repeat with the app in the background when the ride is sent. Expected: `driver_ride_offer_received` with `app_state` `background`, and no `shown` unless the app is opened before expiry.
6. Cancel the test ride with `admin_cancel_ride` and take QA Moto offline.

- [ ] **Step 3: Review and PR**

1. `pnpm review:areas` and follow `docs/review/general.md`.
2. Ask Eduardo's OK to push and open the PR (Portuguese PR text; the template sections in English, see the memory note on the PR gate).
3. After merge, the OTA of the driver app needs his OK (`eas-update.yml`, runtime 1.8.1).

---

# PR 2: the rider raises the fare

Branch: `git switch -c feat/rider-offer-raise-tg34 origin/master` in a fresh worktree, after PR 1 is merged.

### Task 7: Migration number

- [ ] **Step 1: Check master and every open PR**

```bash
git fetch origin master
git ls-tree origin/master supabase/migrations/ | awk -F'\t' '{print $2}' | sed 's#.*/##' | sort -r | head -5
for pr in $(gh pr list --state open --json number --jq '.[].number'); do gh pr view $pr --json number,files --jq '.number as $n | .files[].path | select(startswith("supabase/migrations/")) | "\($n) \(.)"'; done
```

Expected on 2026-11-28: master ends at 00707; 00705 and 00706 are reserved by open PRs. Use 00708 if it is still free; otherwise the next free number, and rename `00708` everywhere in this plan.

### Task 8: Rehearsal scaffold

**Files:**
- Create: `supabase/tests/00708/run.sh` (copy of `supabase/tests/_template/run.sh`, unchanged)
- Create: `supabase/tests/00708/scaffold.sql`

- [ ] **Step 1: Copy the runner**

```bash
mkdir -p supabase/tests/00708 && cp supabase/tests/_template/run.sh supabase/tests/00708/run.sh
git ls-files --eol supabase/tests/00708/   # after git add: must say w/lf
```

- [ ] **Step 2: Get the three live bodies**

Run `scripts/sql/live-definitions.sql` through `execute_sql` with the names `public.recalc_ride_estimate_with_waypoints`, `public.notify_driver_new_offer` and `public._apply_ride_service_change`. Expected md5/length of the bodies (2026-11-28): `7309e89e31bd6b52549b375e43a6e8df/2523`, `6226f91fe0acacd99b298718a3c35937/2181`, `7bbc900894549274d58b0e77b52b83cf/3842`. If any differs, stop: the migration's guards and patch literals must be rewritten from the new body.

To paste them byte for byte, save the `pg_get_functiondef` output with the padding trick (`CLAUDE.md`, 00640 note: a `json_build_object` with a `repeat('#', 150000)` pad so the tool writes the response to a file) and extract it with Python; never retype a body.

- [ ] **Step 3: Write the scaffold**

`supabase/tests/00708/scaffold.sql`:

```sql
-- Scaffold of the rehearsal of 00708 (rider offer raise, TG-34): the columns the migration and its
-- patched functions read, the three live bodies it patches (byte for byte from production, checked
-- by md5 at the end), and stubs that record what the real functions would do.
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$roles$;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE SCHEMA IF NOT EXISTS net AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA net TO postgres;

SET ROLE postgres;

-- What the stubs record.
CREATE SCHEMA stub;
CREATE TABLE stub.push (id bigint GENERATED ALWAYS AS IDENTITY, body jsonb);
CREATE TABLE stub.rpc_log (rpc text, caller uuid, target uuid, outcome text, metadata jsonb);
CREATE TABLE stub.candidates (ride_id uuid, driver_profile_id uuid);  -- who find_best_drivers returns
CREATE TABLE stub.waypoint_price (ride_id uuid PRIMARY KEY, path_road_m int, extra_road_m int, surcharge_cup int);
CREATE TABLE stub.dispatch_calls (ride_id uuid, at timestamptz DEFAULT clock_timestamp());

CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb, updated_at timestamptz DEFAULT now());
INSERT INTO public.platform_config (key, value) VALUES
  ('commission_rate', '0.15'), ('reoffer_cooldown_s', '120'), ('offer_ttl_seconds', '60');

CREATE TABLE public.users (id uuid PRIMARY KEY, role text NOT NULL DEFAULT 'customer', is_test boolean NOT NULL DEFAULT false);
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.users(id));
CREATE TABLE public.corporate_accounts (id uuid PRIMARY KEY, commission_percent numeric);
CREATE TABLE public.wallet_accounts (user_id uuid NOT NULL, account_type text NOT NULL,
  balance numeric NOT NULL DEFAULT 0, held_balance numeric NOT NULL DEFAULT 0);
CREATE TABLE public.rides (
  id uuid PRIMARY KEY, customer_id uuid NOT NULL REFERENCES public.users(id), driver_id uuid,
  status text NOT NULL DEFAULT 'searching', created_at timestamptz NOT NULL DEFAULT now(),
  scheduled_at timestamptz, is_scheduled boolean DEFAULT false, corporate_account_id uuid,
  payment_method text NOT NULL DEFAULT 'cash', service_type text NOT NULL DEFAULT 'moto_standard',
  ride_mode text DEFAULT 'passenger', estimated_fare_cup integer, estimated_fare_trc integer,
  estimated_distance_m integer, estimated_duration_s integer, pickup_address text,
  discount_amount_cup integer DEFAULT 0, shared_ride boolean DEFAULT false,
  passenger_count integer DEFAULT 1, dispatch_round integer DEFAULT 1, last_dispatched_at timestamptz);
CREATE TABLE public.ride_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL REFERENCES public.rides(id),
  driver_profile_id uuid NOT NULL REFERENCES public.driver_profiles(id), status text NOT NULL DEFAULT 'pending',
  composite_score numeric, distance_m double precision, offered_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL, responded_at timestamptz, UNIQUE (ride_id, driver_profile_id));
CREATE TABLE public.ride_pricing_snapshots (ride_id uuid NOT NULL, snapshot_type text NOT NULL,
  subtotal integer, total integer, commission_amount integer, pre_waypoints_total integer,
  distance_m integer, duration_s integer);
CREATE TABLE public.ride_splits (ride_id uuid NOT NULL);
CREATE TABLE public.ride_waypoints (ride_id uuid NOT NULL);
CREATE TABLE public.ride_service_proposals (ride_id uuid, status text, responded_at timestamptz);

-- Stubs with the production signatures (checked 2026-11-28).
CREATE FUNCTION public.get_platform_config_numeric(p_key text, p_fallback numeric) RETURNS numeric
LANGUAGE sql STABLE AS
$$ SELECT COALESCE((SELECT (value #>> '{}')::numeric FROM public.platform_config WHERE key = p_key), p_fallback) $$;
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql AS $$ SELECT 'rehearsal-key' $$;
CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}',
  headers jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 5000) RETURNS bigint
LANGUAGE sql AS $$ INSERT INTO stub.push (body) VALUES (body) RETURNING id $$;
CREATE FUNCTION public.log_rpc_attempt(p_rpc_name text, p_caller_uid uuid, p_target_id uuid, p_outcome text, p_metadata jsonb)
RETURNS void LANGUAGE sql AS $$ INSERT INTO stub.rpc_log VALUES (p_rpc_name, p_caller_uid, p_target_id, p_outcome, p_metadata) $$;
CREATE FUNCTION public.is_ops_staff() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT coalesce(current_setting('rehearsal.ops', true), '') = '1' $$;
CREATE FUNCTION public._waypoint_pricing(p_ride_id uuid, p_extra_lat double precision DEFAULT NULL, p_extra_lng double precision DEFAULT NULL)
RETURNS TABLE(path_road_m integer, extra_road_m integer, surcharge_cup integer) LANGUAGE sql AS
$$ SELECT w.path_road_m, w.extra_road_m, w.surcharge_cup FROM stub.waypoint_price w WHERE w.ride_id = p_ride_id $$;
CREATE FUNCTION public._ride_service_change_error(p_ride public.rides, p_service_type text, p_fare_cup integer)
RETURNS text LANGUAGE sql AS $$ SELECT NULL::text $$;
CREATE FUNCTION public._driver_can_serve_ride(p_driver_id uuid, p_service_type text, p_is_delivery boolean)
RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION public._write_ride_estimate_snapshot(p_ride public.rides, p_replace boolean) RETURNS void
LANGUAGE sql AS $$
  UPDATE public.ride_pricing_snapshots SET subtotal = p_ride.estimated_fare_cup, total = p_ride.estimated_fare_cup,
         pre_waypoints_total = NULL
   WHERE ride_id = p_ride.id AND snapshot_type = 'estimate'
$$;
-- dispatch_ride: what the live one does to offers. It re-arms an 'expired' offer whose expiry is
-- older than reoffer_cooldown_s, and inserts one for a candidate never offered; pushes come from
-- the ride_offers triggers below, as in production.
CREATE FUNCTION public.dispatch_ride(p_ride_id uuid, p_radius_m integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE v_ttl int := public.get_platform_config_numeric('offer_ttl_seconds', 60)::int;
        v_cd  int := public.get_platform_config_numeric('reoffer_cooldown_s', 120)::int;
BEGIN
  INSERT INTO stub.dispatch_calls (ride_id) VALUES (p_ride_id);
  INSERT INTO public.ride_offers (ride_id, driver_profile_id, expires_at)
  SELECT c.ride_id, c.driver_profile_id, now() + make_interval(secs => v_ttl)
    FROM stub.candidates c WHERE c.ride_id = p_ride_id
  ON CONFLICT (ride_id, driver_profile_id) DO UPDATE
    SET status = 'pending', expires_at = EXCLUDED.expires_at, responded_at = NULL
    WHERE ride_offers.status = 'expired' AND ride_offers.expires_at < now() - make_interval(secs => v_cd);
  UPDATE public.rides SET dispatch_round = dispatch_round + 1, last_dispatched_at = now() WHERE id = p_ride_id;
  RETURN jsonb_build_object('success', true);
END $$;

-- ===== Live bodies, pasted from production (Task 8 Step 2), byte for byte. =====
-- Paste here, in this order, the three CREATE OR REPLACE FUNCTION statements printed by
-- scripts/sql/live-definitions.sql: public.recalc_ride_estimate_with_waypoints(uuid),
-- public.notify_driver_new_offer(), public._apply_ride_service_change(uuid, text, integer).
-- Each pg_get_functiondef ends without a semicolon: add one after its closing $function$.

-- The ride_offers triggers, as in production.
CREATE TRIGGER trg_notify_driver_new_offer AFTER INSERT ON public.ride_offers
  FOR EACH ROW EXECUTE FUNCTION public.notify_driver_new_offer();
CREATE TRIGGER trg_notify_driver_reoffer AFTER UPDATE OF status ON public.ride_offers
  FOR EACH ROW WHEN (old.status = 'expired' AND new.status = 'pending')
  EXECUTE FUNCTION public.notify_driver_new_offer();

DO $md5$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.recalc_ride_estimate_with_waypoints(uuid)', '7309e89e31bd6b52549b375e43a6e8df'),
    ('public.notify_driver_new_offer()', '6226f91fe0acacd99b298718a3c35937'),
    ('public._apply_ride_service_change(uuid,text,integer)', '7bbc900894549274d58b0e77b52b83cf')) v(fn, want)
  LOOP
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = r.fn::regprocedure) IS DISTINCT FROM r.want THEN
      RAISE EXCEPTION 'scaffold: % is not the production body', r.fn;
    END IF;
  END LOOP;
END $md5$;

RESET ROLE;
```

- [ ] **Step 4: Run the scaffold alone**

Run: `bash supabase/tests/00708/run.sh none` (with `PGBIN`/`PGPORT` set)
Expected: it gets past "scaffold failed" (the md5 check passes) and fails on `tests.sql` missing. Write Task 9 next.

### Task 9: Rehearsal checks

**Files:**
- Create: `supabase/tests/00708/tests.sql`

- [ ] **Step 1: Write the checks**

```sql
-- Checks of the 00708 rehearsal. Each check that does not hold inserts into rehearsal._t_fail.
-- Without the migration the functions are missing and T0 fails, so `run.sh none` fails.
CREATE OR REPLACE FUNCTION rehearsal._t(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$ INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE $$;

DO $t0$
BEGIN
  PERFORM rehearsal._t('T0 raise_ride_fare exists', to_regprocedure('public.raise_ride_fare(uuid,integer,integer)') IS NOT NULL);
  PERFORM rehearsal._t('T0 admin_ride_fare_raises exists', to_regprocedure('public.admin_ride_fare_raises(uuid)') IS NOT NULL);
END $t0$;

-- Fixtures. rider R (cash), rider T (TriciCoin), other user O, drivers D1 D2 D3.
INSERT INTO public.users (id) VALUES
  ('00000000-0000-0000-0000-0000000000a1'), ('00000000-0000-0000-0000-0000000000a2'),
  ('00000000-0000-0000-0000-0000000000a3'), ('00000000-0000-0000-0000-0000000000d1'),
  ('00000000-0000-0000-0000-0000000000d2'), ('00000000-0000-0000-0000-0000000000d3');
INSERT INTO public.driver_profiles (id, user_id) VALUES
  ('00000000-0000-0000-0000-00000000dd01', '00000000-0000-0000-0000-0000000000d1'),
  ('00000000-0000-0000-0000-00000000dd02', '00000000-0000-0000-0000-0000000000d2'),
  ('00000000-0000-0000-0000-00000000dd03', '00000000-0000-0000-0000-0000000000d3');

CREATE OR REPLACE FUNCTION rehearsal.new_ride(p_id uuid, p_customer uuid, p_fare int, p_age_s int DEFAULT 120,
  p_method text DEFAULT 'cash') RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.rides (id, customer_id, created_at, payment_method, estimated_fare_cup, estimated_fare_trc,
                            estimated_distance_m, pickup_address)
  VALUES (p_id, p_customer, now() - make_interval(secs => p_age_s), p_method, p_fare, p_fare, 5000, 'Calle 23');
  INSERT INTO public.ride_pricing_snapshots (ride_id, snapshot_type, subtotal, total, commission_amount)
  VALUES (p_id, 'estimate', p_fare, p_fare, round(p_fare * 0.15)::int);
$$;

-- Acts as a user for one call (the RPC is SECURITY DEFINER; EXECUTE is checked for authenticated).
CREATE OR REPLACE FUNCTION rehearsal.as_user(p_uid uuid, p_ride uuid, p_step int, p_expected int) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE v jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', p_uid::text, true);
  SET LOCAL ROLE authenticated;
  v := public.raise_ride_fare(p_ride, p_step, p_expected);
  RESET ROLE;
  RETURN v;
END $$;
GRANT EXECUTE ON FUNCTION rehearsal.as_user(uuid, uuid, int, int) TO PUBLIC;

DO $t$
DECLARE
  R  uuid := '00000000-0000-0000-0000-0000000000a1';
  T  uuid := '00000000-0000-0000-0000-0000000000a2';
  O  uuid := '00000000-0000-0000-0000-0000000000a3';
  D1 uuid := '00000000-0000-0000-0000-00000000dd01';
  D2 uuid := '00000000-0000-0000-0000-00000000dd02';
  D3 uuid := '00000000-0000-0000-0000-00000000dd03';
  v  jsonb;
  n  int;
  rr public.rides%ROWTYPE;
BEGIN
  IF to_regprocedure('public.raise_ride_fare(uuid,integer,integer)') IS NULL THEN RETURN; END IF;

  -- Permissions.
  PERFORM rehearsal._t('T1 anon cannot execute raise_ride_fare',
    NOT has_function_privilege('anon', 'public.raise_ride_fare(uuid,integer,integer)', 'EXECUTE'));
  PERFORM rehearsal._t('T1 authenticated can execute raise_ride_fare',
    has_function_privilege('authenticated', 'public.raise_ride_fare(uuid,integer,integer)', 'EXECUTE'));
  PERFORM rehearsal._t('T1 ride_fare_raises closed to authenticated',
    NOT has_table_privilege('authenticated', 'public.ride_fare_raises', 'SELECT'));
  PERFORM rehearsal._t('T1 the feature ships off',
    (SELECT value #>> '{}' FROM public.platform_config WHERE key = 'fare_raise_enabled') = 'false');

  -- Disabled.
  PERFORM rehearsal.new_ride('10000000-0000-0000-0000-000000000001', R, 2900);
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000001', 10, 2900);
  PERFORM rehearsal._t('T2 disabled', v->>'error' = 'disabled', v::text);
  UPDATE public.platform_config SET value = 'true' WHERE key = 'fare_raise_enabled';

  -- Refusals change nothing.
  v := rehearsal.as_user(O, '10000000-0000-0000-0000-000000000001', 10, 2900);
  PERFORM rehearsal._t('T3 another user gets not_found', v->>'error' = 'not_found', v::text);
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000001', 15, 2900);
  PERFORM rehearsal._t('T3 invalid_step', v->>'error' = 'invalid_step', v::text);
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000001', 10, 2800);
  PERFORM rehearsal._t('T3 fare_changed', v->>'error' = 'fare_changed', v::text);
  PERFORM rehearsal.new_ride('10000000-0000-0000-0000-000000000002', R, 2900, 20);
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000002', 10, 2900);
  PERFORM rehearsal._t('T3 too_early before 45 s', v->>'error' = 'too_early', v::text);
  PERFORM rehearsal.new_ride('10000000-0000-0000-0000-000000000003', R, 2900);
  UPDATE public.rides SET corporate_account_id = gen_random_uuid() WHERE id = '10000000-0000-0000-0000-000000000003';
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000003', 10, 2900);
  PERFORM rehearsal._t('T3 corporate not_allowed', v->>'error' = 'not_allowed', v::text);
  PERFORM rehearsal.new_ride('10000000-0000-0000-0000-000000000004', R, 2900);
  INSERT INTO public.ride_splits VALUES ('10000000-0000-0000-0000-000000000004');
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000004', 10, 2900);
  PERFORM rehearsal._t('T3 split not_allowed', v->>'error' = 'not_allowed', v::text);
  PERFORM rehearsal.new_ride('10000000-0000-0000-0000-000000000005', R, 2900);
  UPDATE public.rides SET status = 'accepted', driver_id = D1 WHERE id = '10000000-0000-0000-0000-000000000005';
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000005', 10, 2900);
  PERFORM rehearsal._t('T3 not_searching', v->>'error' = 'not_searching', v::text);
  PERFORM rehearsal.new_ride('10000000-0000-0000-0000-000000000006', T, 2900, 120, 'tricicoin');
  INSERT INTO public.wallet_accounts (user_id, account_type, balance) VALUES (T, 'customer_cash', 3800);
  v := rehearsal.as_user(T, '10000000-0000-0000-0000-000000000006', 10, 2900);
  PERFORM rehearsal._t('T3 rider_balance_too_low (3190 x 1.2 = 3828 > 3800)', v->>'error' = 'rider_balance_too_low', v::text);
  SELECT * INTO rr FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000001';
  PERFORM rehearsal._t('T3 a refusal changes nothing', rr.estimated_fare_cup = 2900 AND rr.fare_raise_pct = 0 AND rr.fare_raise_cup = 0);
  PERFORM rehearsal._t('T3 refusals are logged', (SELECT count(*) FROM stub.rpc_log WHERE rpc = 'raise_ride_fare' AND outcome <> 'raised') >= 8);

  -- A raise: price, snapshot, history, re-offer with the raise title.
  INSERT INTO public.ride_offers (ride_id, driver_profile_id, status, expires_at) VALUES
    ('10000000-0000-0000-0000-000000000001', D1, 'pending', now() + interval '20 s'),
    ('10000000-0000-0000-0000-000000000001', D2, 'expired', now() - interval '10 s');
  INSERT INTO stub.candidates VALUES
    ('10000000-0000-0000-0000-000000000001', D1), ('10000000-0000-0000-0000-000000000001', D2),
    ('10000000-0000-0000-0000-000000000001', D3);
  DELETE FROM stub.push;
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000001', 10, 2900);
  PERFORM rehearsal._t('T4 raised', v->>'status' = 'raised' AND (v->>'fare_cup')::int = 3190
    AND (v->>'raise_pct')::int = 10 AND (v->>'raise_cup')::int = 290 AND (v->>'offers_notified')::int = 3, v::text);
  SELECT * INTO rr FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000001';
  PERFORM rehearsal._t('T4 ride columns', rr.estimated_fare_cup = 3190 AND rr.estimated_fare_trc = 3190
    AND rr.fare_raise_pct = 10 AND rr.fare_raise_cup = 290 AND rr.fare_raised_at IS NOT NULL, row_to_json(rr)::text);
  PERFORM rehearsal._t('T4 snapshot charged at completion', EXISTS (SELECT 1 FROM public.ride_pricing_snapshots
    WHERE ride_id = '10000000-0000-0000-0000-000000000001' AND total = 3190 AND subtotal = 3190 AND commission_amount = 479));
  PERFORM rehearsal._t('T4 discount untouched', rr.discount_amount_cup = 0);
  PERFORM rehearsal._t('T4 history row', EXISTS (SELECT 1 FROM public.ride_fare_raises WHERE ride_id = '10000000-0000-0000-0000-000000000001'
    AND step_pct = 10 AND total_pct = 10 AND fare_before_cup = 2900 AND fare_after_cup = 3190 AND offers_notified = 3));
  PERFORM rehearsal._t('T4 every offer pending again with a fresh expiry',
    (SELECT count(*) FROM public.ride_offers WHERE ride_id = '10000000-0000-0000-0000-000000000001'
       AND status = 'pending' AND expires_at > now() + interval '50 s') = 3);
  SELECT count(*) INTO n FROM stub.push WHERE body->>'title' = 'El pasajero subió la oferta';
  PERFORM rehearsal._t('T4 one push per driver, with the raise title', n = 3, n::text);
  PERFORM rehearsal._t('T4 the flag does not outlive the raise', coalesce(current_setting('app.ride_fare_raise', true), '') = '');

  -- An offer outside a raise keeps its usual title.
  DELETE FROM stub.push;
  INSERT INTO public.ride_offers (ride_id, driver_profile_id, expires_at)
  VALUES ('10000000-0000-0000-0000-000000000002', D1, now() + interval '60 s');
  PERFORM rehearsal._t('T5 a normal offer push keeps its title',
    (SELECT body->>'title' FROM stub.push ORDER BY id DESC LIMIT 1) = 'Viaje disponible cerca');

  -- too_soon, then a second raise computed on the base, not compounded.
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000001', 20, 3190);
  PERFORM rehearsal._t('T6 too_soon within 30 s', v->>'error' = 'too_soon', v::text);
  UPDATE public.rides SET fare_raised_at = now() - interval '40 s' WHERE id = '10000000-0000-0000-0000-000000000001';
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000001', 20, 3190);
  PERFORM rehearsal._t('T6 second raise: 30 % of 2900 = 870', (v->>'fare_cup')::int = 3770 AND (v->>'raise_pct')::int = 30
    AND (v->>'raise_cup')::int = 870, v::text);
  UPDATE public.rides SET fare_raised_at = now() - interval '40 s' WHERE id = '10000000-0000-0000-0000-000000000001';
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000001', 30, 3770);
  PERFORM rehearsal._t('T6 max_reached past 50 %', v->>'error' = 'max_reached', v::text);

  -- A stop after the raise keeps the raise exactly once (no stop before the raise).
  INSERT INTO stub.waypoint_price VALUES ('10000000-0000-0000-0000-000000000001', 6000, 1000, 400);
  PERFORM public.recalc_ride_estimate_with_waypoints('10000000-0000-0000-0000-000000000001');
  SELECT * INTO rr FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000001';
  PERFORM rehearsal._t('T7 stop after the raise: 2900 + 400 + 870', rr.estimated_fare_cup = 4170, rr.estimated_fare_cup::text);
  PERFORM rehearsal._t('T7 pre_waypoints_total excludes the raise', (SELECT pre_waypoints_total FROM public.ride_pricing_snapshots
    WHERE ride_id = '10000000-0000-0000-0000-000000000001') = 2900);
  UPDATE stub.waypoint_price SET surcharge_cup = 600 WHERE ride_id = '10000000-0000-0000-0000-000000000001';
  PERFORM public.recalc_ride_estimate_with_waypoints('10000000-0000-0000-0000-000000000001');
  PERFORM rehearsal._t('T7 a second stop change still counts the raise once',
    (SELECT estimated_fare_cup FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000001') = 4370);

  -- A stop before the raise, then the raise, then another stop change.
  PERFORM rehearsal.new_ride('10000000-0000-0000-0000-000000000007', R, 2000);
  INSERT INTO stub.waypoint_price VALUES ('10000000-0000-0000-0000-000000000007', 6000, 1000, 500);
  PERFORM public.recalc_ride_estimate_with_waypoints('10000000-0000-0000-0000-000000000007');
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000007', 10, 2500);
  PERFORM rehearsal._t('T8 raise on a ride with a stop: 10 % of 2500', (v->>'fare_cup')::int = 2750, v::text);
  UPDATE stub.waypoint_price SET surcharge_cup = 700 WHERE ride_id = '10000000-0000-0000-0000-000000000007';
  PERFORM public.recalc_ride_estimate_with_waypoints('10000000-0000-0000-0000-000000000007');
  PERFORM rehearsal._t('T8 stop change after: 2000 + 700 + 250',
    (SELECT estimated_fare_cup FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000007') = 2950);

  -- A vehicle type change resets the raise.
  PERFORM public._apply_ride_service_change('10000000-0000-0000-0000-000000000001', 'auto_standard', 5000);
  SELECT * INTO rr FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000001';
  PERFORM rehearsal._t('T9 type change resets the raise', rr.fare_raise_pct = 0 AND rr.fare_raise_cup = 0
    AND rr.fare_raised_at IS NULL AND rr.estimated_fare_cup = 5000, row_to_json(rr)::text);

  -- Support's read.
  PERFORM set_config('rehearsal.ops', '1', true);
  v := public.admin_ride_fare_raises('10000000-0000-0000-0000-000000000007');
  PERFORM rehearsal._t('T10 ops staff read the raises', (v->>'fare_raise_pct')::int = 10
    AND jsonb_array_length(v->'raises') = 1, v::text);
  PERFORM set_config('rehearsal.ops', '', true);
  BEGIN
    PERFORM public.admin_ride_fare_raises('10000000-0000-0000-0000-000000000007');
    PERFORM rehearsal._t('T10 others get 42501', false);
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $t$;

-- Patches are idempotent and carry their marker.
DO $tp$
BEGIN
  IF to_regprocedure('public.raise_ride_fare(uuid,integer,integer)') IS NULL THEN RETURN; END IF;
  PERFORM rehearsal._t('TP recalc patched once', (SELECT (length(prosrc) - length(replace(prosrc, '-- 00708', ''))) / 8 FROM pg_proc
    WHERE oid = 'public.recalc_ride_estimate_with_waypoints(uuid)'::regprocedure) = 2);
  PERFORM rehearsal._t('TP notify patched once', (SELECT (length(prosrc) - length(replace(prosrc, '-- 00708', ''))) / 8 FROM pg_proc
    WHERE oid = 'public.notify_driver_new_offer()'::regprocedure) = 1);
  PERFORM rehearsal._t('TP service change patched once', (SELECT (length(prosrc) - length(replace(prosrc, '-- 00708', ''))) / 8 FROM pg_proc
    WHERE oid = 'public._apply_ride_service_change(uuid,text,integer)'::regprocedure) = 1);
  PERFORM rehearsal._t('TP no carriage returns in patched bodies', NOT EXISTS (SELECT 1 FROM pg_proc
    WHERE proname IN ('recalc_ride_estimate_with_waypoints', 'notify_driver_new_offer', '_apply_ride_service_change',
                      'raise_ride_fare', '_fare_raise_error', 'admin_ride_fare_raises') AND position(chr(13) IN prosrc) > 0));
END $tp$;
```

- [ ] **Step 2: Run it without the migration**

Run: `bash supabase/tests/00708/run.sh none`
Expected: exit 1, with `FAIL T0 raise_ride_fare exists` and `FAIL T0 admin_ride_fare_raises exists`.

- [ ] **Step 3: Commit the rehearsal**

```bash
git add supabase/tests/00708
git commit -m "test(db): rehearsal of the rider offer raise (TG-34)"
```

### Task 10: Migration 00708

**Files:**
- Create: `supabase/migrations/00708_rider_offer_raise.sql`

- [ ] **Step 1: Write the migration**

```sql
-- 00708: the rider raises the fare when nobody took the first round ("Sube tu oferta", TG-34).
-- Design: docs/superpowers/specs/2026-11-28-rider-offer-raise-design.md
--
-- 1. rides.fare_raise_pct, fare_raise_cup, fare_raised_at; ride_fare_raises (one row per raise).
-- 2. platform_config: fare_raise_enabled (false until the apps are out), fare_raise_after_s,
--    fare_raise_steps_pct, fare_raise_max_pct, fare_raise_min_interval_s.
-- 3. raise_ride_fare(ride, step, expected fare): the rider's RPC. The raise is part of the fare and
--    pays the normal commission; discounts stay computed on the fare before it. It re-offers the ride
--    to every driver who had it (pending, expired or rejected) and to new ones, through dispatch_ride.
-- 4. admin_ride_fare_raises(ride): what support sees on the assist page.
-- 5. Patches from the live bodies, refused on an unknown body and skipped when their marker
--    "-- 00708" is already there:
--    * recalc_ride_estimate_with_waypoints: the raise is added last and never enters
--      pre_waypoints_total, so a stop changed before or after a raise counts it once;
--    * _apply_ride_service_change: a vehicle type change resets the raise (the new type has its
--      own price);
--    * notify_driver_new_offer: a push sent inside a raise is titled "El pasajero subió la oferta".
-- Literals that span lines are built with chr(10), so a CRLF copy of this file patches the same.
SET lock_timeout = '3s';

-- 1. Data ----------------------------------------------------------------------------------------
ALTER TABLE public.rides
  ADD COLUMN IF NOT EXISTS fare_raise_pct smallint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fare_raise_cup integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fare_raised_at timestamptz;

DO $chk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rides_fare_raise_range'
                 AND conrelid = 'public.rides'::regclass) THEN
    ALTER TABLE public.rides ADD CONSTRAINT rides_fare_raise_range
      CHECK (fare_raise_pct BETWEEN 0 AND 100 AND fare_raise_cup >= 0);
  END IF;
END
$chk$;

CREATE TABLE IF NOT EXISTS public.ride_fare_raises (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id         uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  step_pct        smallint NOT NULL,
  total_pct       smallint NOT NULL,
  fare_before_cup integer NOT NULL,
  fare_after_cup  integer NOT NULL,
  offers_notified integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ride_fare_raises_ride_idx ON public.ride_fare_raises (ride_id, created_at DESC);
-- Lock table: read through admin_ride_fare_raises, written by raise_ride_fare.
ALTER TABLE public.ride_fare_raises ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ride_fare_raises FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ride_fare_raises TO service_role;

-- 2. Config --------------------------------------------------------------------------------------
INSERT INTO public.platform_config (key, value) VALUES
  ('fare_raise_enabled', 'false'::jsonb),
  ('fare_raise_after_s', '45'::jsonb),
  ('fare_raise_steps_pct', '[10, 20, 30]'::jsonb),
  ('fare_raise_max_pct', '50'::jsonb),
  ('fare_raise_min_interval_s', '30'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- 3. The rider's RPC -----------------------------------------------------------------------------
-- Same rounding as fareRaiseAmount in @tricigo/utils.
CREATE OR REPLACE FUNCTION public._fare_raise_amount(p_base_cup integer, p_total_pct integer)
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $$ SELECT round(GREATEST(p_base_cup, 0)::numeric * GREATEST(p_total_pct, 0) / 100)::integer $$;

-- Why a raise is refused, or NULL. Order matters: the apps show the first code.
CREATE OR REPLACE FUNCTION public._fare_raise_error(p_ride public.rides, p_step_pct integer, p_expected_fare_cup integer)
RETURNS text LANGUAGE plpgsql STABLE SET search_path = public, pg_catalog
AS $fn$
DECLARE
  v_after_s integer := GREATEST(0, public.get_platform_config_numeric('fare_raise_after_s', 45))::int;
  v_gap_s   integer := GREATEST(0, public.get_platform_config_numeric('fare_raise_min_interval_s', 30))::int;
  v_max_pct integer := GREATEST(0, public.get_platform_config_numeric('fare_raise_max_pct', 50))::int;
  v_steps   jsonb;
  v_base    integer;
  v_new     integer;
BEGIN
  IF p_ride.status::text <> 'searching' OR p_ride.driver_id IS NOT NULL THEN
    RETURN 'not_searching';
  END IF;
  -- A prepaid or shared amount cannot change: a company prepays an estimate, and each payer of a
  -- split agreed to a share of a fixed fare. A scheduled ride is not searching for real yet.
  IF p_ride.corporate_account_id IS NOT NULL
     OR p_ride.payment_method::text NOT IN ('cash', 'tricicoin', 'mixed')
     OR EXISTS (SELECT 1 FROM public.ride_splits s WHERE s.ride_id = p_ride.id)
     OR (COALESCE(p_ride.is_scheduled, false) AND p_ride.scheduled_at IS NOT NULL AND p_ride.scheduled_at > now()) THEN
    RETURN 'not_allowed';
  END IF;
  IF now() < GREATEST(p_ride.created_at, COALESCE(p_ride.scheduled_at, p_ride.created_at)) + make_interval(secs => v_after_s) THEN
    RETURN 'too_early';
  END IF;
  IF p_ride.fare_raised_at IS NOT NULL AND now() < p_ride.fare_raised_at + make_interval(secs => v_gap_s) THEN
    RETURN 'too_soon';
  END IF;
  SELECT value INTO v_steps FROM public.platform_config WHERE key = 'fare_raise_steps_pct';
  IF p_step_pct IS NULL OR jsonb_typeof(v_steps) IS DISTINCT FROM 'array' OR NOT (v_steps @> to_jsonb(p_step_pct)) THEN
    RETURN 'invalid_step';
  END IF;
  IF COALESCE(p_ride.fare_raise_pct, 0) + p_step_pct > v_max_pct THEN
    RETURN 'max_reached';
  END IF;
  IF p_expected_fare_cup IS DISTINCT FROM p_ride.estimated_fare_cup THEN
    RETURN 'fare_changed';
  END IF;
  -- complete_ride_and_pay charges a TriciCoin ride from customer_cash; the rider app books it only
  -- with 1.2 times the fare (the rule of _ride_service_change_error, 00628).
  v_base := COALESCE(p_ride.estimated_fare_cup, 0) - COALESCE(p_ride.fare_raise_cup, 0);
  v_new  := v_base + public._fare_raise_amount(v_base, COALESCE(p_ride.fare_raise_pct, 0) + p_step_pct);
  IF p_ride.payment_method::text = 'tricicoin' AND NOT EXISTS (
       SELECT 1 FROM public.wallet_accounts w
       WHERE w.user_id = p_ride.customer_id
         AND w.account_type = 'customer_cash'
         AND w.balance - COALESCE(w.held_balance, 0) >= ceil(v_new * 1.2)) THEN
    RETURN 'rider_balance_too_low';
  END IF;
  RETURN NULL;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.raise_ride_fare(p_ride_id uuid, p_step_pct integer, p_expected_fare_cup integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog
AS $fn$
DECLARE
  v_uid      uuid := auth.uid();
  v_ride     public.rides%ROWTYPE;
  v_code     text;
  v_base     integer;
  v_pct      integer;
  v_raise    integer;
  v_fare     integer;
  v_rate     numeric;
  v_cooldown integer;
  v_notified integer := 0;
BEGIN
  IF COALESCE((SELECT value #>> '{}' FROM public.platform_config WHERE key = 'fare_raise_enabled'), 'false') <> 'true' THEN
    v_code := 'disabled';
  ELSE
    -- The ride first, as accept_ride_v2 and cancel_ride lock it: a concurrent accept waits, and the
    -- checks below then see the driver.
    SELECT * INTO v_ride FROM public.rides WHERE id = p_ride_id AND customer_id = v_uid FOR UPDATE;
    IF v_uid IS NULL OR NOT FOUND THEN
      v_code := 'not_found';
    ELSE
      v_code := public._fare_raise_error(v_ride, p_step_pct, p_expected_fare_cup);
    END IF;
  END IF;
  IF v_code IS NOT NULL THEN
    PERFORM public.log_rpc_attempt('raise_ride_fare', v_uid, p_ride_id, v_code,
      jsonb_build_object('step_pct', p_step_pct, 'expected_fare_cup', p_expected_fare_cup));
    RETURN jsonb_build_object('error', v_code);
  END IF;

  v_base  := v_ride.estimated_fare_cup - v_ride.fare_raise_cup;
  v_pct   := v_ride.fare_raise_pct + p_step_pct;
  v_raise := public._fare_raise_amount(v_base, v_pct);
  v_fare  := v_base + v_raise;

  -- 1. The estimate snapshot: complete_ride_and_pay charges its total. Updated in place, as
  --    recalc_ride_estimate_with_waypoints does; a rebuild would read today's rates.
  SELECT (value #>> '{}')::numeric INTO v_rate FROM public.platform_config WHERE key = 'commission_rate';
  UPDATE public.ride_pricing_snapshots
     SET subtotal = v_fare, total = v_fare, commission_amount = ROUND(v_fare * COALESCE(v_rate, 0.15))::int
   WHERE ride_id = p_ride_id AND snapshot_type = 'estimate';

  -- 2. The ride. rides_validate_promo_discount does not fire on these columns, so the discounts
  --    stay as computed on the fare before the raise.
  UPDATE public.rides
     SET estimated_fare_cup = v_fare,
         estimated_fare_trc = v_fare,   -- 1 TRC = 1 CUP
         fare_raise_pct     = v_pct,
         fare_raise_cup     = v_raise,
         fare_raised_at     = now()
   WHERE id = p_ride_id;

  -- 3. Offers. Back-date every offer a driver could still take past reoffer_cooldown_s, so
  --    dispatch_ride re-arms it now on the same row, with a fresh TTL and a push
  --    (trg_notify_driver_reoffer), if find_best_drivers still returns that driver; new drivers get
  --    an INSERT and its push. The flag gives those pushes the raise title. A dispatch error never
  --    undoes the raise: the offers stay expired and retry_dispatch_expired_rides picks the ride up.
  v_cooldown := GREATEST(0, public.get_platform_config_numeric('reoffer_cooldown_s', 120))::int;
  UPDATE public.ride_offers
     SET status = 'expired', expires_at = now() - make_interval(secs => v_cooldown + 1)
   WHERE ride_id = p_ride_id AND status IN ('pending', 'expired', 'rejected');
  PERFORM set_config('app.ride_fare_raise', '1', true);
  BEGIN
    PERFORM public.dispatch_ride(p_ride_id);
  EXCEPTION WHEN OTHERS THEN
    PERFORM public.log_rpc_attempt('raise_ride_fare', v_uid, p_ride_id, 'dispatch_failed',
      jsonb_build_object('sqlstate', SQLSTATE, 'error', SQLERRM));
  END;
  PERFORM set_config('app.ride_fare_raise', '', true);
  SELECT count(*)::int INTO v_notified FROM public.ride_offers
   WHERE ride_id = p_ride_id AND status = 'pending' AND expires_at > now();

  INSERT INTO public.ride_fare_raises (ride_id, step_pct, total_pct, fare_before_cup, fare_after_cup, offers_notified)
  VALUES (p_ride_id, p_step_pct, v_pct, v_ride.estimated_fare_cup, v_fare, v_notified);
  PERFORM public.log_rpc_attempt('raise_ride_fare', v_uid, p_ride_id, 'raised',
    jsonb_build_object('step_pct', p_step_pct, 'total_pct', v_pct, 'fare_before_cup', v_ride.estimated_fare_cup,
                       'fare_after_cup', v_fare, 'offers_notified', v_notified));
  RETURN jsonb_build_object('status', 'raised', 'fare_cup', v_fare, 'raise_pct', v_pct,
                            'raise_cup', v_raise, 'offers_notified', v_notified);
END;
$fn$;

REVOKE ALL ON FUNCTION public._fare_raise_amount(integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._fare_raise_error(public.rides, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.raise_ride_fare(uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.raise_ride_fare(uuid, integer, integer) TO authenticated, service_role;

-- 4. Support's read ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_ride_fare_raises(p_ride_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_catalog
AS $fn$
BEGIN
  IF NOT public.is_ops_staff() THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN (
    SELECT jsonb_build_object(
      'fare_raise_pct', r.fare_raise_pct,
      'fare_raise_cup', r.fare_raise_cup,
      'raises', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                 'step_pct', f.step_pct, 'total_pct', f.total_pct, 'fare_before_cup', f.fare_before_cup,
                 'fare_after_cup', f.fare_after_cup, 'offers_notified', f.offers_notified,
                 'created_at', f.created_at) ORDER BY f.created_at)
        FROM public.ride_fare_raises f WHERE f.ride_id = r.id), '[]'::jsonb))
    FROM public.rides r WHERE r.id = p_ride_id);
END;
$fn$;
REVOKE ALL ON FUNCTION public.admin_ride_fare_raises(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_ride_fare_raises(uuid) TO authenticated, service_role;

-- 5. Patches -------------------------------------------------------------------------------------
DO $patch$
DECLARE
  nl  constant text := chr(10);
  v_def text;
  v_src text;
  v_old text;
  v_new text;
  -- Replaces p_old by p_new exactly once in v_def, or stops.
BEGIN
  -- 5a. recalc_ride_estimate_with_waypoints
  SELECT prosrc, pg_get_functiondef(oid) INTO v_src, v_def FROM pg_proc
   WHERE oid = 'public.recalc_ride_estimate_with_waypoints(uuid)'::regprocedure;
  IF position('-- 00708' IN v_src) = 0 THEN
    IF md5(v_src) <> '7309e89e31bd6b52549b375e43a6e8df' THEN
      RAISE EXCEPTION '00708: recalc_ride_estimate_with_waypoints is not the body this migration was written for (md5 %)', md5(v_src);
    END IF;
    v_old := '    v_base := COALESCE(v_snap.pre_waypoints_total, v_snap.total);' || nl
          || '    v_new_total := v_base + v_surcharge;';
    v_new := '    -- 00708: the rider''s raise is added last; pre_waypoints_total never holds it.' || nl
          || '    v_base := COALESCE(v_snap.pre_waypoints_total, v_snap.total - COALESCE(v_ride.fare_raise_cup, 0));' || nl
          || '    v_new_total := v_base + v_surcharge + COALESCE(v_ride.fare_raise_cup, 0);';
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
      RAISE EXCEPTION '00708: recalc base literal not found exactly once';
    END IF;
    v_def := replace(v_def, v_old, v_new);
    v_old := '      pre_waypoints_total = COALESCE(pre_waypoints_total, total),';
    v_new := '      pre_waypoints_total = COALESCE(pre_waypoints_total, total - COALESCE(v_ride.fare_raise_cup, 0)),  -- 00708';
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
      RAISE EXCEPTION '00708: recalc pre_waypoints_total literal not found exactly once';
    END IF;
    EXECUTE replace(v_def, v_old, v_new);
  END IF;

  -- 5b. _apply_ride_service_change
  SELECT prosrc, pg_get_functiondef(oid) INTO v_src, v_def FROM pg_proc
   WHERE oid = 'public._apply_ride_service_change(uuid,text,integer)'::regprocedure;
  IF position('-- 00708' IN v_src) = 0 THEN
    IF md5(v_src) <> '7bbc900894549274d58b0e77b52b83cf' THEN
      RAISE EXCEPTION '00708: _apply_ride_service_change is not the body this migration was written for (md5 %)', md5(v_src);
    END IF;
    v_old := '         estimated_fare_trc  = p_fare_cup,';
    v_new := '         estimated_fare_trc  = p_fare_cup,' || nl
          || '         fare_raise_pct      = 0,     -- 00708: the new type has its own price' || nl
          || '         fare_raise_cup      = 0,' || nl
          || '         fare_raised_at      = NULL,';
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
      RAISE EXCEPTION '00708: service change literal not found exactly once';
    END IF;
    EXECUTE replace(v_def, v_old, v_new);
  END IF;

  -- 5c. notify_driver_new_offer
  SELECT prosrc, pg_get_functiondef(oid) INTO v_src, v_def FROM pg_proc
   WHERE oid = 'public.notify_driver_new_offer()'::regprocedure;
  IF position('-- 00708' IN v_src) = 0 THEN
    IF md5(v_src) <> '6226f91fe0acacd99b298718a3c35937' THEN
      RAISE EXCEPTION '00708: notify_driver_new_offer is not the body this migration was written for (md5 %)', md5(v_src);
    END IF;
    v_old := '  v_title := ''Viaje disponible cerca'';';
    v_new := '  v_title := CASE WHEN COALESCE(current_setting(''app.ride_fare_raise'', true), '''') = ''1''' || nl
          || '                  THEN ''El pasajero subió la oferta''  -- 00708: set by raise_ride_fare' || nl
          || '                  ELSE ''Viaje disponible cerca'' END;';
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
      RAISE EXCEPTION '00708: notify title literal not found exactly once';
    END IF;
    EXECUTE replace(v_def, v_old, v_new);
  END IF;
END
$patch$;

-- 6. Line endings --------------------------------------------------------------------------------
-- A copy of this file saved with CRLF (the SQL Editor from Windows) leaves \r inside the bodies of
-- the functions it creates. Recreate those from the catalog without it (CREATE OR REPLACE keeps the
-- grants). The patches above already build their literals with chr(10).
DO $crlf$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.oid FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('_fare_raise_amount', '_fare_raise_error', 'raise_ride_fare', 'admin_ride_fare_raises')
      AND position(chr(13) IN p.prosrc) > 0
  LOOP
    EXECUTE replace(pg_get_functiondef(r.oid), chr(13), '');
  END LOOP;
END
$crlf$;

-- 7. Asserts -------------------------------------------------------------------------------------
DO $assert$
BEGIN
  IF has_function_privilege('anon', 'public.raise_ride_fare(uuid,integer,integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.admin_ride_fare_raises(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._fare_raise_error(public.rides,integer,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION '00708: a function is executable by a role that must not call it';
  END IF;
  IF has_table_privilege('authenticated', 'public.ride_fare_raises', 'SELECT')
     OR has_table_privilege('anon', 'public.ride_fare_raises', 'SELECT') THEN
    RAISE EXCEPTION '00708: ride_fare_raises is readable by a client';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc
             WHERE oid IN ('public.recalc_ride_estimate_with_waypoints(uuid)'::regprocedure,
                           'public._apply_ride_service_change(uuid,text,integer)'::regprocedure,
                           'public.notify_driver_new_offer()'::regprocedure)
               AND position('-- 00708' IN prosrc) = 0) THEN
    RAISE EXCEPTION '00708: a patch did not land';
  END IF;
END
$assert$;

RESET lock_timeout;
```

The two `v_old` literals of 5a are checked against `v_def` (the full `pg_get_functiondef` text), whose body is the live `prosrc`; their indentation (4 and 6 spaces) is the live one shown on 2026-11-28. The TP checks in Task 9 count the `-- 00708` markers: two in recalc (the comment line and the trailing comment), one in each of the others.

- [ ] **Step 2: Run the rehearsal with the migration**

Run: `bash supabase/tests/00708/run.sh supabase/migrations/00708_rider_offer_raise.sql`
Expected: `PASS` (the runner applies it twice).

- [ ] **Step 3: From a CRLF copy**

```bash
sed 's/$/\r/' supabase/migrations/00708_rider_offer_raise.sql > /tmp/00708_crlf.sql
bash supabase/tests/00708/run.sh /tmp/00708_crlf.sql
```
Expected: `PASS`. The patch literals are built with `chr(10)`, so they match the LF live bodies, and section 6 strips the `\r` that a CRLF copy leaves in the new functions. If the TP "no carriage returns" check fails here, section 6 is missing a function name.

- [ ] **Step 4: Negative tests of the guards**

1. Edit the scaffold copy (not the file) so one character of the pasted `notify_driver_new_offer` body changes and its md5 check is commented out; run: expected `FAIL migration (pass 1)` with `is not the body`.
2. In a throwaway copy of the migration, change `5c`'s `v_old` to a literal that is not in the body; run: expected `FAIL migration` with `notify title literal not found exactly once`.
3. In a throwaway copy, grant `SELECT ON public.ride_fare_raises TO authenticated` before the asserts; run: expected `FAIL migration` with `readable by a client`.

- [ ] **Step 5: Migration grants check**

Run: `pnpm check:migration-grants`
Expected: exit 0 (the new table has its GRANT with `service_role`).

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/00708_rider_offer_raise.sql
git commit -m "feat(db): rider offer raise, re-offer and support read (TG-34)"
```

### Task 11: Shared helper `fareRaise`

**Files:**
- Create: `packages/utils/src/fareRaise.ts`
- Modify: `packages/utils/src/index.ts` (after the `searchWait` export block, line ~204)
- Test: `packages/utils/src/__tests__/fareRaise.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest';
import { DEFAULT_FARE_RAISE_CONFIG as C, fareRaiseAmount, fareRaiseOptions, fareRaiseCardState } from '../fareRaise';

describe('fareRaiseAmount', () => {
  it('rounds like the server (half away from zero on positives)', () => {
    expect(fareRaiseAmount(2900, 10)).toBe(290);
    expect(fareRaiseAmount(1005, 10)).toBe(101); // 100.5
    expect(fareRaiseAmount(0, 30)).toBe(0);
  });
});

describe('fareRaiseOptions', () => {
  it('offers the three steps on a fresh ride', () => {
    expect(fareRaiseOptions({ fareCup: 2900, raisePct: 0, raiseCup: 0 }, C)).toEqual([
      { stepPct: 10, addCup: 290, newFareCup: 3190 },
      { stepPct: 20, addCup: 580, newFareCup: 3480 },
      { stepPct: 30, addCup: 870, newFareCup: 3770 },
    ]);
  });
  it('computes on the base and hides steps past the cap', () => {
    // Raised 30 % already (2900 + 870): only +10 and +20 fit under 50 %.
    expect(fareRaiseOptions({ fareCup: 3770, raisePct: 30, raiseCup: 870 }, C)).toEqual([
      { stepPct: 10, addCup: 290, newFareCup: 4060 },
      { stepPct: 20, addCup: 580, newFareCup: 4350 },
    ]);
    expect(fareRaiseOptions({ fareCup: 4350, raisePct: 50, raiseCup: 1450 }, C)).toEqual([]);
  });
});

describe('fareRaiseCardState', () => {
  const base = { enabled: true, status: 'searching', hasDriver: false, eligible: true, startedAtMs: 0, raisedAtMs: null, raisePct: 0 };
  it('is hidden before 45 s, off, not searching or not eligible', () => {
    expect(fareRaiseCardState({ ...base, nowMs: 44_000 }, C)).toBe('hidden');
    expect(fareRaiseCardState({ ...base, nowMs: 60_000, enabled: false }, C)).toBe('hidden');
    expect(fareRaiseCardState({ ...base, nowMs: 60_000, status: 'accepted' }, C)).toBe('hidden');
    expect(fareRaiseCardState({ ...base, nowMs: 60_000, hasDriver: true }, C)).toBe('hidden');
    expect(fareRaiseCardState({ ...base, nowMs: 60_000, eligible: false }, C)).toBe('hidden');
  });
  it('shows the options from 45 s', () => {
    expect(fareRaiseCardState({ ...base, nowMs: 45_000 }, C)).toBe('options');
  });
  it('waits 30 s after a raise, then shows them again', () => {
    expect(fareRaiseCardState({ ...base, nowMs: 70_000, raisedAtMs: 50_000, raisePct: 10 }, C)).toBe('cooldown');
    expect(fareRaiseCardState({ ...base, nowMs: 80_000, raisedAtMs: 50_000, raisePct: 10 }, C)).toBe('options');
  });
  it('is maxed at the cap', () => {
    expect(fareRaiseCardState({ ...base, nowMs: 200_000, raisedAtMs: 50_000, raisePct: 50 }, C)).toBe('maxed');
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `pnpm --filter @tricigo/utils exec vitest run src/__tests__/fareRaise.test.ts`
Expected: FAIL, cannot resolve `../fareRaise`.

- [ ] **Step 3: Write the helper**

```ts
/**
 * "Sube tu oferta" (TG-34, migration 00708): the amounts and the card state, shared by the rider
 * app and the web. The server (raise_ride_fare) decides; this only shows what it will accept.
 */
export interface FareRaiseConfig {
  stepsPct: number[];
  maxPct: number;
  afterS: number;
  minIntervalS: number;
}

export const DEFAULT_FARE_RAISE_CONFIG: FareRaiseConfig = { stepsPct: [10, 20, 30], maxPct: 50, afterS: 45, minIntervalS: 30 };

export interface FareRaiseOption {
  stepPct: number;
  /** What the rider adds to today's fare. */
  addCup: number;
  newFareCup: number;
}

/** Same rounding as the server's _fare_raise_amount. */
export function fareRaiseAmount(baseCup: number, totalPct: number): number {
  return Math.round((Math.max(baseCup, 0) * Math.max(totalPct, 0)) / 100);
}

/** The steps the rider can still take, computed on the fare before any raise. */
export function fareRaiseOptions(
  ride: { fareCup: number; raisePct: number; raiseCup: number },
  config: FareRaiseConfig,
): FareRaiseOption[] {
  const base = ride.fareCup - ride.raiseCup;
  return config.stepsPct
    .filter((step) => ride.raisePct + step <= config.maxPct)
    .map((step) => {
      const newFareCup = base + fareRaiseAmount(base, ride.raisePct + step);
      return { stepPct: step, addCup: newFareCup - ride.fareCup, newFareCup };
    });
}

export type FareRaiseCardState = 'hidden' | 'options' | 'cooldown' | 'maxed';

export function fareRaiseCardState(
  input: {
    enabled: boolean;
    status: string;
    hasDriver: boolean;
    /** Not corporate, not split, paid in cash, TriciCoin or mixed. */
    eligible: boolean;
    /** When the search started, by the server's clock. */
    startedAtMs: number;
    raisedAtMs: number | null;
    raisePct: number;
    nowMs: number;
  },
  config: FareRaiseConfig,
): FareRaiseCardState {
  if (!input.enabled || input.status !== 'searching' || input.hasDriver || !input.eligible) return 'hidden';
  if (input.nowMs < input.startedAtMs + config.afterS * 1000) return 'hidden';
  if (input.raisePct >= config.maxPct || !config.stepsPct.some((s) => input.raisePct + s <= config.maxPct)) return 'maxed';
  if (input.raisedAtMs !== null && input.nowMs < input.raisedAtMs + config.minIntervalS * 1000) return 'cooldown';
  return 'options';
}

/** Whether a ride can be raised at all, from the fields both apps have. */
export function fareRaiseEligible(ride: {
  payment_method?: string | null;
  corporate_account_id?: string | null;
  is_split?: boolean | null;
}): boolean {
  return !ride.corporate_account_id && !ride.is_split && ['cash', 'tricicoin', 'mixed'].includes(ride.payment_method ?? '');
}
```

Add to `packages/utils/src/index.ts`, after the `searchWait` export block:

```ts
export {
  DEFAULT_FARE_RAISE_CONFIG,
  fareRaiseAmount,
  fareRaiseOptions,
  fareRaiseCardState,
  fareRaiseEligible,
} from './fareRaise';
export type { FareRaiseConfig, FareRaiseOption, FareRaiseCardState } from './fareRaise';
```

- [ ] **Step 4: Run it to see it pass**

Run: `pnpm --filter @tricigo/utils exec vitest run src/__tests__/fareRaise.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/utils/src/fareRaise.ts packages/utils/src/__tests__/fareRaise.test.ts packages/utils/src/index.ts
git commit -m "feat(utils): fare raise amounts and card state (TG-34)"
```

### Task 12: Types and the API service

**Files:**
- Modify: `packages/types/src/ride.ts` (the `Ride` interface, next to `estimated_fare_cup`, line 100)
- Create: `packages/api/src/services/fare-raise.service.ts`
- Modify: `packages/api/src/index.ts` (next to the `rideAssistService` export, line 66)
- Test: `packages/api/src/services/__tests__/fare-raise.test.ts`

- [ ] **Step 1: Types**

In `packages/types/src/ride.ts`, after `estimated_fare_cup: number;`:

```ts
  /** 00708 (TG-34): total raise the rider made, in % of the fare before it (0-50). */
  fare_raise_pct?: number;
  /** 00708: the raise in CUP, already inside estimated_fare_cup. */
  fare_raise_cup?: number;
  /** 00708: when the rider last raised. */
  fare_raised_at?: string | null;
```

- [ ] **Step 2: Write the failing service test**

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest';

const rpc = vi.fn();
const inFn = vi.fn();
vi.mock('../../client', () => ({
  getSupabaseClient: () => ({
    rpc: (...a: unknown[]) => rpc(...a),
    from: () => ({ select: () => ({ in: (...a: unknown[]) => inFn(...a) }) }),
  }),
}));

import { fareRaiseService, FARE_RAISE_UNAVAILABLE } from '../fare-raise.service';
import { AppError } from '../../errors';

beforeEach(() => { rpc.mockReset(); inFn.mockReset(); });

describe('fareRaiseService.raise', () => {
  it('calls the RPC and maps the result', async () => {
    rpc.mockResolvedValue({ data: { status: 'raised', fare_cup: 3190, raise_pct: 10, raise_cup: 290, offers_notified: 3 }, error: null });
    await expect(fareRaiseService.raise('r1', 10, 2900)).resolves.toEqual({ fareCup: 3190, raisePct: 10, raiseCup: 290, offersNotified: 3 });
    expect(rpc).toHaveBeenCalledWith('raise_ride_fare', { p_ride_id: 'r1', p_step_pct: 10, p_expected_fare_cup: 2900 });
  });
  it('throws an AppError with the server code on a refusal', async () => {
    rpc.mockResolvedValue({ data: { error: 'fare_changed' }, error: null });
    await expect(fareRaiseService.raise('r1', 10, 2900)).rejects.toMatchObject({ code: 'fare_changed', statusCode: 409 });
  });
  it('throws FARE_RAISE_UNAVAILABLE when the RPC is not deployed', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
    const err = await fareRaiseService.raise('r1', 10, 2900).catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err.code).toBe(FARE_RAISE_UNAVAILABLE);
  });
});

describe('fareRaiseService.getConfig', () => {
  it('reads the five keys and falls back to the defaults', async () => {
    inFn.mockResolvedValue({ data: [
      { key: 'fare_raise_enabled', value: true },
      { key: 'fare_raise_steps_pct', value: [10, 20] },
      { key: 'fare_raise_max_pct', value: 40 },
    ], error: null });
    await expect(fareRaiseService.getConfig()).resolves.toEqual({
      enabled: true, stepsPct: [10, 20], maxPct: 40, afterS: 45, minIntervalS: 30,
    });
  });
  it('is off when the keys cannot be read', async () => {
    inFn.mockResolvedValue({ data: null, error: { message: 'boom' } });
    await expect(fareRaiseService.getConfig()).resolves.toMatchObject({ enabled: false });
  });
  it('accepts the flag stored as the string "true"', async () => {
    inFn.mockResolvedValue({ data: [{ key: 'fare_raise_enabled', value: 'true' }], error: null });
    await expect(fareRaiseService.getConfig()).resolves.toMatchObject({ enabled: true });
  });
});
```

- [ ] **Step 3: Run it to see it fail**

Run: `pnpm --filter @tricigo/api exec vitest run src/services/__tests__/fare-raise.test.ts`
Expected: FAIL, cannot resolve `../fare-raise.service`.

- [ ] **Step 4: Write the service**

```ts
// "Sube tu oferta" (TG-34, migration 00708). The rider raises the fare of a searching ride; support
// reads the raises. Refusals come back as AppError with the server's code (409); a missing RPC
// (migration not applied) is FARE_RAISE_UNAVAILABLE (503).
import { DEFAULT_FARE_RAISE_CONFIG, type FareRaiseConfig } from '@tricigo/utils';
import { getSupabaseClient } from '../client';
import { AppError } from '../errors';
import { isMissingRpc, throwIfRefused } from './ride-assist.service';

export const FARE_RAISE_UNAVAILABLE = 'FARE_RAISE_UNAVAILABLE';

export interface FareRaiseResult {
  fareCup: number;
  raisePct: number;
  raiseCup: number;
  offersNotified: number;
}

export interface FareRaiseRow {
  step_pct: number;
  total_pct: number;
  fare_before_cup: number;
  fare_after_cup: number;
  offers_notified: number;
  created_at: string;
}

export interface RideFareRaises {
  fare_raise_pct: number;
  fare_raise_cup: number;
  raises: FareRaiseRow[];
}

const CONFIG_KEYS = [
  'fare_raise_enabled',
  'fare_raise_steps_pct',
  'fare_raise_max_pct',
  'fare_raise_after_s',
  'fare_raise_min_interval_s',
] as const;

function num(value: unknown, fallback: number): number {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) ? n : fallback;
}

export const fareRaiseService = {
  async raise(rideId: string, stepPct: number, expectedFareCup: number): Promise<FareRaiseResult> {
    const { data, error } = await getSupabaseClient().rpc('raise_ride_fare', {
      p_ride_id: rideId,
      p_step_pct: stepPct,
      p_expected_fare_cup: expectedFareCup,
    });
    if (error) {
      if (isMissingRpc(error)) throw new AppError('raise_ride_fare is not deployed yet', FARE_RAISE_UNAVAILABLE, 503);
      throw error;
    }
    throwIfRefused('raise_ride_fare', data);
    const r = data as { fare_cup: number; raise_pct: number; raise_cup: number; offers_notified: number };
    return { fareCup: r.fare_cup, raisePct: r.raise_pct, raiseCup: r.raise_cup, offersNotified: r.offers_notified };
  },

  /** The feature flag and its steps. Off when the keys cannot be read, so the card stays hidden. */
  async getConfig(): Promise<FareRaiseConfig & { enabled: boolean }> {
    const { data, error } = await getSupabaseClient()
      .from('platform_config')
      .select('key, value')
      .in('key', [...CONFIG_KEYS]);
    if (error || !data) return { ...DEFAULT_FARE_RAISE_CONFIG, enabled: false };
    const map = new Map((data as { key: string; value: unknown }[]).map((row) => [row.key, row.value]));
    const flag = map.get('fare_raise_enabled');
    const steps = map.get('fare_raise_steps_pct');
    return {
      // jsonb comes back as a JS boolean or, if seeded as a string, as "true".
      enabled: flag === true || flag === 'true',
      stepsPct: Array.isArray(steps) && steps.every((s) => typeof s === 'number') ? (steps as number[]) : DEFAULT_FARE_RAISE_CONFIG.stepsPct,
      maxPct: num(map.get('fare_raise_max_pct'), DEFAULT_FARE_RAISE_CONFIG.maxPct),
      afterS: num(map.get('fare_raise_after_s'), DEFAULT_FARE_RAISE_CONFIG.afterS),
      minIntervalS: num(map.get('fare_raise_min_interval_s'), DEFAULT_FARE_RAISE_CONFIG.minIntervalS),
    };
  },

  /** Support: the raises of a ride (admin_ride_fare_raises). null when the RPC is missing. */
  async getRaises(rideId: string): Promise<RideFareRaises | null> {
    const { data, error } = await getSupabaseClient().rpc('admin_ride_fare_raises', { p_ride_id: rideId });
    if (error) {
      if (isMissingRpc(error)) return null;
      throw error;
    }
    return (data as RideFareRaises | null) ?? null;
  },
};
```

In `packages/api/src/index.ts`, after the `rideAssistService` export line:

```ts
export { fareRaiseService, FARE_RAISE_UNAVAILABLE } from './services/fare-raise.service';
export type { FareRaiseResult, RideFareRaises, FareRaiseRow } from './services/fare-raise.service';
```

- [ ] **Step 5: Run it to see it pass**

Run: `pnpm --filter @tricigo/api exec vitest run src/services/__tests__/fare-raise.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 6: Commit**

```bash
git add packages/types/src/ride.ts packages/api/src/services/fare-raise.service.ts packages/api/src/services/__tests__/fare-raise.test.ts packages/api/src/index.ts
git commit -m "feat(api): fare raise service (TG-34)"
```

### Task 13: Copy (es, en, pt)

**Files:**
- Modify: `packages/i18n/src/locales/{es,en,pt}/rider.json` (`home` section, after `support_proposal_body`)
- Modify: `packages/i18n/src/locales/{es,en,pt}/web.json` (`track` section)
- Modify: `packages/i18n/src/locales/{es,en,pt}/driver.json` (`home` section, after `offer_expired`)
- Modify: `packages/i18n/src/locales/{es,en,pt}/admin.json` (`ride_assist` and `platform_config` sections)

- [ ] **Step 1: Rider and web keys**

`rider.json` `home` and `web.json` `track` get the same keys (es shown; en and pt in the tables below):

```json
"fare_raise_title": "No encontramos un conductor cerca todavía",
"fare_raise_body": "Si subes tu oferta, más conductores pueden aceptar, también de más lejos.",
"fare_raise_option": "+{{pct}} % · +{{amount}}",
"fare_raise_done": "Subiste tu oferta a {{price}}. Ya les avisamos a los conductores.",
"fare_raise_maxed": "Ya subiste tu oferta al máximo (+{{pct}} %).",
"fare_raise_error_fare_changed": "El precio cambió. Revisa el nuevo precio y vuelve a intentarlo.",
"fare_raise_error_rider_balance_too_low": "Tu saldo de TriciCoin no alcanza para ese precio.",
"fare_raise_error_too_soon": "Espera unos segundos para volver a subir tu oferta.",
"fare_raise_error_generic": "No pudimos subir tu oferta. Inténtalo de nuevo."
```

| key | en | pt |
|---|---|---|
| fare_raise_title | We haven't found a driver nearby yet | Ainda não encontramos um motorista perto |
| fare_raise_body | If you raise your offer, more drivers can accept, including ones farther away. | Se você aumentar sua oferta, mais motoristas podem aceitar, inclusive de mais longe. |
| fare_raise_option | +{{pct}} % · +{{amount}} | +{{pct}} % · +{{amount}} |
| fare_raise_done | You raised your offer to {{price}}. We've told the drivers. | Você aumentou sua oferta para {{price}}. Já avisamos os motoristas. |
| fare_raise_maxed | You've already raised your offer to the maximum (+{{pct}} %). | Você já aumentou sua oferta ao máximo (+{{pct}} %). |
| fare_raise_error_fare_changed | The price changed. Check the new price and try again. | O preço mudou. Confira o novo preço e tente de novo. |
| fare_raise_error_rider_balance_too_low | Your TriciCoin balance doesn't cover that price. | Seu saldo de TriciCoin não cobre esse preço. |
| fare_raise_error_too_soon | Wait a few seconds before raising your offer again. | Espere alguns segundos para aumentar sua oferta de novo. |
| fare_raise_error_generic | We couldn't raise your offer. Try again. | Não conseguimos aumentar sua oferta. Tente de novo. |

- [ ] **Step 2: Driver key**

`driver.json` `home`: es `"offer_raised_label": "+{{amount}} del pasajero"`, en `"+{{amount}} from the rider"`, pt `"+{{amount}} do passageiro"`.

- [ ] **Step 3: Admin keys**

`admin.json` `ride_assist`: es `"fare_raise_card": "Oferta del pasajero"`, `"fare_raise_none": "El pasajero no subió su oferta."`, `"fare_raise_total": "Subió la oferta +{{pct}} % ({{price}})"`, `"fare_raise_row": "+{{step}} % · {{before}} → {{after}} · {{offers}} ofertas"`. en: "Rider's offer", "The rider didn't raise the offer.", "Raised the offer +{{pct}} % ({{price}})", "+{{step}} % · {{before}} → {{after}} · {{offers}} offers". pt: "Oferta do passageiro", "O passageiro não aumentou a oferta.", "Aumentou a oferta +{{pct}} % ({{price}})", "+{{step}} % · {{before}} → {{after}} · {{offers}} ofertas".

`admin.json` `platform_config`, one label and one `_help` per key (es; en and pt translate the same text):

| key | label | help |
|---|---|---|
| fare_raise_enabled | Subir la oferta | Permite que el pasajero suba su oferta cuando nadie aceptó la primera ronda (TG-34). |
| fare_raise_after_s | Espera para subir la oferta (segundos) | Segundos de búsqueda antes de mostrar la opción (por defecto 45). |
| fare_raise_steps_pct | Pasos de la subida (%) | Lista de porcentajes que ve el pasajero, por ejemplo [10, 20, 30]. |
| fare_raise_max_pct | Subida máxima (%) | Tope de la suma de subidas de un viaje (por defecto 50). |
| fare_raise_min_interval_s | Tiempo entre subidas (segundos) | Segundos entre una subida y la siguiente (por defecto 30). |

- [ ] **Step 4: Check the guards on copy**

Run: `pnpm --filter @tricigo/utils exec vitest run src/__tests__/copyTuteo.test.ts`
Expected: PASS (no voseo).

- [ ] **Step 5: Commit**

```bash
git add packages/i18n/src/locales
git commit -m "feat(i18n): fare raise copy (TG-34)"
```

### Task 14: Rider card in the app

**Files:**
- Create: `apps/client/src/components/FareRaiseCard.tsx`
- Modify: `apps/client/app/(tabs)/index.tsx` (`SearchingView`: imports near line 86; render after the `ServiceProposalCard` block, line ~5703)

- [ ] **Step 1: Write the card**

```tsx
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { AppError, fareRaiseService, serverNowMs } from '@tricigo/api';
import {
  DEFAULT_FARE_RAISE_CONFIG,
  fareRaiseCardState,
  fareRaiseEligible,
  fareRaiseOptions,
  formatCUP,
  type FareRaiseConfig,
} from '@tricigo/utils';
import type { Ride } from '@tricigo/types';

interface FareRaiseCardProps {
  ride: Ride;
  /** Re-reads the ride so the new price shows at once, not at the next 3 s poll. */
  onRaised: () => void;
}

const KNOWN_ERRORS = new Set(['fare_changed', 'rider_balance_too_low', 'too_soon']);

/**
 * "Sube tu oferta" (TG-34, 00708). From 45 s of searching, the rider raises the fare by a step;
 * every driver who had the offer gets it again at the new price.
 */
export function FareRaiseCard({ ride, onRaised }: FareRaiseCardProps) {
  const { t } = useTranslation('rider');
  const [config, setConfig] = useState<(FareRaiseConfig & { enabled: boolean }) | null>(null);
  const [now, setNow] = useState(() => serverNowMs());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void fareRaiseService.getConfig().then((c) => alive && setConfig(c));
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const id = setInterval(() => setNow(serverNowMs()), 1_000);
    return () => clearInterval(id);
  }, []);

  if (!config) return null;
  const raisePct = ride.fare_raise_pct ?? 0;
  const raiseCup = ride.fare_raise_cup ?? 0;
  const state = fareRaiseCardState(
    {
      enabled: config.enabled,
      status: ride.status,
      hasDriver: !!ride.driver_id,
      eligible: fareRaiseEligible(ride),
      startedAtMs: Math.max(Date.parse(ride.created_at), ride.scheduled_at ? Date.parse(ride.scheduled_at) : 0),
      raisedAtMs: ride.fare_raised_at ? Date.parse(ride.fare_raised_at) : null,
      raisePct,
      nowMs: now,
    },
    config ?? DEFAULT_FARE_RAISE_CONFIG,
  );
  if (state === 'hidden') return null;

  const options = fareRaiseOptions({ fareCup: ride.estimated_fare_cup, raisePct, raiseCup }, config);

  const onRaise = async (stepPct: number) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fareRaiseService.raise(ride.id, stepPct, ride.estimated_fare_cup);
      setNotice(t('home.fare_raise_done', { price: formatCUP(res.fareCup) }));
      onRaised();
    } catch (err) {
      const code = err instanceof AppError ? err.code : '';
      if (code === 'not_searching') return; // a driver took it: the ride poll moves the screen on
      if (code === 'fare_changed') onRaised();
      setNotice(t(KNOWN_ERRORS.has(code) ? `home.fare_raise_error_${code}` : 'home.fare_raise_error_generic'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View className="w-full px-8 mb-4">
      <View className="rounded-2xl border border-primary-500 bg-primary-500/[0.08] p-4">
        <Text variant="body" className="font-bold mb-1">{t('home.fare_raise_title')}</Text>
        {state === 'maxed' ? (
          <Text variant="bodySmall" color="secondary">{t('home.fare_raise_maxed', { pct: config.maxPct })}</Text>
        ) : (
          <>
            <Text variant="bodySmall" color="secondary" className="mb-3">{t('home.fare_raise_body')}</Text>
            {state === 'options' && (
              <View className="gap-2">
                {options.map((o) => (
                  <Button
                    key={o.stepPct}
                    title={t('home.fare_raise_option', { pct: o.stepPct, amount: formatCUP(o.addCup) })}
                    variant="secondary"
                    size="md"
                    fullWidth
                    disabled={busy}
                    onPress={() => void onRaise(o.stepPct)}
                  />
                ))}
              </View>
            )}
          </>
        )}
        {notice && (
          <Text variant="caption" color="tertiary" className="mt-3 text-center">{notice}</Text>
        )}
      </View>
    </View>
  );
}
```

`serverNowMs` and `AppError` are exported by `@tricigo/api` (check with `git grep -n "serverNowMs\|export { AppError" packages/api/src/index.ts`; if `AppError` is exported from `@tricigo/api/errors` instead, import it from there). `bg-primary-500/[0.08]` is the bracket form `CLAUDE.md` requires for opacities off the 5-step scale. Check the copy contrast against the tinted surface with the ui-ux skill before shipping.

- [ ] **Step 2: Mount it**

In `apps/client/app/(tabs)/index.tsx`, add the import after line 88:

```ts
import { FareRaiseCard } from '@/components/FareRaiseCard';
```

Right after the `{proposal && ( ... )}` block inside `{!acceptedDriver ? ( <> ...` (line ~5703), add:

```tsx
          {activeRide && (
            <FareRaiseCard
              ride={activeRide}
              onRaised={() => {
                if (!customerId) return;
                void rideService.getActiveRide(customerId).then((fresh) => {
                  if (fresh?.status === 'searching') useRideStore.getState().updateRideFromRealtime(fresh);
                }).catch(() => {});
              }}
            />
          )}
```

- [ ] **Step 3: Types and tests**

Run: `pnpm --filter @tricigo/client exec tsc --noEmit -p tsconfig.json` → exit 0.
Run: `pnpm --filter @tricigo/client test` → exit 0.

- [ ] **Step 4: Commit**

```bash
git add apps/client/src/components/FareRaiseCard.tsx "apps/client/app/(tabs)/index.tsx"
git commit -m "feat(client): rider raises the offer while searching (TG-34)"
```

### Task 15: Rider card on the web

**Files:**
- Create: `apps/web/src/app/track/[id]/FareRaiseCard.tsx`
- Modify: `apps/web/src/app/track/[id]/page.tsx` (import near line 21; render after the `SupportHelpCard` block, line ~996)

- [ ] **Step 1: Write the card**

```tsx
'use client';

// "Sube tu oferta" (TG-34, 00708), the web side of the rider app's FareRaiseCard.

import { useEffect, useState } from 'react';
import { useTranslation } from '@tricigo/i18n';
import { AppError, fareRaiseService, serverNowMs } from '@tricigo/api';
import { fareRaiseCardState, fareRaiseEligible, fareRaiseOptions, formatCUP, type FareRaiseConfig } from '@tricigo/utils';
import type { Ride } from '@tricigo/types';

interface Props {
  ride: Ride;
  onRaised: () => void;
}

const KNOWN_ERRORS = new Set(['fare_changed', 'rider_balance_too_low', 'too_soon']);

export function FareRaiseCard({ ride, onRaised }: Props) {
  const { t } = useTranslation('web');
  const [config, setConfig] = useState<(FareRaiseConfig & { enabled: boolean }) | null>(null);
  const [now, setNow] = useState(() => serverNowMs());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void fareRaiseService.getConfig().then((c) => alive && setConfig(c));
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    const id = setInterval(() => setNow(serverNowMs()), 1_000);
    return () => clearInterval(id);
  }, []);

  if (!config) return null;
  const raisePct = ride.fare_raise_pct ?? 0;
  const raiseCup = ride.fare_raise_cup ?? 0;
  const state = fareRaiseCardState({
    enabled: config.enabled,
    status: ride.status,
    hasDriver: !!ride.driver_id,
    eligible: fareRaiseEligible(ride),
    startedAtMs: Math.max(Date.parse(ride.created_at), ride.scheduled_at ? Date.parse(ride.scheduled_at) : 0),
    raisedAtMs: ride.fare_raised_at ? Date.parse(ride.fare_raised_at) : null,
    raisePct,
    nowMs: now,
  }, config);
  if (state === 'hidden') return null;
  const options = fareRaiseOptions({ fareCup: ride.estimated_fare_cup, raisePct, raiseCup }, config);

  const onRaise = async (stepPct: number) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fareRaiseService.raise(ride.id, stepPct, ride.estimated_fare_cup);
      setNotice(t('track.fare_raise_done', { price: formatCUP(res.fareCup) }));
      onRaised();
    } catch (err) {
      const code = err instanceof AppError ? err.code : '';
      if (code === 'not_searching') return;
      if (code === 'fare_changed') onRaised();
      setNotice(t(KNOWN_ERRORS.has(code) ? `track.fare_raise_error_${code}` : 'track.fare_raise_error_generic'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="track-card" style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem',
      border: '1px solid var(--primary, #FF4D00)', background: 'rgba(255,77,0,0.08)' }}>
      <span style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-primary)' }}>{t('track.fare_raise_title')}</span>
      {state === 'maxed' ? (
        <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{t('track.fare_raise_maxed', { pct: config.maxPct })}</span>
      ) : (
        <>
          <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{t('track.fare_raise_body')}</span>
          {state === 'options' && options.map((o) => (
            <button key={o.stepPct} type="button" className="btn-secondary" disabled={busy} onClick={() => void onRaise(o.stepPct)}>
              {t('track.fare_raise_option', { pct: o.stepPct, amount: formatCUP(o.addCup) })}
            </button>
          ))}
        </>
      )}
      {notice && <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{notice}</span>}
    </div>
  );
}
```

Check that `btn-secondary` exists in `apps/web/src/app/track/[id]/track.css` or the global CSS (`git grep -n "btn-secondary" apps/web/src`); if not, use the class the "Cambiar a Moto" button above the `SupportHelpCard` uses (`page.tsx`, line ~970).

- [ ] **Step 2: Mount it**

In `apps/web/src/app/track/[id]/page.tsx`, after `import { SupportHelpCard } from './SupportHelpCard';`:

```ts
import { FareRaiseCard } from './FareRaiseCard';
```

After the `SupportHelpCard` block (closing `)}` at line ~996):

```tsx
          {ride.status === 'searching' && userId === ride.customer_id && (
            <FareRaiseCard ride={ride} onRaised={fetchRide} />
          )}
```

- [ ] **Step 3: Build check**

Run: `pnpm --filter @tricigo/web exec tsc --noEmit -p tsconfig.json` → exit 0.
Run: `pnpm lint --filter @tricigo/web` → no new errors.

- [ ] **Step 4: Commit**

```bash
git add "apps/web/src/app/track/[id]/FareRaiseCard.tsx" "apps/web/src/app/track/[id]/page.tsx"
git commit -m "feat(web): rider raises the offer on the tracking page (TG-34)"
```

### Task 16: Driver sees the raise and gets a dismissed ride back

**Files:**
- Modify: `apps/driver/src/utils/incomingOffer.ts` (signature and rule)
- Modify: `apps/driver/src/utils/__tests__/incomingOffer.test.ts`
- Modify: `apps/driver/src/stores/ride.store.ts` (`dismissedRequestIds` → fare-aware)
- Modify: `apps/driver/src/components/IncomingRideCard.tsx` (label after the surge badge, line ~453)

- [ ] **Step 1: Update the tests first**

In `incomingOffer.test.ts`, the third argument becomes `null` (not dismissed) or `{ fareCup }` (dismissed at that fare), and a fifth argument is the incoming fare. Replace every `false` third argument with `null` and every `true` with `{ fareCup: 2900 }`, append `, 2900` as fifth argument to every call, and add:

```ts
  it('brings a dismissed ride back when the rider raised the fare (00708)', () => {
    expect(decideIncomingOffer(at(60), null, { fareCup: 2900 }, NOW, 3190)).toBe('add');
  });

  it('keeps the dismissal for the same or a lower fare, or an unknown one', () => {
    expect(decideIncomingOffer(at(60), null, { fareCup: 2900 }, NOW, 2900)).toBe('ignore');
    expect(decideIncomingOffer(at(60), null, { fareCup: 2900 }, NOW, 2500)).toBe('ignore');
    expect(decideIncomingOffer(at(60), null, { fareCup: 2900 }, NOW, null)).toBe('ignore');
    expect(decideIncomingOffer(at(60), null, { fareCup: null }, NOW, 3190)).toBe('ignore');
  });
```

Run: `pnpm --filter @tricigo/driver exec vitest run src/utils/__tests__/incomingOffer.test.ts` → FAIL (type and value mismatches).

- [ ] **Step 2: Change the rule**

In `incomingOffer.ts`, replace the doc paragraph that starts "A refusal ("No me sirve") holds for the session" with:

```ts
 * A refusal ("No me sirve") holds for the session at the fare the driver refused: the normal
 * re-offer re-arms a refused offer every few minutes with a later expiry too, and that must not
 * bring the card back. It comes back only when the rider raised the fare above that (00708). For a
 * driver who refused it, support assigns the ride directly. A missing or unreadable expiry never
 * counts as later, so the cached copy holds.
```

Add the type and change the function:

```ts
/** The fare a driver refused the offer at; null fareCup when the app did not know it. */
export interface DismissedOffer {
  fareCup: number | null;
}

export function decideIncomingOffer(
  incomingExpiresAt: string | null | undefined,
  cached: CachedOffer | null,
  dismissed: DismissedOffer | null,
  now: number,
  incomingFareCup: number | null,
): IncomingOfferAction {
  if (dismissed) {
    const raised = incomingFareCup !== null && dismissed.fareCup !== null && incomingFareCup > dismissed.fareCup;
    if (!raised) return 'ignore';
  }
  if (!cached) return 'add';
  if (!isLater(incomingExpiresAt, cached.expiresAt)) return 'ignore';
  const cachedMs = expiryMs(cached.expiresAt);
  return cachedMs !== null && cachedMs <= now ? 'add' : 'replace';
}
```

- [ ] **Step 3: Store**

In `ride.store.ts`:
- interface: replace `dismissedRequestIds: string[];` with `/** Rides the driver refused this session, with the fare refused (see dismissRequest). */ dismissedRequests: Record<string, number | null>;`
- initial state: `dismissedRequests: {},`
- in `addRequest`, replace the third argument `s.dismissedRequestIds.includes(ride.id),` with:

```ts
        ride.id in s.dismissedRequests ? { fareCup: s.dismissedRequests[ride.id] ?? null } : null,
```

  and add the fifth argument after `serverNowMs(),`: `ride.estimated_fare_cup ?? null,`
- replace `dismissRequest`:

```ts
  dismissRequest: (rideId) =>
    set((s) => {
      const fare = s.incomingRequests.find((r) => r.id === rideId)?.estimated_fare_cup ?? null;
      // Keep the 50 most recent refusals: offers live 60 s, older ones are irrelevant.
      const entries = [[rideId, fare] as const, ...Object.entries(s.dismissedRequests).filter(([id]) => id !== rideId)];
      return {
        incomingRequests: s.incomingRequests.filter((r) => r.id !== rideId),
        dismissedRequests: Object.fromEntries(entries.slice(0, 50)),
      };
    }),
```

- In `rideStoreOfferEvents.test.ts` (Task 3) change `useDriverRideStore.setState({ incomingRequests: [], dismissedRequestIds: [] })` to `dismissedRequests: {}`, and add:

```ts
  it('reports a dismissed ride again when its fare went up', () => {
    useDriverRideStore.getState().addRequest({ ...ride(60), estimated_fare_cup: 2900 } as never);
    useDriverRideStore.getState().dismissRequest('r1');
    useDriverRideStore.getState().addRequest({ ...ride(120), estimated_fare_cup: 3190 } as never);
    expect(received()).toHaveLength(2);
  });
```

- Find other readers: `git grep -n "dismissedRequestIds" apps/driver` → update each to `dismissedRequests` (`Object.keys(...)` where a list is needed).

- [ ] **Step 4: Label on the card**

In `IncomingRideCard.tsx`, after the surge badge block (`{surgePercent > 0 && ( ... )}`, closing line ~453) and before the closing `</View>` of the fare row:

```tsx
          {(ride.fare_raise_cup ?? 0) > 0 && (
            <View style={{
              paddingHorizontal: 9,
              paddingVertical: 3,
              borderRadius: midnightEmber.radius.pill,
              backgroundColor: midnightEmber.accent[300],
            }}>
              <RNText style={{ ...midnightEmber.text.dataSm, color: midnightEmber.accent[800], fontWeight: '700' }}>
                {t('home.offer_raised_label', { amount: formatCUP(ride.fare_raise_cup ?? 0) })}
              </RNText>
            </View>
          )}
```

- [ ] **Step 5: Run the driver tests and types**

Run: `pnpm --filter @tricigo/driver test` → exit 0 (redirect to a file and read the exit code).
Run: `pnpm --filter @tricigo/driver exec tsc --noEmit -p tsconfig.json` → exit 0.

- [ ] **Step 6: Commit**

```bash
git add apps/driver/src
git commit -m "feat(driver): raised fare label, and a refused ride comes back when the fare goes up (TG-34)"
```

### Task 17: Support panel and config keys

**Files:**
- Create: `apps/admin/src/components/support/AssistFareRaise.tsx`
- Modify: `apps/admin/src/app/rides/[id]/assist/page.tsx` (import near line 33; render before the offers section, line ~313)
- Modify: `apps/admin/src/app/settings/platform-config/page.tsx` (`KNOWN_KEYS`, next to `support_proposal_ttl_s`, line 164)

- [ ] **Step 1: The section**

```tsx
'use client';

import { useEffect, useState } from 'react';
import { useTranslation } from '@tricigo/i18n';
import { fareRaiseService, type RideFareRaises } from '@tricigo/api';
import { formatCUP } from '@tricigo/utils';
import { formatAdminDate } from '@/lib/formatDate';

interface Props {
  rideId: string;
  /** The ride's current fare (raise included). A raise changes it, which refetches the section. */
  fareCup: number;
  className: string;
}

/** "Sube tu oferta" (TG-34, 00708): whether and how much the rider raised. */
export function AssistFareRaise({ rideId, fareCup, className }: Props) {
  const { t } = useTranslation('admin');
  const [data, setData] = useState<RideFareRaises | null>(null);

  useEffect(() => {
    let alive = true;
    fareRaiseService.getRaises(rideId).then((d) => alive && setData(d)).catch(() => alive && setData(null));
    return () => { alive = false; };
  }, [rideId, fareCup]);

  if (!data) return null;
  return (
    <section className={className}>
      <h2 className="mb-3 text-lg font-bold">{t('ride_assist.fare_raise_card')}</h2>
      {data.fare_raise_pct === 0 ? (
        <p className="text-sm text-ink-muted">{t('ride_assist.fare_raise_none')}</p>
      ) : (
        <>
          <p className="mb-2 text-sm font-semibold text-ink">
            {t('ride_assist.fare_raise_total', { pct: data.fare_raise_pct, price: formatCUP(fareCup) })}
          </p>
          <ul className="divide-y divide-line text-sm">
            {data.raises.map((r) => (
              <li key={r.created_at} className="flex flex-wrap items-center gap-2 py-2">
                <span className="text-ink">
                  {t('ride_assist.fare_raise_row', {
                    step: r.step_pct,
                    before: formatCUP(r.fare_before_cup),
                    after: formatCUP(r.fare_after_cup),
                    offers: r.offers_notified,
                  })}
                </span>
                <span className="ml-auto text-xs text-ink-subtle">{formatAdminDate(r.created_at)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
```

- [ ] **Step 2: Mount it**

In `assist/page.tsx`, add `import { AssistFareRaise } from '@/components/support/AssistFareRaise';` after the `AssistServiceChange` import. Before `<section className={`${CARD} mb-6`}>` of the offers card (line ~313):

```tsx
          <AssistFareRaise rideId={ride.id} fareCup={ride.estimated_fare_cup} className={`${CARD} mb-6`} />
```

The page reloads the ride on its own poll, so a raise changes `estimated_fare_cup` and the section refetches; it does not refetch on the page's 1 s clock.

- [ ] **Step 3: Config keys**

In `platform-config/page.tsx` `KNOWN_KEYS`, after `support_proposal_ttl_s`:

```ts
  fare_raise_enabled: { type: 'boolean', helpKey: 'platform_config.fare_raise_enabled_help' },
  fare_raise_after_s: { type: 'number', helpKey: 'platform_config.fare_raise_after_s_help' },
  fare_raise_steps_pct: { type: 'json', helpKey: 'platform_config.fare_raise_steps_pct_help' },
  fare_raise_max_pct: { type: 'number', helpKey: 'platform_config.fare_raise_max_pct_help' },
  fare_raise_min_interval_s: { type: 'number', helpKey: 'platform_config.fare_raise_min_interval_s_help' },
```

Check the allowed `type` values in that file (`git grep -n "type: '" apps/admin/src/app/settings/platform-config/page.tsx | sort -u`); if `'json'` does not exist, use the type an existing array key uses, or `'text'`.

- [ ] **Step 4: Types and lint**

Run: `pnpm --filter @tricigo/admin exec tsc --noEmit -p tsconfig.json` → exit 0.
Run: `pnpm lint --filter @tricigo/admin` → no new errors.

- [ ] **Step 5: Commit**

```bash
git add apps/admin/src
git commit -m "feat(admin): support sees the rider's raise; fare raise config keys (TG-34)"
```

### Task 18: Verify PR 2

- [ ] **Step 1: Everything that CI runs**

```bash
pnpm check-types > /tmp/types.txt 2>&1; echo "types=$?"
pnpm test > /tmp/test.txt 2>&1; echo "test=$?"
pnpm lint > /tmp/lint.txt 2>&1; echo "lint=$?"
pnpm check:migration-grants; echo "grants=$?"
bash supabase/tests/00708/run.sh none; echo "red=$? (must be 1)"
bash supabase/tests/00708/run.sh supabase/migrations/00708_rider_offer_raise.sql; echo "green=$?"
```
Expected: `types=0 test=0 lint=0 grants=0 red=1 green=0`. Read the files, never a piped exit code.

- [ ] **Step 2: Rehearsal in production, rolled back (with Eduardo's OK)**

One `DO` block that carries the migration text, checks its md5 against the file, `EXECUTE`s it, sets `fare_raise_enabled` to true, and as QA Pasajero (`ebdf285e-5016-4a86-9d52-013da2eadb25`) on a ride created by SQL 2 minutes in the past (see `CLAUDE.md` § "Sembrar un viaje de prueba"), with QA Moto online at the pickup: raises 10 %, then checks the ride, the snapshot, `ride_fare_raises`, the re-armed offer and the push queued with the raise title in `net.http_request_queue` (read only `url` and `body`); then ends with `RAISE EXCEPTION` so nothing stays. The `DROP`-free migration should not wait for an approval in MCP; if it does, follow `CLAUDE.md` § "Aplicar migraciones pesadas por MCP".

- [ ] **Step 3: Emulator round (QA accounts)**

With the migration applied in a rehearsal-only way is not possible on a device, so this round runs after the migration is applied with the flag off and turned on only for the test window (Eduardo's OK each time):
1. María (rider demo, logged in on the emulator) requests a moto ride; QA Moto online and far (5 km). At 45 s the card shows; tap +10 %.
2. Expected: the searching screen shows the new price; `rpc_attempt_log` has `raise_ride_fare` `raised`; QA Moto's offer is pending again with the raise title in the push.
3. Open the driver app as a QA driver who refused the offer before the raise: the offer comes back with "+X CUP del pasajero".
4. Accept and complete: `complete_ride_and_pay` charges the raised fare with 15 % commission on it.
5. Turn the flag off again, cancel/clean the test data as in `CLAUDE.md`.

- [ ] **Step 4: Reviews and PR**

1. `pnpm review:areas`; run the zone reviewers it names; then cross-review (`cross-review-tricigo`), mandatory here: money and dispatch. Paste its `Cross-review:` line in the PR. No rebase after the review.
2. Eduardo's OK to push and open the PR (template filled, the rehearsal output, `Migration` section saying 00708 is not applied yet).
3. Order after merge, each with his OK: apply 00708 by MCP (flag stays off) → the merge deploys web and admin → OTA of the rider and driver apps → turn `fare_raise_enabled` on → watch the measurement query (`ride_fare_raises` joined with the ride outcome) and `scripts/sql/offer-funnel.sql` for two weeks.
4. Update `CLAUDE.md` with a short section on the raise (where it lives, the invariant about `pre_waypoints_total`, the three patched functions and their new md5) and the memory note `project_offer_acceptance_tg34`.
