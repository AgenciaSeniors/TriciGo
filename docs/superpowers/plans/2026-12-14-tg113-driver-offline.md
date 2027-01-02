# TG-113 driver Home, offers and trip actions without a connection

## Goal and scope

The driver can tell whether TriciGo is reachable, which step the server confirmed and whether a charge
still needs checking. One tap can initiate at most one charge attempt. Losing the reply starts a read
of the ride. Reconnecting, reopening the app and tapping twice must never replay that payment.

One driver PR, including its tests and the three driver locales. Review areas are **dispatch** and
**money** (`docs/review/areas.json`, `general.md`, `dispatch.md`, `money.md`). No rider, shared API,
native dependency, RPC or migration changes. Keep the server in charge of offers, GPS proof, time,
fare, wallet split, commission and receipts. No direct ride, wallet or ledger writes.

The December 8 audit cut Supabase traffic while the map still worked. The baseline here is
`origin/master` at `0484c3615`. The rider Home change and both chats shipped in `70ebace1f` (#1491).
Driver fixes `f79ae4cc1` (#1411) and `20fbb7f4a` (#1428) already cover parts of that audit. The cases
below distinguish the remaining gaps from behavior to preserve. Paths starting with `src/` or `app/`
are relative to `apps/driver/`. SQL filenames refer to `supabase/migrations/` unless qualified.

## Money and dispatch constraints

- **Acceptance.** The last full `accept_ride_v2` definition is in
  `00377_accept_ride_v2_stop_estimate_recompute.sql:51,85-117,234-259`. Follow the in-place patches,
  including `00677_corporate_rides_skip_wallet_check.sql:63` and, last,
  `00753_redispatch_on_driver_cancel.sql:178-188,336` (excluded driver). The pre-patch copy in
  `supabase/tests/00753/live-bodies.sql:255-287` locks the ride, returns success for the same driver
  already in accepted, en route, pickup or in progress, and otherwise requires a searching ride and
  locks a pending, unexpired offer for that driver. Another driver or a cancellation can win. Never
  queue an accept or extend the offer clock.
- **Step and payment wrappers.** `packages/api/src/services/driver.service.ts:63-82,958-982,1040-1062,1106-1120`
  calls the three versioned RPCs in `00731_ride_version.sql:132-199`. Preserve the fallback to the
  corresponding original function on a missing wrapper (`PGRST202`) only. A timeout says nothing
  about whether the transaction committed.
- **Both payment paths reach the same guard.** `00537_sync_far_pin_override_and_server_distance.sql:383,444-455,578`
  locks the ride by ID, checks the assigned driver and permits only `in_progress` or
  `arrived_at_destination` before setting `completed`. See the later body in
  `supabase/tests/00744/live-bodies.sql:121-135,273` and the duration patch in
  `00744_ride_real_duration.sql:93-145`. A second caller waits and then gets a state error after a
  successful charge. The effect is guarded per ride. There is no client request key or repeatable
  success response. Ledger keys are unique (`00001_initial_schema.sql:183`), including
  `ride_payment:<ride>`, `cash_commission:<ride>`, `mixed_wallet_debit:<ride>`,
  `mixed_driver_credit:<ride>` and `ride_split_payment:<ride>:<user>`
  (`supabase/tests/00744/live-bodies.sql:342,375,420,477,488,535`).
- **GPS finish.** `00697_driver_finish_ride.sql:180-196,213-238,277-303` also locks the ride and
  checks ownership and expected status. A changed status can return `ride_changed`. Cash can settle
  immediately. Other methods can return `awaiting_rider`. A later call after rider approval can
  charge. The server enforces the cash fallback delay and eligibility. A failed inner charge rolls
  back and returns `charge_failed`. Treat an already closed answer as a reason to resolve the
  outcome successfully through a read. Only a charged row warrants a payment summary.

## Findings, changes and files

### 1. Home claims to be searching

Today `src/stores/driver.store.ts:38-49` holds the shift, and `app/(tabs)/index.tsx:178,615-618,1516-1518,1637-1640`
uses it for offers, the sheet and the floating header. `src/components/HomeBottomSheet.tsx:664-673`
chooses break or `home.idle_status` (`packages/i18n/src/locales/es/driver.json:98`). The provider
passes only `isConnected ?? true` to the API queue (`src/providers/app-providers.tsx:75-88`).
`src/components/OfflineBanner.tsx:33-74,93-113` samples that flag every two seconds and listens to
the queue. Shift recovery separately checks reachability (`src/hooks/useSystemOfflineRecovery.ts:155-163`,
`src/services/systemOfflineRecovery.ts:146-163`). Offer Realtime logs channel status, and the trip
subscription is a no-op (`packages/api/src/services/ride.service.ts:2426-2451,2695`).

In the driver provider and new `src/lib/connectivity.ts`, follow `apps/client/src/lib/connectivity.ts:10-37`
and `apps/client/src/providers/app-providers.tsx:39-55,105-106`. Configure the existing NetInfo once
before listeners. Use the configured Supabase health GET, require 200, disable native reachability for
that check and refresh on unanswered shared requests (at most once per five seconds) and foreground.
Use the existing public configuration only. A false connection or reachability means offline. Treat
initial null as unknown without flashing an outage, and never let null clear a known outage. A failed
ride transport triggers a recheck immediately. A denial, a 429 or a socket disconnect alone does not.

Publish one reactive snapshot for the existing banner, Home, both header placements, cards and trip
controls. Follow the shared subscription pattern in `apps/client/src/hooks/useOnlineStatus.ts:4-26`.
Feed verified network changes to `setOnlineStatus` but keep the UI independent of queue retry ticks
(`packages/api/src/lib/offlineQueue.ts:108-135`). Keep the banner's queue details and use safe area
insets. Replace the green searching label and pulse during an outage. Preserve break and off-shift
context, show the reason beside a disabled Connect button and never flip the shift, clear offers,
stop location or manufacture a heartbeat because of a connectivity change. Keep SOS and local
controls available. Test H below.

### 2. A failed offer can look new

`src/components/IncomingRideCard.tsx:253-270,299-307,389-407,803-822` freezes the card countdown
during acceptance, guards taps with a ref and shows “Aceptando…”. Home delegates through
`app/(tabs)/index.tsx:1154-1175,1234-1245,1577-1589`. `src/hooks/useDriverRide.ts:924-940,995-1015`
does a bounded heartbeat, then `acceptRideWithEligibility` checks eligibility and calls `acceptRide`
(`packages/api/src/services/driver.service.ts:1430-1470,861-899`). Either the RPC or its subsequent
ride read can lose the reply.

On a recognized connection failure the hook **already keeps the card**, checks `getActiveTrip` for
the same ID and otherwise shows a six-second toast (`useDriverRide.ts:1094-1121`). Other errors
reach `removeRequest` at 1154. Expiry, list cleanup and offer updates can independently remove it
(753-768,805-812). Removal differs from explicit dismissal (`src/stores/ride.store.ts:183-209,230-269`).
Initial fetch, the 30 s poll and Realtime can supply a still pending or rearmed offer again
(`useDriverRide.ts:778-822`, `packages/api/src/services/ride.service.ts:2384-2405,2622-2695`).
The attempted-ID list at 223-234,494 suppresses an assignment announcement. It supplies no card label.

Change those driver components, hook and store. Disable Accept with a reason when offline, guard the
handler too, and bound the wait for the accept result. On uncertainty keep a visible notice keyed by
profile, ride and the rendered `offer_expires_at`, independent of card mount. Use the existing 20 s
action timeout followed by the 5 s acceptance read budget (`src/utils/rideActionOutcome.ts:15-34`).
Recheck the active ride and pending offers on reconnect or foreground. Only allow a fresh manual
tap for a verified, live
offer after checking assignment. Never broadcast success before confirmation. Preserve the notice on
same-window reappearance, identify a renewed window for that ride separately and never transfer a
late result to it. Check the server clock even after a stalled tap. Clear obsolete notices on expiry,
dismissal, assignment or account change. For a definitive refusal, show the localized reason on Home
even if the card leaves. Keep explicit rejection and passive expiry distinct. Test A.

### 3. Arrival and start need visible confirmation

`src/components/DriverTripView.tsx:124-144,570-576,955-965` debounces the step. In
`src/hooks/useDriverRide.ts:133-138,1160-1218,1310-1325,1605-1647`, `advanceStatus` walks
`accepted → driver_en_route → arrived_at_pickup → in_progress → arrived_at_destination`.
`driverService.updateRideStatus` calls `update_ride_status_versioned → update_ride_status_v2`.
The row lock, pickup clock and GPS gates are visible in
`00537_sync_far_pin_override_and_server_distance.sql:184-225`, the later trail patch
`00692_trail_current_driver_only.sql:132` and `supabase/tests/00753/live-bodies.sql:1690-1768,1829-1842`.

There is **no optimistic step rollback on this baseline**. The hook applies a confirmed partial
snapshot or a read-back. A dropped step stays pending with a temporary toast. A refused automatic
resend can be cleared with only a log (`useDriverRide.ts:1698-1758`). The five-second poll can show a
generic update except while advancing (661-683,723). Foreground sync can legitimately apply a newer
`accepted` after release and reclaim (446-450,479-494,579-582 and
`00686_reclaim_released_ride.sql:22-26`). Keep the version and epoch checks in
`src/stores/ride.store.ts:303-351`, including same-version full rows replacing partial ones. After an
applied backward change on the same active ride, show the new confirmed step and an explanation,
including during a tap. Use the existing status ordering for presentation only. Drop stale answers.

Keep `src/services/pendingTripStep.ts:35-45,113-160,183-195` as the one durable nonpayment step per
driver (12 h). Expose its changes to the trip screen, including hydration, expiry and storage errors.
Show “Guardando…” immediately, then a persistent pending line at the last confirmed step. Preserve
save before send, the explicit unsaved choice, GPS and far-pin gates, and the existing safe resend on
reconnect or after 30 s (`useDriverRide.ts:896-905,1222-1244,1870-1900`,
`src/utils/rideActionOutcome.ts:15-28`). A known outage can still save a step locally. Do not send it
until reachable. Keep the 20 s send, 8 s read and 10 s resend limits. Coalesce repeated taps during
the same attempt. A later manual retry uses the same stored step. Check ride, originating status and step
ID again before sending or clearing. Never resend Start from the destination. Explain that case and
keep the GPS finish available once connected. Show a permanent rejection inline and stop resending.
The old `statusTransitionBuffer` only drains legacy entries (866-899). Test S.

### 4. “Sí, terminar y cobrar” and “Finalizar viaje” need one guard

- **GPS sheet.** `DriverTripView.tsx:898-921,1211,1533-1548` opens
  `src/components/trip/FinishRideSheet.tsx:43-55,75-90`. Its Yes button already gets `loading={p.busy}`.
  `packages/ui/src/Button.tsx:106-109,130-149` disables a loading button and replaces its title with
  a spinner. `src/hooks/useFinishRide.ts:71-101,162-179,202-247,250-286` sets busy for taps, but
  `confirm` can queue a second invocation behind an in-flight request. The queued invocation runs
  in `finally`. This is a possible race before repaint, not evidence of two charges. The call is
  `finishRide → driver_finish_ride_versioned → driver_finish_ride`. The hook already bounds it at
  25 s and reads by ID for up to 8 s on a recognized offline failure (123-160,
  `src/hooks/finishRidePhase.ts:13,42-67`). A changed active status can trigger a second call.
  While awaiting the rider it calls the same write RPC every 5 s visible or 30 s hidden.
- **Regular finish.** From `arrived_at_destination`, the footer and delivery photo callback
  (`DriverTripView.tsx:955-965,1238-1246`) use `advanceStatus`. A shared `beginAdvance/endAdvance`
  token guards this path (`src/stores/ride.store.ts:361-370`). After the distance read,
  `useDriverRide.ts:1333-1359,1396-1421,1484-1533` calls
  `completeRide → complete_ride_and_pay_versioned → complete_ride_and_pay` up to three times with
  2 s and 4 s delays. It looks for a completed-state error before recovering the row, then on
  sustained network failure can call `executeOrQueue('ride.complete', …)`, toast and unbind GPS.
  That helper can execute immediately again while marked online. Individual ordinary fetches have
  a 30 s budget (`packages/api/src/timeoutFetch.ts:20-21,51-58`).

Use a synchronous shared per-ride claim in `ride.store.ts` before the first await, across both hooks,
both mounted copies, cash, photo, banner and cancel detour. Disable competing actions. Drop duplicate
confirms even in the same turn. Preserve one intentional tap waiting behind a nonpayment step, with
fresh ownership and eligibility checks. Display “Cobrando…” with an accessible busy state immediately
in the sheet or footer, including during storage and distance lookup. Render visible text alongside
the spinner or as a disabled title. Guard handlers as well as buttons. No charge starts while known
offline. Show why, and never convert a disabled tap into a future charge.

Bound both paths, including distance preparation, with a 25 s action budget. Check the deadline and
ownership before dispatch so a late preparatory read cannot launch a write. On timeout, transport
loss, an ambiguous server failure or an already closed response, go to section 5. Remove the retry
loop, new queue writes and automatic retry on changed status. Change the active `FINISH_RIDE_CHANGED`
branch in `src/hooks/finishRidePhase.ts:52-58` to request reconciliation. Show confirmed refusals such as missing
proof, rejected by rider or failed charge inline with the appropriate existing support action. Test F.

### 5. A close can outlive the screen

The driver registers the shared AsyncStorage queue in `src/providers/app-providers.tsx:33-39`.
`packages/api/src/lib/offlineQueue.ts:84-111,178-207,223-235,267-289,326-332` processes on startup,
online signals and retry ticks, with best-effort persistence. The handler in
`packages/api/src/lib/offlineMutations.ts:23-30` calls `completeRide`. The banner counts general
mutations. The GPS sheet has no corresponding durable marker. `src/services/openTrip.ts:20-72`
tracks unseen outcomes, including rides whose summaries have not been dismissed.

Chat has a separate AsyncStorage queue (`src/hooks/useChat.ts:11-49,148-194,201-238`). It replaces
the local pending message after delivery, drains on NetInfo reconnect and removes permanent failures.
`src/lib/chatDelivery.ts:4-19` and `app/chat/[rideId].tsx:143-144` show “En cola”. Reuse the visible
pending pattern only. Keep chat, GPS and step queues separate.

Add `src/services/pendingRideClose.ts` and integrate it with the provider, ride store, both hooks,
Home and trip surfaces above. Persist only the profile ID, ride ID, attempt ID, path, starting status
and phase, plus the server request timestamp when awaiting approval. Serialize updates per account
and remove by matching attempt. No payment payload.

1. Persist a pending check **before** dispatch. If persistence fails or stalls, send nothing, explain
   the failure and allow a deliberate new attempt. A late storage completion cannot dispatch. Restore
   markers before enabling payment, even when the first active-trip lookup fails. Show a pending line
   on Home if the ride has not loaded. Keep a separate marker for each unresolved ride.
2. Handle old `ride.complete` entries in the driver storage adapter before the shared queue sees them
   (`packages/api/src/lib/offlineQueue.ts:9-10,30,84-91,314-332`). Split them out on load, convert
   `params[0]` to deduplicated checks for the original profile and ride, and pass other items through.
   Until a check is durably saved, retain its source entry in the persisted array on every adapter
   write, outside the in-memory replay list. Serialize adapter writes. Surface storage errors and
   block payment for affected rides. Never replay, leak data across accounts or stall unrelated
   handlers. Test cold startup, a failed conversion followed by an unrelated queue save and restart.
3. After an uncertain write, release the transient spinner and step token, retain the payment block
   and show “Cierre pendiente de confirmación”. Use a bounded `driverService.getTripById` read
   (`packages/api/src/services/driver.service.ts:1139-1172`). Active-only reads exclude closed rides.
   Coalesce reads with `useDriverRideInit` on reconnect, foreground, startup and the existing poll.
   Bind every await to `tripOwner/ownsTrip` (`src/stores/tripOwner.ts:31-53`) and the marker ID.
   Check row ID, driver, version and freshness before applying or clearing anything. A failed, null
   or stale read cannot authorize a charge. Retain the notice and offer a read-only check and support.
4. Reuse `settleEndedTrip` and the open-trip lifecycle (`useDriverRide.ts:246-248,301-345,392-429,658`).
   Account for its current `isAdvancing` guard and early return on equal versions. Route a confirmed
   charge through one summary path, including a disputed ride with `completed_at`. Use server fields
   (`src/utils/completedTrip.ts:10-25`), including zero fare, cash due, wallet split, wait and duration.
   Unbind GPS only on confirmed exit. A canceled or reassigned ride gets the correct notice. Keep a
   newer ride on screen. Clear the matching check after resolution, preserve unseen summaries until
   dismissed and suppress duplicate sound, summary and receipt side effects.
5. A still-active row can race an uncommitted write. Never auto-submit from it. While a call remains
   outstanding keep checking. Once the original call has settled and a fresh read still shows the
   same eligible active ride, explain the unconfirmed close and require a new explicit confirmation
   after another read. On restart with no local call handle, require a fresh check and the same
   explicit decision. A changed step requires reviewing the new state. Never infer cash collection.
6. Keep `awaiting_rider` distinct. Replace write polling with reads of the request and answer timestamps
   (`packages/api/src/services/_ride-projection.ts:24`, `packages/utils/src/finishRide.ts:41-49`).
   A fresh approval for the current request permits one guarded continuation of the agreed finish.
   Record that phase before dispatch so the same approval cannot trigger another call after a lost
   reply or restart. A rejection stops it. Preserve server timing and explicit cash consent. A lost
   cash response stays under reconciliation even if an older row still says awaiting. Test P.

## Driver copy

Add the same keys to `packages/i18n/src/locales/{es,en,pt}/driver.json`. Use existing localized
business reasons and step names. Replace obsolete instructions to tap immediately or promises of
automatic payment (`es/driver.json:175-176,405,453,1251-1252` and equivalents). Use the same
translations for visible and accessible feedback.

| Key | es | en | pt |
| --- | --- | --- | --- |
| `home.reconnecting` | Sin conexión · reintentando | Offline · reconnecting | Sem conexão · tentando novamente |
| `common.connection_required` | Necesitas conexión para continuar. | You need a connection to continue. | Você precisa de conexão para continuar. |
| `home.accept_unconfirmed` | No pudimos confirmar que aceptaste esta oferta. | We couldn't confirm that you accepted this offer. | Não foi possível confirmar se você aceitou esta oferta. |
| `home.offer_renewed` | Recibiste otra oferta para el mismo viaje. | You received another offer for the same trip. | Você recebeu outra oferta para a mesma viagem. |
| `trip.saving_step` | Guardando… | Saving… | Salvando… |
| `trip.pending_step` | Paso pendiente. Lo enviaremos cuando vuelva la conexión. | Step pending. We'll send it when you're back online. | Etapa pendente. Vamos enviar quando a conexão voltar. |
| `trip.confirmed_step` | El viaje cambió. El paso confirmado es «{{step}}». | The trip changed. The confirmed step is “{{step}}”. | A viagem mudou. A etapa confirmada é “{{step}}”. |
| `trip.charging` | Cobrando… | Charging… | Cobrando… |
| `trip.close_pending` | Cierre pendiente de confirmación | Checking whether the trip ended | Aguardando confirmação do encerramento |
| `trip.check_close` | Consultar estado | Check status | Consultar status |
| `trip.close_not_sent` | No pudimos guardar el cierre. No se envió la solicitud. | We couldn't save the trip closure. The request wasn't sent. | Não foi possível salvar o encerramento. A solicitação não foi enviada. |
| `trip.close_review` | El viaje sigue activo. Revisa el estado antes de confirmar otra vez. | The trip is still active. Check its status before confirming again. | A viagem continua ativa. Confira o status antes de confirmar novamente. |

## Acceptance and implementation order

One PR in the following small steps. Write each failing screen test first under
`apps/driver/src/screens/__tests__/`. Run it with only its test changes over the baseline, record
the missing UI or extra request, then make it pass. Avoid importing future modules in the red cases.
Existing tests for a working guard are regression coverage, not proof of a new failure.

Use `installFakeSupabase`, sign in a synthetic driver, serve versioned rows and count requests across
both RPC names. Follow `driverTripActions.screen.test.tsx:36-48,83,112-150,164-215`. That harness
bypasses the real confirmation sheet. Render the real Home, card, `DriverTripView`, sheet, hooks and
services for their respective cases. Reuse native stubs from `homeOfflineSheet.screen.test.tsx:19-35`
and `driverTripDistances.screen.test.tsx`, keeping ride actions real. Control NetInfo and sockets
locally. Reject a handler with `TypeError('Network request failed')`, hold a promise for a timeout or
change the fake row before dropping the response. Advance fake time inside the screen helpers. Reset
stores, listeners, pending memory and timers per case. Preserve storage only across a simulated restart.

1. **H, connectivity and locales** in `homeOfflineSheet.screen.test.tsx`. Leave Wi-Fi and map up,
   fail Supabase and emit unreachable. Assert the backend check configuration, immediate refresh,
   both labels, absence of searching, unchanged shift and disabled Connect when off shift. Restore
   reachability without toggling Wi-Fi. Master still shows searching. Check break and a business
   refusal as controls.
2. **A, offers** in `driverTripActions.screen.test.tsx`. Cut before the tap (reason and zero writes)
   and at the accept RPC (one write). Let the toast expire, remount or redeliver the same offer, then
   rearm it with a later expiry. Master loses the inline history. Cover an expired window, a rival
   winner, assignment after a lost reply, two quick taps and no automatic accept on reconnect.
3. **S, steps** in new `driverOfflineTrip.screen.test.tsx`. Parameterize en route, arrival, start
   and destination. Drop each RPC after tapping twice, hold the read, then remount. Assert the busy
   label, one saved step, unchanged confirmed status and visible pending state. Reconnect, confirm
   once or refuse a resend and show the reason. Deliver an older snapshot, then a newer reclaim to
   accepted on foreground. Only the latter changes the step and it explains why. Master lacks the
   persistent labels and silently logs resend refusals.
4. **F, both finish controls** in new `driverOfflineClose.screen.test.tsx`. Exercise the actual Yes,
   cash and footer buttons. Cut before and during dispatch, press twice before repaint, hold the
   response past 25 s and the read past 8 s. Assert visible charging, disabled controls, then a
   pending check, no queued second tap and no additional write after a minute. Test a definitive
   refusal, a changed status and a delayed distance read. Master shows only a spinner and retries
   regular completion. Update `src/hooks/__tests__/finishRidePhase.test.ts:29-43` to require a read
   on changed status. Land the shared claim, marker and read path together with these tests.
5. **P, recovery** in the same file and `tripSummary.screen.test.tsx`. For each path commit a mixed
   charge in the fake row, drop the reply and first read, then reconnect or restart. Assert a single
   payment request, one summary with server cash and wait, no replay and no premature GPS release.
   The GPS lost-reply summary already has coverage (`tripSummary.screen.test.tsx:174-181,218-235`). Assert
   the pending notice before restoring the network and after remount to make this a new regression test.
   Also drop before commit, return active then completed, and test a still-active ride requiring a
   fresh decision. Seed a legacy item before bootstrap. Master replays it. Cover failed storage,
   late results for another ride or account, cancellation, dispute, and awaiting, approval, refusal
   and cash fallback with a lost answer. Assert zero write polls while waiting and one continuation
   per approval. Replace the obsolete retry and enqueue expectations in
   `lateTripResults.screen.test.tsx:506-556` with equivalent ownership races during storage and reads.
   Adapt `driverTripActions.screen.test.tsx:490-505` to the pending notice. Keep the existing
   completed-error controls in `tripCompleteWaitFlow.screen.test.tsx:128-137,164-173`.

## Risks and open questions

- Which build, close path and offer window did the audit capture? The repository cannot identify
  those events or establish a double charge. Repeat both paths with Supabase blocked and map traffic
  available on a test device. Check safe areas, a collapsed sheet and screen reader feedback.
- A client read cannot prove an earlier transaction will never commit. The locked server state
  protects a deliberate later attempt. Automatic payment replay with a repeatable result would need
  a separately reviewed server request key and result lookup. This plan uses read-only recovery and
  explicit confirmation instead. No migration is proposed.
- A false offline signal can delay time-sensitive steps, especially Start. Preserve GPS buffering,
  server wait rules, the destination safeguard and foreground recovery. Verify that blocked REST
  traffic with a reachable health endpoint still leaves the affected action visibly unconfirmed.
- Fake responses prove request counts and presentation only. They cannot verify the deployed SQL,
  OS reachability timing or actual ledger entries. The SQL evidence above is from the repository.

## Verification commands for the reviewer

From the root, against files already present on the baseline

```bash
git log --oneline --grep=TG-113 -5
rg -n 'idle_status|isConnected|setOnlineStatus|getOnlineStatus' apps/driver/src/components/HomeBottomSheet.tsx apps/driver/src/components/OfflineBanner.tsx apps/driver/src/providers/app-providers.tsx
rg -n 'acceptRideWithEligibility|removeRequest|setPendingTripStep|completeRide|executeOrQueue|settleEndedTrip|resent step refused' apps/driver/src/hooks/useDriverRide.ts
rg -n 'queuedRef|finishWith|settleFromServer|setBusy' apps/driver/src/hooks/useFinishRide.ts
rg -n 'accept_ride_v2|rpcWithVersion|getTripById' packages/api/src/services/driver.service.ts
rg -n 'accept_ride_v2|update_ride_status_v2|driver_finish_ride|complete_ride_and_pay' supabase/migrations/00753_redispatch_on_driver_cancel.sql supabase/migrations/00731_ride_version.sql supabase/migrations/00744_ride_real_duration.sql
rg -n 'FOR UPDATE|ride_changed|awaiting_rider|cannot be completed|ride_payment:|cash_commission:' supabase/migrations/00697_driver_finish_ride.sql supabase/tests/00744/live-bodies.sql
node node_modules/typescript/bin/tsc --noEmit -p apps/driver
```

From `apps/driver`, existing tests, one file per invocation

```bash
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/homeOfflineSheet.screen.test.tsx
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/driverTripActions.screen.test.tsx
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/lateTripResults.screen.test.tsx
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/tripSummary.screen.test.tsx
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/tripCompleteWaitFlow.screen.test.tsx
node ../../node_modules/vitest/vitest.mjs run src/stores/__tests__/tripGate.test.ts
node ../../node_modules/vitest/vitest.mjs run src/hooks/__tests__/finishRidePhase.test.ts
```

After the new tests exist, from `apps/driver`

```bash
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/driverOfflineTrip.screen.test.tsx
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/driverOfflineClose.screen.test.tsx
```

The coordinator also checks the changed files, driver regressions and locale parity with
`node scripts/check-i18n-parity.mjs` from the root.

## Coordinator decisions (2026-12-14)

- **One PR, never split.** Finding 5 is part of the first and only PR: blocking the replay of old
  `ride.complete` queue entries, keeping them durably as pending checks, and the read-only recovery
  of both close paths. The shared queue starts processing at app start
  (`src/providers/app-providers.tsx`, `packages/api/src/lib/offlineQueue.ts`) and replays an old entry
  through `completeRide` with no tap, so a PR without step 5 would keep the automatic charge this task
  removes. (Plan review round 1, P1-01.)
- **No migration and no server request key.** Recovery stays read-only with an explicit new
  confirmation, as written in Risks. A repeatable server result is a separate ticket if a real double
  charge ever shows up.
- **Never retry a charge on its own.** Removing the three attempts, the queue write for
  `ride.complete` and the automatic retry on a changed status is the point of this task, not a side
  effect. A lost reply always becomes a read of the ride.
- **Copy in tú**, es/en/pt, with the existing `copyTuteo` and `copyAccents` guards passing.
- **Release:** JavaScript only. It ships with the driver app in release 2.0.0; no OTA before that.
- **Device check before merge:** cut Supabase traffic on a test device (map still reachable), then
  accept an offer, arrive, start, finish by GPS and by the footer. This runs outside the PR CI.

## Plan review

Work ID `tg113d-plan`, areas dispatch and money.

- Round 1: BLOQUEADO. P1-01: the coordinator decision allowed finding 5 in a second PR, which would
  keep the automatic replay of old `ride.complete` entries. Fixed: one PR, finding 5 required.
- Round 2: FIX_CONFIRMADO for P1-01 (commit a1d8a2d5f). No other findings.
