# TG-65: find another driver when the assigned driver cancels before pickup

Date: 2026-12-12. Author: Codex. Status: proposed plan only.

Eduardo decided on 2026-12-05 that a driver's cancellation before pickup should return the same
ride to the search. On 2026-12-12 he requested this plan, a review by Claude as the opposite model,
and his approval before implementation. No implementation, migration application, deployment,
commit or PR is authorized by this document.

## Current behavior and desired behavior

`cancel_ride(uuid,text)` currently locks the ride, checks the caller, evaluates the driver's
cancellation under the lock, and writes `status = 'canceled'`. `driver_cancel_ride` delegates to
that function after validating the reason, optional note and expected consequence. Migration
00726 adds the cancellation record and pause of offers, while preserving the rating rules.

The passenger loses the active ride and has to request another. The mobile store also explicitly
rejects backward transitions at `apps/client/src/stores/ride.store.ts:450`: simply changing the
server to return `searching` would leave the passenger looking at the previous driver. The
running passenger poll is in `hooks/rideWatcher.ts`; `subscribeToRide` is a documented no-op.

For a driver cancellation from exactly `accepted`, `driver_en_route` or `arrived_at_pickup`
with a recognized reason eligible for redispatch under P1-A below:

- Keep the same ride ID, passenger, route, service, price, estimate snapshot and scheduled time.
- Atomically remove the driver and return the ride to `searching`. Persist an exclusion for that
  driver on that ride, independent of whether the TG-64 assessment or record succeeds.
- Reopen eligible offers for other drivers and rearm dispatch. Every driver who cancels this
  ride remains excluded through subsequent assignments, cancellations and fare-raise reoffers.
- Send the passenger the push body `Tu conductor canceló. Buscamos otro.`. Show the same sentence
  in the passenger app and web search, without a `Viaje cancelado` state or a new booking.
- Clear the canceled assignment from the driver's app and return to its home. Keep the TG-64
  consequence, pause toast and home banner.
- Let the passenger cancel the resulting search without a charge or rating event.

Driver reasons `no_show`, `passenger_gone`, `passenger_no_show` (legacy) and `rider_asked` keep
the terminal cancellation, without redispatch, a new exclusion or a TG-65 notice. Missing or
unrecognized reasons on the direct legacy RPC also keep that behavior, as specified below.
Passenger cancellations retain their existing effects when the expected version matches;
the new passenger contract rejects a stale confirmation. Legacy calls without a version and
driver cancellations from `in_progress` or any later state retain their existing behavior.
No fare, wallet, payment, commission or settlement rule is changed.

## Dependencies, review and PR boundaries

1. Migration `00726_driver_cancellation_pause.sql` is not applied in production as of this
   request; PR #1376 is a draft. 00753 depends on the exact body 00726 installs. Do not use the
   pre-00726 production body as the starting point or weaken the guard to accept it.
2. Keep this plan, implementation, tests and subsequent fixes on the TG-65 branch. Use one
   TG-65 PR where possible. Do not create separate backend, app, web or test PRs. TG-64's existing
   PR remains the prerequisite; there is no reason to create another dependency PR.
3. Planned review areas: `dispatch`, `schema` and `access`. Read their checklists and the general
   checklist. Claude reviews this plan through `cross-plan-tricigo`; Eduardo approves it before
   any implementation. The orchestration session owns the runner and its external state.
4. Before the implementation PR is opened or updated, the orchestration session arranges the
   area reviews and opposite-model code review required by the repository. Do not commit, open
   a PR or run the cross-review runner from this restricted task session.
5. Never edit 00726, 00660 or 00686. Changes to their functions belong in 00753. Coordinate the
   small driver integration with the person editing `DriverTripView.tsx`; prefer changes to
   `useDriverRide.ts` and tests, leaving that component untouched.

## Proposed database design: 00753

Write `supabase/migrations/00753_redispatch_on_driver_cancel.sql`. It must be transactional,
idempotent, normalize CRLF when installing bodies, and fail clearly on an unknown body. A second
application accepts only its exact final hashes. A marker comment alone is not proof of identity.

### Durable exclusion and passenger notice

Add a small private `public.ride_driver_exclusions` table with `(ride_id, driver_profile_id)` as
its primary key, foreign keys to rides and driver profiles, and a server timestamp `created_at`.
This migration writes exclusions only for the three driver-cancellation states above and a
reason eligible for redispatch under P1-A. Use RLS
without client policies, revoke PUBLIC/anon/authenticated access, and explicitly grant SELECT,
INSERT, UPDATE and DELETE to service_role. Clients cannot create or remove exclusions. The
exclusion lasts for the lifetime of the ride; ending a pause or reviewing a cancellation does
not lift it. Do not backfill terminal historical rides.

Do not use `driver_cancellations` as the sole exclusion source: 00726 intentionally allows
`_driver_cancellation_record` to fail without failing a cancellation. Do not rely solely on the
accepted offer staying `accepted` either: a missing offer or a later reoffer must not restore
eligibility. The mandatory exclusion write is part of the ride state change, not a swallowed
side effect. If that write fails, roll back the whole operation and report failure.

Add nullable `rides.driver_redispatch_at` as the server-owned notice for the current search.
Set it in the same UPDATE that removes the canceling driver. A narrowly scoped trigger clears
it on assignment to a driver or on leaving `searching`, and otherwise preserves it during
dispatch updates. Thus reloads recover the notice, a new booking has none, and a later support
or dead-driver release does not inherit a previous driver's cancellation notice. This is display
metadata, not an authorization source. Existing raw-client column guards must protect it.

Keep the new metadata within the allowed API service and app files: use a service-local optional
field adapter for `driver_redispatch_at`, rather than requiring a change to `packages/types`.
Ensure both active-ride and ride-with-driver readers preserve the field. Missing/null metadata
on a server without 00753 means ordinary search; no explicit SELECT of a nonexistent column.

### Patch cancel_ride under its existing ride lock

1. Preserve authentication, ownership, terminal-state checks, the `FOR UPDATE` lock, the TG-64
   verdict comparison and `verdict_changed` behavior. Do not change state before that comparison.
2. Define the new branch only when `v_is_driver AND NOT v_is_customer` and the locked original
   status is one of the three pickup states **and** its reason is eligible under P1-A. Decide
   inside `cancel_ride`, under that lock, using the supplied reason already validated when the
   caller is `driver_cancel_ride`; direct callers must pass the same reason classification.
   Retain the locked original row for assessment, rating and `_driver_cancellation_record`,
   including its old driver and acceptance timestamp. Terminal-reason branches still run the
   existing TG-64 assessment, verdict comparison, rating and record; they do not enter steps
   3 through 6 or enqueue TG-65 notifications/dispatch.
3. Insert the ride/driver exclusion while holding the ride lock. Then write `status = 'searching'`,
   `driver_id = NULL`, `accepted_at = NULL`, `searching_seen_at = now()` and
   `last_dispatched_at = NULL`. Set the notice timestamp and clear terminal cancellation fields
   (`canceled_at`, `canceled_by`, `cancellation_reason`, `cancellation_reason_code`). The original
   reason and note remain in the TG-64 record, not as a false terminal cancellation on the ride.
4. Mirror 00660's driver cleanup: healthy GPS state; null GPS-unavailable/override times and
   distance; null custom driver rate and pickup-proximity notification. Also clear pickup-phase
   arrival/wait timestamps, including `driver_arrived_at`, because TG-65 additionally handles
   `arrived_at_pickup`. Verify 00713 clears `vehicle_id` and 00697 resets the finish-request
   fields when the driver changes. No old driver's position, vehicle, ETA, finish consent or
   billable pickup wait may be inherited by the replacement.
5. Do not write any estimated fare, distance, duration, fare raise, discount, waypoint, scheduled
   time or `ride_pricing_snapshots` value. In particular, no estimate recomputation or new
   snapshot. Preserve unrelated columns byte for byte in the rehearsal.
6. Keep the canceling driver's accepted offer for acceptance-rate history. Invalidate any pending
   offer for that driver without making it eligible again. Call `_reopen_ride_offers(ride, driver)`
   for the other drivers. Patch that helper to skip every persisted exclusion, not just the
   most recently released driver. Previously rejected offers keep their existing behavior.
7. Run the existing rating logic and TG-64 record once, with the original row and verdict. Keep
   their grace, no-show, exemption and failure handling. Do not turn off `is_online` as support
   release does: cancellation does not end the shift, and the TG-64 pause controls other offers.
8. After the required state, exclusion and consequence work, enqueue the passenger push and
   attempt dispatch for a due ride. Push/dispatch failure does not undo the release; log it using
   the existing pattern and let the retry cron pick it up. Do not wrap the whole function in a
   catch-all exception handler.
9. Add response fields `status: 'searching'` and `redispatched: true` to this branch, preserving
   every existing success, zero-fee, rating and `driver_cancellation` field. The service treats
   these additions as optional. `driver_cancel_ride` can keep delegating without a new signature.
   All other branches retain the existing cancellation result and effects.

### P1-A: reason gate (Eduardo, 2026-12-12)

The passenger's absence or request to stop must not create another search. Classify codes,
not the TG-64 verdict: verified and unverified no-show are both terminal even though their
pause/rating consequences differ.

- Terminal reasons are exactly `no_show`, `passenger_gone`, `rider_asked` and the legacy
  `passenger_no_show`. Preserve any additional equivalent literal already treated as no-show
  by 00726 if the dependency body changes; stop for a body mismatch rather than guessing it.
- Other recognized 00726 codes redispatch: `too_far`, `accepted_by_mistake`, `cant_find_rider`,
  `breakdown`, `safety`, `emergency`, `changed_plans`, `driver_delay`, `wrong_price` and `other`.
  This gate does not expand the reasons accepted by `driver_cancel_ride`; its existing
  validation and required note for `other` remain unchanged.
- For direct `cancel_ride` calls, a NULL, omitted or blank reason, an unknown code, or legacy
  free text follows the existing terminal cancellation. Do not invent `other`, parse human
  text into a code, or reuse a previous cancellation's stored reason. With no reliable code
  there is no evidence that the passenger still wants a ride; preserving the old outcome
  avoids silently starting a new search. Preserve the supplied text for existing auditing.
- The terminal branch creates no new `ride_driver_exclusions` row, no notice metadata, no
  reopened offers and no TG-65 push. Existing terminal notifications and TG-64 consequences
  remain, including any counted pause for `rider_asked` or unverified no-show.

### P1-B: passenger cancellation with an expected version (Eduardo, 2026-12-12)

Keep `cancel_ride(uuid,text)` and its defaults/ACLs exactly as a callable legacy signature;
patch its body from 00726 as planned. Add a separate passenger-only overload:

`cancel_ride(p_ride_id uuid, p_reason text, p_expected_status public.ride_status,
p_expected_driver_id uuid, p_expected_driver_redispatch_at timestamptz)`.

All five arguments are required, with **no defaults on the new overload**. The expected
version is the tuple `(status, driver_id, driver_redispatch_at)` of the ride shown to the
passenger when the cancellation confirmation opened. NULL driver and notice values are
explicit expected values, never an instruction to skip comparison. The server timestamp is
passed unchanged, without parsing/reformatting it through the phone's clock. This tuple
tracks assignment/search generations without rejecting a confirmation just because a
heartbeat or dispatch attempt changed `updated_at`. Distinct redispatch timestamps distinguish
two successive unassigned searches of the same ride. Reject NULL expected status with
`error = 'invalid_cancel_expectation'` before delegation.

The new overload checks authentication, locks the ride with `FOR UPDATE`, verifies passenger
ownership before exposing current-state information, and keeps the existing not-found and
terminal-state errors. Compare the three fields with `IS DISTINCT FROM` under that lock.
If any field differs, return `error = 'ride_cancel_version_changed'`; include only the owning
passenger's current status, driver ID and notice timestamp and an indication of whether the
current state is TG-65 searching. Do not call the legacy body, cancel, write a TG-64 record,
enqueue any push, reopen offers or dispatch on this mismatch. An RPC-attempt log is allowed.
If the tuple matches, call `cancel_ride(uuid,text)` while retaining the same row lock and
transaction; the existing logic performs the mutation and effects once. No copy of its rating,
pause or cancellation body is needed. A second row lock by that delegated call is reentrant.

Create the overload as SECURITY DEFINER with the same fixed search path and trusted owner as
the legacy RPC. Revoke EXECUTE from PUBLIC, anon and authenticated initially, then explicitly
grant EXECUTE on the **exact five-argument signature** to authenticated and service_role.
It still requires an authenticated owning passenger. Leave the legacy signature's grants
unchanged. Named arguments make PostgREST select the correct overload: legacy callers send
only `p_ride_id`/`p_reason`; new callers send all five keys, including explicit NULLs. Check both
signatures, grants, ownership and final body hashes in the rehearsal. The new overload has no
predecessor md5; idempotent reapplication must still verify its exact installed body.

Race outcomes for versioned passenger calls are fixed, with no arbitrary time window:

- Passenger first: it cancels under the lock; the driver's waiting call sees the terminal ride
  and gets `ride_already_closed`. No TG-65 push, exclusion or driver-cancellation record.
- Redispatching driver first: it succeeds, records the consequence once and emits one TG-65
  push. The waiting passenger's old tuple fails with `ride_cancel_version_changed`; the ride
  stays searching (or with its replacement if already accepted), with no second cancellation.
- On the mismatch, app/web refresh from the server. While the refreshed ride is TG-65 searching,
  show `Tu conductor canceló. Buscamos otro.` and retain that search. Do not reset to home,
  announce success, emit passenger-canceled analytics or automatically retry with a fresh tuple.
  If a replacement already accepted, show that authoritative assignment instead of stale search.
- After seeing the notice, the passenger can open a **new** confirmation bound to the new tuple
  and cancel the searching ride free. A dialog already open must not silently adopt a new tuple
  from polling; dismiss/refresh it and require a new explicit confirmation.
- Legacy apps omitting expected fields still call `cancel_ride(uuid,text)` and behave as today.
  Both calls can succeed in driver-first order for those apps; the one-success guarantee is
  specifically for the new versioned passenger contract.

### Triggers, exclusions and concurrency

- Extend `valid_transitions` idempotently to permit the driver's three pickup-state returns to
  `searching`, preserving existing roles. Keep raw client writes blocked by 00634.
- `enforce_ride_update_columns` currently rejects removal of `driver_id` by a normal driver.
  Patch only that case, scoped to the authorized cancellation RPC, the same ride and the exact
  old/new states. Use a transaction-local context set after authorization and locking and restored
  immediately after the UPDATE, including error paths. Do not bypass the entire trigger, allow
  arbitrary driver removal, or loosen any money/estimate checks. Test spoofed raw-client writes.
- Patch `dispatch_ride(uuid,integer)` to filter excluded ride/driver pairs from both fresh offers
  and expired-offer rearming. It already locks the ride. Keep its internal EXECUTE permissions,
  test-account isolation, eligibility and corporate/service filters. Leave TG-64's global
  `find_best_drivers` pause filter intact. A ride-specific exclusion does not belong in that
  helper's global eligibility rules.
- Patch `accept_ride_v2(uuid,uuid)` after its ride lock and before accepting an offer: an excluded
  driver receives the existing `offer_not_found_or_expired` error, even with a stale pending offer.
  Preserve its corporate-payment exemption and all other affordability and eligibility behavior.
- Patch `_reclaim_released_ride(uuid)` **after** its `SELECT ... FROM rides ... FOR UPDATE`
  (`00686_reclaim_released_ride.sql:187` is in the subsequent assignment block). Re-read the
  exclusion for `v_ride.id` and `p_driver_id` under that lock and return NULL when excluded.
  A pre-lock check alone is insufficient: the reclaim may have selected a release row before
  cancellation and waited on the ride. Retire any outstanding dead-release record for the
  canceling pair as cleanup, but retain the post-lock check as the actual protection. Normal
  dead-driver recovery for a driver who never canceled must still work.
- Review fare-raise, support reoffer and direct-assignment paths for attempts to revive the same
  driver. The exclusion is permanent for this ride, including deliberate reoffers. Add the
  necessary narrow checks to the support eligibility helpers in 00753; do not change panel UI
  or bypass 00726's separate rules about manual support and global pauses. Pin any additional
  helper bodies before patching them and include them in the function inventory and rehearsal.
- Lock order for the new path is ride, exclusion/offer rows, then existing consequence work.
  No exclusion-table lock may be taken before acquiring the ride. Exercise this with the actual
  offer and driver-profile triggers, since 00686 heartbeats and some support paths lock driver
  profiles first. Reuse existing error handling for a genuine deadlock; do not add an unbounded
  retry or duplicate side effects.

### Scheduled rides

Preserve `is_scheduled` and `scheduled_at` exactly. A future scheduled ride canceled with an
eligible redispatch reason becomes `searching`
but creates no pending offer or offer push until `scheduled_at <= now()`. Reopening expired rows
is allowed; it must not make them pending. Leave `last_dispatched_at = NULL` until actual dispatch.

Guard this in `dispatch_ride` itself as well as the immediate cancellation call, so retry and
driver-online entry points cannot dispatch early. Reuse the existing due-time rule; do not choose
a new advance-booking interval. Verify that scheduled activation and orphan cleanup do not
discard the returned ride. Do not enable the currently gated scheduled-rides product.

### Function bodies and md5 guards

These are repository-backed starting bodies, not a claim that production was queried today.
Before implementation, verify the complete replacement chain against the dependency versions
supplied by the orchestration session. Any mismatch blocks the migration; do not guess a hash.

| Function | Expected starting md5 | Source and purpose |
|---|---|---|
| `cancel_ride(uuid,text)` | `e76dcf712e7a037d39ac3cc806af8b57` | Exact replacement installed by 00726; add the driver redispatch branch. |
| `dispatch_ride(uuid,integer)` | `36b69c9e4c3cb6235d780e41099ea150` | Body after 00685, also stored in the 00711 rehearsal; exclude the driver and guard future scheduling. |
| `_reopen_ride_offers(uuid,uuid)` | `8ea4fb2ce9464d47564ea834fabe06dc` | 00660 body, computed from its stored SQL; skip all excluded drivers. |
| `_reclaim_released_ride(uuid)` | `638c90286e1a40992a3e236014a0bf24` | 00686 body; exclusion check under the ride lock. |
| `accept_ride_v2(uuid,uuid)` | `bf48ed429bebee25eccf9390ac3b56c0` | Body after 00677; reject an excluded driver without changing payment logic. |
| `enforce_ride_update_columns()` | `2291e64eda11e941e0d2903af2c4b5d1` | Body after 00697; narrowly authorize this driver's removal. |
| `admin_driver_cancellation_summary(integer)` | `b66aa68ef18e5036ed87128358ed0423` | 00726 body, computed from its stored SQL; use cancellation records for driver counts. |

The implementation must record each final md5, verify expected replacement anchors occur exactly
once, and include negative checks for every guard, including any support helper added to the list.
Also inventory the new five-argument `cancel_ride` overload and its exact post-install md5/ACLs
as specified in P1-B; no existing function signature is dropped or given new defaults.
Reuse `_support_ride_push` without replacing its body. Preserve its internal-only permissions.
No rewrite of `find_best_drivers`, `_driver_cancellation_assess`, `_driver_cancellation_record`,
payment functions or the global status-notification functions is planned.

### Driver-cancellation statistics

At `00726_driver_cancellation_pause.sql:829`,
`admin_driver_cancellation_summary.rides.canceled_by_driver` still depends on
`rides.status = 'canceled' AND canceled_by = driver_user`. Patch the summary to count recorded
driver cancellations instead, independent of whether the ride is searching, reassigned or completed.

Keep the existing response shape, period clamp (1 to 366 days, default 30), staff authorization
and test-account exclusions. Define `rides.canceled_by_driver` as distinct ride IDs with a driver
cancellation in the cancellation-time window; `cancellations.total` remains the number of driver
cancellation records. Two different drivers canceling one ride therefore produce 1 affected ride
and 2 cancellation events. The existing list, reasons, status breakdown and CSV already read
`driver_cancellations`; verify they continue to show both records after reassignment/completion.
Do not convert every other requested/accepted/completed statistic into a new event metric in TG-65.
The existing accepted denominator can change on reassignment; document that limit rather than
silently reconstructing historical assignments in this task.

### Notification contract

| Case | Passenger | Canceling driver | Other drivers |
|---|---|---|---|
| Due ride, one successful pre-pickup driver cancellation with a redispatch-eligible reason | One TG-65 push, title `Buscando otro conductor`, body `Tu conductor canceló. Buscamos otro.`, category `ride`, data containing `ride_id` and `reason = driver_canceled_redispatch`; persistent search notice in app/web. | Existing successful sheet dismissal, trip cleanup and TG-64 pause feedback; no redundant cancellation push to the driver who performed the action. | Existing offer pushes only for offers actually made/rearmed; none to any excluded driver. |
| Future scheduled ride with a redispatch-eligible reason | Same cancellation/search notice, with the original scheduled time still visible. | Same home/pause behavior. | No offer push before the scheduled time. |
| Terminal reason under P1-A, or missing/unrecognized reason on the legacy direct RPC | Existing terminal cancellation notifications and UI; no TG-65 notice/push. | Existing terminal exit and TG-64 consequence. | Existing terminal offer invalidation; no redispatch. |
| Passenger expected-version mismatch after driver redispatch | Refresh and show the existing TG-65 searching notice; the mismatch adds zero pushes. | Only the successful driver's existing consequence. | No offers from the rejected passenger call. |
| `verdict_changed`, authorization failure or duplicate cancellation | No new TG-65 push or state transition. | Existing consequence refresh or existing error handling; no extra pause. | No new offers from the failed call. |
| Passenger cancellation or driver cancellation after pickup | Existing terminal-state notifications and UI. | Existing behavior. | Existing behavior. |
| Push or immediate dispatch transport failure | Ride stays searching; existing logging records the failure. Screen polling still recovers it. | Successful cancellation remains successful. | Retry dispatch uses the same exclusion. |

Use `_support_ride_push`/`cron_http_post`; never expose headers or service credentials in evidence.
Assert no `Viaje cancelado` push/SMS is emitted for the nonterminal TG-65 transition. Existing
generic dispatch-round reassurance may still follow the TG-65 push; identify it separately in
the rehearsal and emulator evidence rather than claiming there is only one push of any kind.
Do not create a second local push for the TG-65 notice; the existing poll may show a toast once.
User-facing app/web strings use i18n es/en/pt. The server push uses the existing SQL push-copy
convention; no Edge Function or push-delivery redesign is needed.

## Passenger, web and driver changes

### Passenger app

- Update `ride.store.ts` to accept a server-confirmed backward transition for the same ride from
  any of the three pickup states to `searching` with `driver_id = NULL`. Require a newer server
  version (`updated_at`) than the held assignment; do not turn off the general ordering guard.
  Legitimate support/dead-driver releases use the same state transition, but get the TG-65 copy
  only when `driver_redispatch_at` is present. Terminal states must never reopen.
- Reject older/equal contradictory snapshots and out-of-order in-flight reads after replacement
  driver acceptance. If the version is missing/ambiguous, keep the held state and refetch rather
  than assuming a cancellation. Account for multiple assignments of the same ride and server
  timestamps, not the phone clock. Do not blindly merge a previous driver's details into a
  searching ride.
- Set `flowStep = 'searching'`, clear `rideWithDriver`, driver broadcasts, acceptance animation,
  driver location/ETA and old chat/arrival/finish overlays. Preserve the confirmed ride and its
  route/price; do not reset the booking draft or invoke `createRide`.
- Update the actual `rideWatcher.ts` poll and status effects as needed. Apply state and effects
  only if the store accepted that snapshot. Guard delayed driver-detail requests by ride ID,
  driver ID and version, including the accepted-status effect's asynchronous load. A late reply
  must not restore the previous driver or announce a transition the store rejected.
- Render the i18n sentence in `SearchingView` in `app/(tabs)/index.tsx`, with no cancel screen
  between views. Resume normal search presence and heartbeat. Notice recovery must work after
  reload/foregrounding; a missed toast or push cannot be the only explanation to the passenger.
- Keep the normal search cancel action and free result. A normal initial search, support release
  and genuine terminal cancellation must not display this driver-cancellation notice.
- Pass the displayed confirmation's expected tuple through `RideActiveView.tsx` (and
  `CancelRideSheet.tsx` if needed) to `useRide.ts.cancelRide`, then the API service. The search
  cancel and active-ride Moto fallback in `app/(tabs)/index.tsx` must also pass the tuple shown
  in their confirmation. Capture it before awaits and never replace it from the mutable store
  when sending. On `ride_cancel_version_changed`, refresh and show the TG-65 notice when the
  server is still searching; do not run the existing successful-cancel reset/analytics path.
  A subsequent cancellation needs a new user action after that notice, using the new tuple.

### Web

Update `apps/web/src/app/track/[id]/page.tsx` to handle the same newer unassigned searching
snapshot, show the shared i18n copy, remove old driver/map/ETA/chat/arrival overlays and resume
`useSearchingRide` and search presence. Keep the ride ID, scheduled time and estimate. Protect
against out-of-order polls and delayed driver-detail loads. Reloading the page must still show
the notice; a new driver clears it. Keep the existing search cancel button.
Pass the displayed tuple from this page into `track/[id]/CancelRideDialog.tsx`, bound when the
dialog opens, and from the dialog into `rideService.cancelRide`. The page's direct Moto-fallback
cancel must also send its displayed tuple. Handle `ride_cancel_version_changed` by closing the
stale dialog, refetching and showing the current search/notice; do not emit success analytics,
navigate away or automatically resubmit with the refreshed version.

### API and driver app

Extend `parseCancelRideResult` in `packages/api/src/services/ride.service.ts` with optional
redispatch status metadata while keeping legacy results valid. Preserve the missing-00726 RPC
fallback and all `verdict_changed`, rating and pause fields. The new app must work with neither
00726 nor 00753 installed, and with 00726 alone.

Add an optional service-local cancellation expectation argument to `rideService.cancelRide`.
When provided, send all three expected fields to the new overload. Map
`ride_cancel_version_changed` to a typed `RIDE_CANCEL_VERSION_CHANGED` conflict (409), distinct
from success, `RIDE_ALREADY_CLOSED` and `DRIVER_CANCEL_VERDICT_CHANGED`. Passenger handlers use
it as described above. Omitted expectations keep the legacy two-argument RPC. On an explicit
missing-overload/schema-cache signature error from an older server, fall back once to the legacy
signature; never fall back for a version conflict, authorization failure or ambiguous transport
error. This compatibility mode lacks the version guarantee until 00753 is installed. Do not
send expected-version arguments from `driver_cancel_ride` or change its validation/signature.

`useDriverRide.ts.cancelTrip` already clears the trip after a successful `driverCancelRide`
result, unbinds the trip's location task, forgets the open trip and preserves the driver's shift.
Verify that a result with `status = 'searching'` takes exactly that successful path. Do not bind
the driver to the ride just because it is still active for the passenger. Keep the sheet's
server-verdict refresh and pause feedback. Change the hook only where needed and avoid editing
`DriverTripView.tsx` beyond an unavoidable exit integration agreed with its current author.

## Acceptance fixtures and SQL rehearsal

Create `supabase/tests/00753/` with `run.sh`, `scaffold.sql`, `live-bodies.sql`, `tests.sql` and
separate negative/concurrency scripts if needed. Follow 00726 and the template. Use only local
Postgres with PostGIS and synthetic users. The scaffold installs the required real dependency
bodies and 00726 first, with md5 checks. `run.sh none` therefore means **00726 without 00753**.
Do not stub out the state/column guards, offer triggers, reclaim or dispatch whose behavior is
being proved. Capture push bodies in a local sink and restore the real transport only outside
the rehearsal. Include 00713 vehicle and 00697 finish-state triggers.

Use transaction-relative server time `T = transaction_timestamp()` for ordinary SQL cases.
Fixture `R` has synthetic passenger `P`, assigned driver `A`, other eligible drivers `B` and
`C`, `estimated_fare_cup = 1500`, `estimated_fare_trc = 1500`, `estimated_distance_m = 4200`,
`estimated_duration_s = 900`, and an `estimate` snapshot whose `subtotal = total = 1500`.
Capture the entire snapshot JSON and price-related ride fields before each operation. Use
`accepted_at = T - 180 seconds`, standard 120-second grace, and default TG-64 settings unless
a case overrides them. Driver cancellations use `too_far` unless a case specifies another reason.
Create one offer row per `(ride,driver)` with A accepted, B superseded,
C expired past the cooldown; include an additional rejected offer to prove it stays rejected.
When asserting the intermediate unassigned state, keep candidates temporarily ineligible; enable
them before the explicit dispatch step so the test is deterministic.
For versioned passenger cases, save the displayed `(status, driver_id, driver_redispatch_at)`
before starting either session. Every comparison and mutation must use the real ride lock.

| ID | Exact setup and action | Required result |
|---|---|---|
| S01 | Each of 3 pickup statuses, each of `cancel_ride` and `driver_cancel_ride` (6 cases); A cancels R with `too_far`, including explicitly `accepted`. | Same R, `searching`, NULL driver/acceptance/vehicle/arrival/GPS-override/custom-rate fields, healthy GPS, fresh heartbeat/notice, exclusion `(R,A)` once. Original route, scheduling, estimate and full snapshot unchanged. B/C reopened; rejected row unchanged. No terminal cancellation transition. |
| S02 | Dispatch after S01 with B/C eligible. | At most one offer row per pair; B/C pending with fresh TTL, A never pending or pushed. `last_dispatched_at` is NULL before actual dispatch and populated by dispatch, not necessarily NULL when the cancel RPC returns. |
| S03 | No candidate is eligible; immediate dispatch raises in a second subcase. | Cancellation succeeds, R remains searchable with its exclusion; retry later can offer B. The rearm sets `last_dispatched_at = NULL`; a successful empty dispatch may write its normal attempt time. A dispatch exception rolls back that attempt's writes. |
| S04 | Clear/expire A's global pause, remove A's original offer in a subcase, run retries, driver-online dispatch and a permitted fare-raise reoffer. | Zero pending offers/pushes to A, including when no original offer exists. The independent exclusion survives. Fare-raise behavior itself is unchanged. |
| S05 | A cancels; B accepts R and also cancels; dispatch again. | Exclusions for A and B; neither receives R again; C can accept. Each driver has exactly one TG-64 record for R. |
| S06 | Seed A's open 00686 release record, including the case where it was selected before cancellation; reclaim after cancellation commits. | `_reclaim_released_ride(A)` returns NULL after acquiring the ride lock and cannot reassign A. With no cancellation exclusion, the normal recent dead-driver release still reclaims. |
| S07 | Force stale pending offer for excluded A; call `accept_ride_v2(R,A)`. Exercise support offer/assignment checks too. | Existing `offer_not_found_or_expired` response for accept; no assignment or push to A through support paths. B's valid acceptance succeeds. |
| S08 | First counted cancellation at 180 seconds; seed prior counted cancellations for strike 2 and 3 cases in 7 days. | Same verdicts as 00726: pauses 15, 60, 1440 minutes; review from strike 3. Rating eligibility/events and original-state details match the prepatch baseline. |
| S09 | First cancellation at 60 seconds; quick repeat in 7 days; breakdown/safety/emergency; verified no-show at exactly 300 seconds and within 150 m; no-show at 299 seconds or 151 m without trail proof; trip-done proof; pause disabled. | Same TG-64 verdict, rating exemption, note and pause behavior in every case. Redispatch-eligible reasons search again; all no-show cases terminate with no new exclusion or TG-65 push, independently of verification. No replacement of TG-64 decisions with phone-clock logic. |
| S10 | Force assessment failure, then record failure, in separate cases. Also send a mismatching expected verdict. | Assessment/record failure follows 00726 logging and nonblocking behavior while mandatory exclusion/search transition survives. `verdict_changed` changes nothing: zero exclusion, no push/offers or pause from that call. |
| S11 | Set `scheduled_at = T + 30 minutes`, `is_scheduled = true`; cancel before that time, then try every automatic dispatch entry. | Same scheduled time and snapshot; R searching; zero pending offers/offer pushes and no dispatch round advancement before due time. At `scheduled_at <= now()` normal activation/retry can offer B, never A. |
| S12 | After seeing the TG-65 notice, P opens a new confirmation and cancels with the returned search's new tuple. Compare an ordinary versioned searching cancellation. | Terminal `canceled`, zero fee and penalty, no new passenger rating event for searching, normal notifications. No extra driver-cancellation record or TG-65 push. |
| S13 | Two sessions: P's versioned cancel with the displayed pickup-state tuple holds the ride lock first; A's `too_far` cancel waits. Run with the direct and driver-wrapper RPCs. | Exactly one RPC success: P cancels; A receives `ride_already_closed`. One terminal transition with existing notifications, zero TG-65 pushes, zero driver-cancellation records/exclusions and no duplicate effects. |
| S14 | Two sessions: A's `too_far` cancel locks/commits first; P's already launched cancel then acquires the lock with the old pickup-state tuple. Run with the direct and driver-wrapper RPCs. | Exactly one RPC success: A redispatches; P gets `ride_cancel_version_changed`. R remains searching with one exclusion, one TG-64 record and one TG-65 push; no passenger cancellation, rating event, canceled notification or second dispatch. A new confirmation after seeing the new search succeeds free as S12. |
| S15 | Two sessions cancel as A simultaneously, for both direct and wrapper RPCs. | One success and one existing ownership/closed error (`unauthorized` once R is searching/unassigned, or `ride_already_closed` if already terminal). Exactly one exclusion, record, rating side effect and TG-65 push. No second dispatch from the losing call. |
| S16 | Hold the ride lock while cancel/reclaim/accept waits; release it in both orders. Include B accepting while P cancels. | Serialized state, no duplicate assignment or offer row. Check actual blockers/barriers with separate psql sessions; sequential calls are not concurrency evidence. |
| S17 | A cancels R, B cancels R, C later completes R; query summary/list as authorized staff. | R still contributes 1 to affected rides and 2 to cancellation events; both records/reasons appear. Test accounts and out-of-window cancellation events excluded, including old rides canceled within the window. |
| S18 | Old-server result fixtures, passenger cancellation, driver cancellation from `in_progress` and a later currently cancellable state, unrelated caller, unauthenticated caller, raw UPDATE and context-spoof attempt. | Existing result/auth/error behavior and all money guards preserved; no TG-65 exclusion/notice for terminal branches; raw mutation remains forbidden. |
| S19 | Push transport fails; normal pickup cancellation and terminal cancellation push/SMS trigger fixtures. | Release survives logged transport failure. Successful TG-65 path has exactly 1 TG-65 passenger push, 0 terminal canceled notifications, 0 canceler offer pushes. Existing terminal paths retain their notifications. |
| S20 | Apply 00753 twice and from a CRLF copy. Change each guarded function body independently; also test pre-00726 cancel body. | Exact final hashes and ACLs both passes; unknown body aborts atomically with function name, observed md5 and prerequisite message. No partial exclusions/schema/function changes after failed transaction. |
| S21 | `arrived_at_pickup`, reason `no_show`, both cancel RPCs; then each terminal code (`no_show`, `passenger_gone`, `passenger_no_show`, `rider_asked`) in each pickup state via direct RPC and via the wrapper wherever its existing validation accepts it. Include verified/unverified no-show. | R terminal `canceled`, zero new exclusions, NULL TG-65 notice, zero reopened offers/dispatch/TG-65 pushes. Existing terminal notification and TG-64 record/verdict/pause once. Wrapper rejection of a legacy alias it never accepted remains unchanged. |
| S22 | Each other recognized P1-A code in a pickup state; direct RPC with omitted, NULL, blank, unknown and free-text reasons in separate fixtures. Also force assessment/record failure for a terminal reason. | Known redispatch codes search again as S01. Uncoded/unrecognized direct calls and terminal reasons retain terminal cancellation, without inventing a code, exclusion or TG-65 notice; 00726 failure logging stays nonblocking. |
| S23 | Use a stale non-NULL-driver tuple and a stale search-generation tuple; change driver, status or `driver_redispatch_at` separately. Also advance only `updated_at` with a heartbeat/dispatch attempt. | Each tuple mismatch returns `ride_cancel_version_changed`, with zero cancellation/push/TG-64 effects. An unchanged tuple is accepted despite unrelated `updated_at` changes. NULL expected driver/notice values compare exactly; NULL expected status is rejected as invalid. |
| S24 | Legacy two-argument P cancel races with A's redispatch, driver first; then new versioned overload is missing on a pre-00753 server. | Legacy calls retain today's semantics, including both successes in this order. Only an explicit missing-overload error permits the new service to fall back to legacy; a version mismatch never falls back or retries. Document that the strict race guarantee requires 00753 and new passenger callers. |
| S25 | Call both overloads with their exact argument names; test authenticated owner, unrelated user, driver, anon and unauthenticated service-role requests; inspect exact signature grants. | Legacy resolution/defaults/ACLs unchanged; five-argument overload requires all fields and an authenticated owning passenger, has no PUBLIC/anon EXECUTE, and leaks no ride state to other callers. Reapplication verifies its exact final md5. |

The functional assertions must fail with 00726 alone, including six state cases, exclusion,
panel metric, notification and versioned-cancellation expectations. P1-A's legacy terminal cases
are compatibility controls and may already pass with 00726 alone. The green rehearsal requires 00753 twice, the
CRLF application, all negative guards, role/GRANT checks and real two-session concurrency.
Record actual PASS/failure counts, not just a shell exit code.

## Vitest and emulator validation

Every implementation change needs a regression that fails without it. Extend the existing
service, watcher, store and screen suites rather than adding tests that merely inspect source.

- API: `driver-cancellation.test.ts`: both success shapes, missing 00726 fallback, optional 00753
  fields, `verdict_changed`, unchanged pause/rating parsing and excluded/closed errors. Verify
  both ride readers preserve optional notice metadata without requiring the new column.
  Add passenger cancellation coverage in `ride.test.ts` for the exact five named arguments,
  frozen expectation, typed version conflict, no fallback on conflict/transport uncertainty,
  explicit missing-overload fallback and unchanged callers without expectations. Cover
  terminal `no_show`/`rider_asked` results separately from `too_far` redispatch results.
- Store/watcher: parameterize all 3 pickup states returning to newer unassigned `searching`;
  confirm searching flow, cleared driver details and retained fare. Reject stale searches,
  searches with a driver, older driver loads, other ride IDs and terminal-state reopening.
  Include a delayed old assignment arriving after B accepts and same-status driver replacement.
- Passenger screen: drive the real watcher/store from accepted to searching in the rendered
  home flow. Assert the exact Spanish notice, search actions and unchanged 1500 estimate;
  assert absence of `Viaje cancelado`, old driver/ETA/chat and any create-ride call. Then cancel
  the search, and test cold-start/foreground recovery and a fresh search without the notice.
  Hold an old confirmation open while A cancels: its submission must send the old tuple,
  display/refetch on `RIDE_CANCEL_VERSION_CHANGED`, and never silently retry or reset the ride.
  A new explicit confirmation after the notice sends the new tuple and succeeds free. Test
  `no_show` as terminal with no TG-65 notice. Include active and search/Moto-fallback handlers.
- Web screen: change the fake backend from accepted to searching during polling; assert the
  same notice, cleared driver, search heartbeat, retained estimate/schedule and free cancel.
  Repeat with reload, replacement acceptance, out-of-order poll and missing migration metadata.
  Exercise `CancelRideDialog.tsx` and the page's fallback with a frozen old tuple, a version
  conflict and a fresh post-notice cancellation; no false success analytics/navigation. A
  `no_show` response remains terminal, without the redispatch notice.
- Driver screen/hook: use the real cancel action with a server result that leaves R searching.
  Assert no active trip, no trip-bound location task/open-trip cache, home state and retained
  on-shift heartbeat; verify 15-minute pause feedback. Cover `verdict_changed` staying on the
  sheet and terminal-race cleanup. Prefer `driverTripActions.screen.test.tsx` and
  `cancelTripSheet.screen.test.tsx` over editing `DriverTripView.tsx`.
- i18n: es is exactly `Tu conductor canceló. Buscamos otro.`; proposed en is
  `Your driver canceled. We're finding another.`; proposed pt is
  `Seu motorista cancelou. Estamos buscando outro.`. All keys exist in es/en/pt and screen
  assertions resolve translated text. The scheduled-time label remains visible.

After SQL/Vitest pass, the orchestration session runs a local/staging emulator flow, never
production for this task: passenger app, A's driver app, B as the replacement, and passenger web.
Test all three pickup states, foreground/background push reception, reopening the app/page,
passenger cancel while searching, replacement acceptance, 00726 pause banner, no-network cancel
failure and a scheduled ride 30 minutes ahead, including `too_far` redispatch versus terminal
`no_show`/`rider_asked`. Exercise both two-session
race orders and a confirmation held open during redispatch on app/web; only one versioned race
call succeeds, then a new post-notice passenger cancellation succeeds free. Capture synthetic ride IDs,
before/after rows, snapshot equality and screenshots/recording. Map/ETA cleanup and OS push
delivery require device evidence; a fake-map Vitest pass alone does not establish them.
JavaScript/i18n changes require no native dependency, permission, runtime or version-policy change.

## Verification commands for the reviewer

These commands inspect existing files and suites today, before implementation. Run from the
worktree root unless a package directory is specified. They do not require network, installs,
production credentials or the Supabase CLI. A passing baseline check is evidence for the plan
review, not a claim that TG-65 is implemented.

```sh
git diff --check
sed -n '342,574p' supabase/migrations/00726_driver_cancellation_pause.sql
sed -n '783,855p' supabase/migrations/00726_driver_cancellation_pause.sql
sed -n '123,197p' supabase/migrations/00686_reclaim_released_ride.sql
sed -n '440,505p' apps/client/src/stores/ride.store.ts
```

From `packages/api`:

```sh
node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/driver-cancellation.test.ts
node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/ride.test.ts
```

From `apps/client`:

```sh
node ../../node_modules/vitest/vitest.mjs run src/stores/__tests__/rideNotifications.test.ts
node ../../node_modules/vitest/vitest.mjs run src/hooks/__tests__/rideWatcher.test.ts
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/searching.screen.test.tsx
```

From `apps/web`:

```sh
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/trackRide.screen.test.tsx
```

From `apps/driver`:

```sh
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/driverTripActions.screen.test.tsx
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/cancelTripSheet.screen.test.tsx
```

After implementation, the local Postgres operator runs these new commands from the root:

```sh
bash supabase/tests/00753/run.sh none
bash supabase/tests/00753/run.sh supabase/migrations/00753_redispatch_on_driver_cancel.sql
```

The first must fail on TG-65 assertions; the second must pass. The runner will invoke its
negative/CRLF and concurrency scripts so a single green invocation covers those requirements.
Connection settings must target a disposable local database; the runner drops its rehearsal
database. This plan-only session does not connect to it.

From the root, after extending the affected suites, also run package type checks:

```sh
node node_modules/typescript/bin/tsc --noEmit -p packages/api
node node_modules/typescript/bin/tsc --noEmit -p apps/client
node node_modules/typescript/bin/tsc --noEmit -p apps/web
node node_modules/typescript/bin/tsc --noEmit -p apps/driver
git diff --check
git status --short
```

Run only each affected test file in the task sandbox. If a command fails with EPERM, spawn or
access-denied errors, do not retry; report the exact command/error for the orchestration session.
That session runs affected/dependent package suites, changed-file lint, repository types,
i18n, migration-grant checks and the SQL rehearsal outside the restricted task sandbox.

## Risks and recorded decisions

1. **Expected-version contract decided by Eduardo on 2026-12-12 (P1-B).** Exactly one concurrent
   call succeeds for new passenger callers. Use the five-argument overload and frozen displayed
   tuple above: driver first rejects the old passenger confirmation, passenger first leaves the
   existing `ride_already_closed` error for the driver. A new explicit confirmation after the
   search notice remains free. No automatic retry or arbitrary time window is allowed. Legacy
   callers and explicit missing-overload fallback keep the old unprotected semantics; do not
   claim the strict race guarantee for them. S12 through S14 and S23 through S25 prove this.
2. **Preserving the price while removing the custom driver rate.** The cleanup deliberately
   removes the old driver's rate while keeping the agreed estimate/snapshot. S01 compares the
   entire snapshot and price columns, and later replacement acceptance must not recalculate
   them. No payment-function patch is permitted as a shortcut.
3. **Stale snapshots and details.** Removing forward-only ordering without version checks would
   reintroduce phantom search/driver regressions. Test the running watcher and delayed effects,
   not just the store method or a realtime callback that never runs.
4. **Partial failure and stale recovery.** Exclusion is mandatory and atomic; pause/audit and
   transport remain fallible as designed in 00726. A stale 00686 release read must be defeated
   after the ride lock. Never claim best-effort audit alone guarantees exclusion.
5. **Extra dependency bodies and grants.** Validate stored hashes and any required support
   helper inventory before patching. New schema/RPC exposure and trigger context must preserve
   ownership, RLS and raw-client write protections. No broad SECURITY DEFINER bypass is allowed.
6. **Deployment ordering.** After code review and release approval, ship passenger/driver JS and
   web compatibility before enabling 00753. Coordinate with TG-64's required driver rollout and
   apply 00726 before 00753 through the authorized operator. If 00726 is still absent, do not
   attempt 00753. Do not implement a rollback by sending active searches to `canceled`.
7. **Reason gate decided by Eduardo on 2026-12-12 (P1-A).** No-show/absence/requested-cancel
   codes remain terminal, regardless of their TG-64 verdict. Other recognized codes redispatch.
   Direct calls with no trustworthy reason code retain terminal behavior, without inferring a
   motive. S01, S09, S21 and S22 cover both outcomes and preserve the existing pause rules.

## Expected implementation files

- `supabase/migrations/00753_redispatch_on_driver_cancel.sql`: schema, guarded patches, grants,
  transition rules and postconditions above.
- `supabase/tests/00753/`: local dependency scaffold, bodies, functional/role assertions,
  negative guards and coordinated two-session race cases.
- `packages/api/src/services/ride.service.ts` and its affected tests: optional result/notice
  adapters, versioned passenger cancellation and compatibility. No generic shared type or
  payment module change is planned.
- `apps/client/src/stores/ride.store.ts`, `src/hooks/rideWatcher.ts`,
  `src/hooks/rideStatusEffects.ts`, `src/hooks/useRide.ts` only if needed,
  `app/(tabs)/index.tsx` and affected passenger tests: state return, stale-read protection,
  search notice and versioned cancellation. `RideActiveView.tsx` and `CancelRideSheet.tsx`
  only for necessary cleanup and passing the frozen displayed cancellation expectation.
- `apps/web/src/app/track/[id]/page.tsx`, its `CancelRideDialog.tsx` and affected tracking screen
  tests: renewed search, cleared driver UI, polling compatibility and versioned cancellation.
- `apps/driver/src/hooks/useDriverRide.ts`, `src/components/trip/CancelTripSheet.tsx` only if
  necessary, and affected driver tests: successful exit and unchanged consequence flow.
  `DriverTripView.tsx` is reserved for its concurrent author except minimal agreed integration.
- `packages/i18n/src/locales/{es,en,pt}/{rider,web,driver}.json` only where the new notice or
  necessary driver feedback requires a key; reuse rider keys across mobile/web when possible.

## Plan review

Claude's opposite-model review was received through the orchestration session on 2026-12-12.
The remainder of the plan was approved as written; only P1-A and P1-B required these corrections.

- P1-A: Eduardo decided on 2026-12-12 that absence/no-show/passenger-requested cancellation
  stays terminal. The reason gate, conservative uncoded direct-call behavior and SQL/screen
  cases above incorporate that decision without changing TG-64 consequences.
- P1-B: Eduardo decided on 2026-12-12 that exactly one versioned race call succeeds. The new
  overload, frozen displayed expectation, grants, conflict/refetch UI, free subsequent search
  cancellation and two-session tests replace the earlier recommendation to allow both successes.
- No runner work ID or machine-generated verdict was supplied with this review; none is invented
  here. Record any actual runner evidence separately through the orchestration workflow.

This revision remains plan-only. It does not authorize implementation, apply a migration or
claim a code review. The orchestration session records confirmation of these corrections and
Eduardo's final plan approval before requesting implementation; the approved remainder is intact.
