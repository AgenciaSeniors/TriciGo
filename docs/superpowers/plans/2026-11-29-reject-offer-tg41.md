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

`raise_ride_fare` (00708) does re-offer it on purpose: it back-dates every `pending`, `expired`
and `rejected` offer to `expired` and calls `dispatch_ride`. Nothing here changes that; the app
already shows a refused ride again only at a higher fare (`decideIncomingOffer`).

## Design

### `public.reject_ride_offer(p_ride_id uuid) RETURNS jsonb` (migration 00711)

- Takes the **ride id**, not the offer id: the app keys offers by ride (`getSearchingRides`, the
  realtime handlers and the store only carry `ride.id`), and `UNIQUE (ride_id, driver_profile_id)`
  makes the pair one offer.
- SECURITY DEFINER, `search_path` set, owner `postgres`. EXECUTE for `authenticated` and
  `service_role` only. Clients have no UPDATE on `ride_offers` (00120), so this is the only way.
- The offer must belong to the caller: `driver_profiles.user_id = auth.uid()` for the offer's
  `driver_profile_id` (a `driver_profiles.id`, not a `users.id`). Anyone else gets `not_found`.
- Lock order ride → offer (`FOR UPDATE`), the same as `accept_ride_v2` and `dispatch_ride`. The
  offer is read again after the ride lock, so an accept or an expiry that won the race is seen.
- Answers (`status`), all without raising:
  - `rejected`: the offer was `pending` (live or stale) or `expired`; now `rejected`,
    `responded_at = now()`. An expired one is turned too: the driver said no, so no retry rings
    him again.
  - `already_rejected`: a second tap or a retry; nothing changes.
  - `not_open` (+ `offer_status`): already `accepted` or `superseded`; nothing changes.
  - `not_found`, `unauthenticated`.
- Next round, only after a `rejected`, when the ride is still `searching`, has been dispatched
  before (`dispatch_round >= 1` or cargo, as the retry cron), is not scheduled for later, and has no
  `pending` offer with `expires_at > now()` left. `dispatch_ride` is called from inside the
  function (it keeps no EXECUTE for clients, 00630).
- **A round that offers nobody is undone.** `dispatch_ride` bumps `dispatch_round` and
  `last_dispatched_at` even when it creates no offer, and the rider gets "Seguimos buscando" on
  rounds 2 and 3. Most refusals come at 28 s, inside the 45 s stage-1 radius (00525), where every
  near driver already had the offer, so the round usually finds nobody new. Kept, it would only
  push the retry cron 30 s back (it waits 30 s after `last_dispatched_at`) and send a useless push:
  a regression against just marking the row `rejected`, which alone unblocks the cron. So the call
  runs in a subtransaction, and when `offers_created` is 0 it is rolled back: ride, round and push
  stay as they were and the cron picks the ride up at its next tick. Answer: `next_round` =
  `offered` | `nothing_new` | `failed` | `not_needed`.
- A dispatch error never undoes the rejection: it is logged (`dispatch_failed`) and the cron
  retries.
- Every call leaves one `rpc_attempt_log` row (`rpc_name = 'reject_ride_offer'`, target = ride),
  with the offer, its previous status, the seconds it had left and the next-round result.
- Self-checks in the migration: SECURITY DEFINER, no EXECUTE for `anon`, the owner can execute
  `dispatch_ride`, clients still cannot, and the live `dispatch_ride` re-arms only `expired` rows.
  A CRLF paste is rewritten without `\r`.

### App and API

- `rideService.rejectRideOffer(rideId)` in `packages/api`: calls the RPC and returns the server's
  `status`; `PGRST202` (function not applied yet) returns `'unavailable'`; any other error throws.
- Driver app: `handleReject` closes the card first (`dismissRequest`, as today), then fires the
  call without awaiting it (`rejectOfferInBackground`, `apps/driver/src/utils/rejectOffer.ts`); a
  failure is only logged. The `driver_ride_rejected` validation event stays in the card.
- `scripts/sql/offer-funnel.sql`: a `rejected` row counts as "rechazada en la app" too.

## Tests

- Rehearsal `supabase/tests/00711/` with the real `dispatch_ride` body (md5-checked) and a stub
  `find_best_drivers` that honours the radius: RED without the migration, GREEN applied twice, a
  CRLF copy, and negative tests of the self-checks. Cases: owner only, idempotent second tap,
  expired and accepted offers, last-open-offer triggers a round, another open offer does not,
  stage-1 round with nobody new is undone (round, `last_dispatched_at`, rider push), a new driver
  gets an offer, the rejected driver is never re-armed by a later dispatch, the 00708 raise step
  re-arms it, a dispatch error keeps the rejection, grants.
- vitest: the service (`packages/api`) and `rejectOfferInBackground` (`apps/driver`).

## Out of scope (to decide)

- When every stage-1 driver has said no, opening the wide radius at once instead of waiting for
  the 45 s mark. It changes `dispatch_ride` and is a dispatch-policy call for Eduardo.
- Rider app and web: unchanged; the rider sees new offers as today.

## Rollout (each step Eduardo's OK)

1. Cross-review, merge.
2. Apply 00711 (no data, one function; rehearse first in prod in a rolled-back block).
3. The 2.0.0 driver build (or an OTA of the 1.x runtime) calls it. Until then nothing changes.
4. Watch: `SELECT outcome, metadata->>'next_round', count(*) FROM rpc_attempt_log WHERE rpc_name =
   'reject_ride_offer' GROUP BY 1, 2;` and the second-round delay in `offer-funnel.sql`.
