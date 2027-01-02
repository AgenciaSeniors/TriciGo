# A session the server rejects gets refreshed

## Goal

When PostgREST rejects the user's access token (HTTP 401), the app refreshes the session instead
of sending the same dead token until someone signs it out by hand.

## What happened (2026-11-26/27, driver on iOS 1.8.1)

- At 22:43 UTC on 2026-11-26 the phone's clock read 2026-12-31 (35 days ahead): its app wrote
  `last_heartbeat_at = 2026-12-31T22:43:14.857Z` through PostgREST. One minute later (22:44:08) the
  session was refreshed.
- `anchorSessionExpiry` (`packages/api/src/clockSafeAuth.ts`, #1181) stores `expires_at` as the
  phone's now + `expires_in`, so the app saved an expiry at the end of December.
- The phone clock went back to the right date. auth-js compares that `expires_at` with
  `Date.now()`, so it never refreshed again. The token expired on the server around 00:44 UTC, and
  from 01:08 UTC every request with it got 401: 2,087 in one day, same `session_id` and `iat`
  (edge logs). No `/auth/v1/token` call after 22:44:08 (auth logs). The driver could not go online
  and saw a balance of 0 (the wallet read failed); the wallet holds 1,000 CUP.
- No other account sent one token for more than 3 hours with 401s that day: the others get a new
  token within minutes.

#1181's anchoring is still right for a clock that stays wrong (it stopped the refresh loop of
2026-11-01). What it cannot handle is a clock that changes after a refresh. The server's 401 is
the one signal that does not depend on any clock.

## Acceptance

1. A 401 from `/rest/v1/` to a request that carried a user token (the `Authorization` bearer is a
   JWT and differs from the `apikey` header) starts `supabase.auth.refreshSession()`.
2. At most one refresh at a time, and at most one per 30 s. The 30 s compare
   `Math.abs(now - last)`, so a clock that jumps back does not block refreshes for weeks.
3. Not for: 401s to requests with only the publishable key (anon), `/auth/v1/*` (GoTrue's own
   calls, including the refresh itself), `/functions/v1/*` and `/storage/v1/*` (they answer 401
   for their own reasons), and any other status.
4. The request that got the 401 is not retried: it fails as today, and the next one carries the
   new token. The apps already retry or poll.
5. If the refresh fails because the session is dead (revoked refresh token), auth-js deletes the
   session and fires SIGNED_OUT, and the app goes to the login screen. Today it stays stuck. A
   429 on the refresh is already a retryable error (#1181) and keeps the session.
6. Only the client that `getSupabaseClient()` builds gets the hook (the mobile apps and the web).
   The admin panel's own clients are untouched.

## Files

- `packages/api/src/sessionRecovery.ts` (new): `isRejectedUserToken(url, init, status)` and
  `makeSessionRecovery(refresh, now?)`, the throttled single-flight trigger.
- `packages/api/src/timeoutFetch.ts`: `makeTimeoutFetch({ onUserTokenRejected })`, called after
  the response arrives. The callback is optional, so the admin's server client keeps calling
  `makeTimeoutFetch()` as today.
- `packages/api/src/client.ts`: `getSupabaseClient()` passes a callback that runs
  `clientInstance.auth.refreshSession()` through `makeSessionRecovery`.
- `packages/api/src/__tests__/session-recovery.test.ts` (new): unit tests of the two functions.
- `packages/api/src/__tests__/clock-skew-session.test.ts`: the real scenario with the REAL
  GoTrueClient (auth-js 2.99.1) through this package's client: refresh with the phone 35 days
  ahead, clock goes back, the server answers 401 to the expired token, the next request carries a
  new one.
- `CLAUDE.md`: a short note next to the clock-skew notes.

## Risks

- A burst of 401s (many screens at once) must not become a burst of refreshes: single flight and
  the 30 s window.
- The refresh request goes through the same fetch; it is under `/auth/v1/`, so it never triggers
  itself.
- Calling `refreshSession()` from a fetch callback: PostgREST requests are not made inside
  auth-js's lock (fetchWithAuth reads the session, then fetches), so there is no re-entrancy.
- A user whose refresh token is dead is signed out on the first 401 instead of staying stuck.
  That is the intended change.
- Delivery: JavaScript only. Apps by OTA (runtime 1.8.1), web on merge. No migration.

## Validation

- The new test in `clock-skew-session.test.ts` fails on master (no refresh after the 401, the
  second request still gets 401) and passes with the change.
- `pnpm --filter @tricigo/api test`, `pnpm check-types`, `pnpm lint`.

## Verification commands for the reviewer

```bash
sed -n 1,110p packages/api/src/clockSafeAuth.ts
cat packages/api/src/timeoutFetch.ts
sed -n 250,290p packages/api/src/client.ts
grep -n "_sessionResponse" -A10 node_modules/@supabase/auth-js/dist/main/lib/fetch.js
grep -n "const fetchWithAuth\|async _getAccessToken" -A8 node_modules/@supabase/supabase-js/dist/index.cjs
pnpm --filter @tricigo/api exec vitest run src/__tests__/clock-skew-session.test.ts src/__tests__/clock-safe-auth.test.ts
```

## Plan review

Work id `stale-session-401-plan`, round 1: APROVADO, no blockers or reservations. Codex ran probes
with the real client and auth-js 2.99.1 over a fake transport: the +35-day anchored expiry survives
the clock going back and the 401s reuse the token; an explicit `refreshSession()` gets a new token
despite the stored future expiry; a revoked refresh token deletes the session and fires
SIGNED_OUT; a transport error during the refresh keeps the session. It left for outside the
sandbox the Vitest suites, typecheck and lint, and asked the code review to show the red/green of
the clock rollback, the single flight, the 30 s window and the endpoint and token exclusions.
