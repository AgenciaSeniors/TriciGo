# Driver "Rechazar" reaches the server and starts the next round (TG-41)

**Goal:** when a driver taps "Rechazar" on an offer, mark the offer `rejected` on the server at
once and, if the ride is left with no open offer, run the next dispatch round right away instead of
waiting for the offer to time out.

**Jira:** TG-41 (from TG-34). **Ships in:** 2.0.0 of the driver app (`version-ano-nuevo`). The
server half works with the apps already installed: they simply never call it.

## The problem, measured on 2026-11-28 (TG-34)

- "Rechazar" only calls `dismissRequest` in the phone (`apps/driver/app/(tabs)/index.tsx`).
  `ride_offers` never had a `rejected` row.
- The refused offer stays `pending` until it expires (`offer_ttl_seconds` = 60), and while any
  offer is pending and live, `retry_dispatch_expired_rides` does not start the next round.
- The second round goes out at a median of 104 s; a rider left without a driver cancels at 75 s.
- 143 refusals in the app in 28 days, at a median of 28 s into the offer.
- Side effect today: after the cooldown the cron re-arms the "expired" offer of a driver who said
  no, and `trg_notify_driver_reoffer` rings him again (the app hides the card, the push still
  sounds).

## What the live dispatch does with each offer state

`dispatch_ride` (body after 00685, md5 `36b69c9e…`/5837, rebuilt from the patches of 00524, 00525,
00630 and 00685 and checked against that md5) inserts an offer for every candidate and, on
conflict, re-arms only a row with `status = 'expired'` whose expiry is older than
`reoffer_cooldown_s`. `rejected`, `accepted` and `superseded` are never touched. So a `rejected`
row is never offered again by a retry, a driver coming online or support's service change.

Two paths re-offer it on purpose: `raise_ride_fare` (00708) back-dates every `pending`, `expired`
and `rejected` offer to `expired` and calls `dispatch_ride`, and support's `admin_offer_ride_to_driver`
(00628) re-arms the offer of the driver it picks. Nothing here changes either; the app shows a
refused ride again only at a higher fare (`decideIncomingOffer`).

## Design

### `public.reject_ride_offer(p_ride_id uuid, p_offer_expires_at timestamptz DEFAULT NULL) RETURNS jsonb` (migration 00711)

- Takes the **ride id**, not the offer id: the app keys offers by ride (`getSearchingRides`, the
  realtime handlers and the store only carry `ride.id`), and `UNIQUE (ride_id, driver_profile_id)`
  makes the pair one offer.
- **Bound to the offer the card showed** (`p_offer_expires_at` = the card's `offer_expires_at`). Every
  re-arm gives the offer a new expiry: a fare raise (00708), support's offer or service change
  (00628), the retry cron past the cooldown. A refusal that reaches the server after one answers
  `offer_changed` and leaves the new offer alone, so a slow network cannot take the raised offer away
  from the driver it was meant for. Within 1 ms is the same offer (the app may lose the microseconds);
  NULL skips the check.
- SECURITY DEFINER, `search_path` set, owner `postgres`. EXECUTE for `authenticated` and
  `service_role` only. Clients have no UPDATE on `ride_offers` (00120), so this is the only way.
- The offer must belong to the caller: `driver_profiles.user_id = auth.uid()` for the offer's
  `driver_profile_id` (a `driver_profiles.id`, not a `users.id`). Anyone else gets `not_found`.
- Answers that change nothing are decided on an unlocked read and take no lock. Otherwise: lock order
  ride → offer (`FOR UPDATE`), the same as `accept_ride_v2` and `dispatch_ride`, and the offer is read
  again, so an accept, an expiry or a re-arm that won the race is seen; an offer gone by then is
  `not_found`.
- Answers (`status`, plus the caller's own `offer_status`; nothing about other drivers), all without
  raising:
  - `rejected`: the offer was `pending` (live or stale) or `expired`; now `rejected`,
    `responded_at = now()`. An expired one is turned too: the driver said no, so no retry rings
    him again.
  - `already_rejected`: a second tap or a retry; nothing changes.
  - `not_open`: already `accepted` or `superseded`; nothing changes.
  - `offer_changed`: see above.
  - `not_found`, `unauthenticated`.
- Next round, only after a `rejected` of a **live** offer (pending, not yet expired), when the ride is
  still `searching`, has been dispatched before (`dispatch_round >= 1` or cargo, as the retry cron),
  is not scheduled for later, and has no other live pending offer. A refused offer past its expiry
  was not blocking the retry cron, which takes the ride anyway; leaving those to the cron also keeps
  the function out of the rows the expiry cron (00120) is locking, and out of a second round right
  behind the cron's. `dispatch_ride` is called from inside the function (it keeps no EXECUTE for
  clients, 00630).
- **A round that offers nobody is undone.** `dispatch_ride` bumps `dispatch_round` and
  `last_dispatched_at` even when it creates no offer, and the rider gets "Seguimos buscando" on
  rounds 2 and 3. Most refusals come at 28 s, inside the 45 s stage-1 radius (00525), where every
  near driver already had the offer, so the round usually finds nobody new. Kept, it would only
  push the retry cron 30 s back (it waits 30 s after `last_dispatched_at`) and send a useless push:
  a regression against just marking the row `rejected`, which alone unblocks the cron. So the call
  runs in a subtransaction, and when `offers_created` is 0 it is rolled back.
- **The round waits at most 500 ms for a lock** (`lock_timeout` inside the subtransaction; half of
  production's 1 s `deadlock_timeout`). The KPI triggers of `ride_offers` (00412) lock
  `driver_profiles` rows: the refusal holds its own driver's row, and the round needs the rows of the
  drivers it offers to, which another driver's accept or the expiry cron may hold while waiting for
  the refusal's. Without the timeout the deadlock detector could abort the other side (an accept);
  with it, the round gives up first, the refusal stands and the retry cron runs the round.
- A dispatch error never undoes the rejection: the call's row says `next_round = 'failed'`, with
  `dispatch_sqlstate` and `dispatch_error`, and the cron retries.
- Every call leaves exactly one `rpc_attempt_log` row, also when the round fails (`rpc_name = 'reject_ride_offer'`, target = ride),
  with the offer, its previous status, the seconds it had left, both expiries and the next-round
  result (`offered` | `nothing_new` | `failed` | `not_needed`).
- Self-checks in the migration: SECURITY DEFINER, no EXECUTE for `anon`, the owner can execute
  `dispatch_ride`, clients still cannot, and the live `dispatch_ride` re-arms only `expired` rows (no
  `'rejected'` literal in it). A CRLF paste is rewritten without `\r`.

### App and API

- `rideOfferService.reject(rideId, seenExpiresAt)` in `packages/api`: calls the RPC and returns the
  server's `status`; `PGRST202` (function not applied yet) returns `'unavailable'`; any other error
  throws.
- Driver app: the card passes `handleReject` the `offer_expires_at` of the offer it rendered
  (`onReject(rideId, offer_expires_at)`); `rejectOfferInBackground` closes the card (`dismissRequest`,
  as today), then fires the call without awaiting it (`apps/driver/src/utils/rejectOffer.ts`); a
  failure is only logged. The expiry is never read back from the store at tap time (code review
  R1): a stale callback would send a re-armed offer's expiry, and a repeated tap after the card
  closed would send NULL, which compares nothing. Without an expiry the card closes and no refusal
  is sent. The `driver_ride_rejected` validation event stays in the card.
- `scripts/sql/offer-funnel.sql`: a `rejected` row counts as "rechazada en la app" too.

## Tests

- Rehearsal `supabase/tests/00711/` with the real `dispatch_ride` body and the two KPI triggers of
  00412 (md5-checked), and a stub `find_best_drivers` that honours the radius: RED without the
  migration, GREEN applied twice, a CRLF copy, and negative tests of the self-checks. Cases: owner
  only, the answer says nothing about other drivers, idempotent second tap, expired and stale
  offers (rejected, no round), accepted and superseded offers (no lock taken), last-live-offer
  triggers a round, another open offer does not, stage-1 round with nobody new is undone (round,
  `last_dispatched_at`, rider push), a new driver gets an offer, the rejected driver is never
  re-armed by a later dispatch, the 00708 raise step re-arms it, a refusal after a re-arm answers
  `offer_changed`, an expiry rounded to the millisecond is the same offer, a dispatch error keeps the
  rejection, grants. Races with parallel sessions: a refusal against an accept of the same ride (R1),
  two refusals of the last two offers (R2), and a refusal whose round needs a row another driver's
  accept holds (R3, the deadlock).
- vitest: the service (`packages/api`) and `rejectOfferInBackground` (`apps/driver`), also with the
  real store: a tap repeated after the card closed and a callback from before a re-arm both send
  the card's expiry, never NULL or the new one. The card's one-line call and `index.tsx` have no
  test: the driver app has no React Native renderer.

## Out of scope (to decide)

- When every stage-1 driver has said no, opening the wide radius at once instead of waiting for
  the 45 s mark. It changes `dispatch_ride` and is a dispatch-policy call for Eduardo.
- Rider app and web: unchanged; the rider sees new offers as today.

## Rollout (each step Eduardo's OK)

1. Cross-review, merge.
2. Apply 00711 (no data, one function; rehearse first in prod in a rolled-back block).
3. The 2.0.0 driver build (or an OTA of the 1.x runtime) calls it. Until then nothing changes.
4. Watch: `SELECT outcome, metadata->>'next_round', count(*) FROM rpc_attempt_log WHERE rpc_name =
   'reject_ride_offer' GROUP BY 1, 2;` and the second-round delay in `offer-funnel.sql`. An
   `offer_changed` share far above a few percent would mean the app sends the expiry in another
   format: check it in the emulator before turning anything on.
