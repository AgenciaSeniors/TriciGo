# TG-145 part B: useful panel records, ride evidence and readable details

Date: 2026-12-14. Ticket: TG-145 (panel audit 2026-12-08, N15). App: admin panel (`apps/admin`).
Status: draft for Claude and the subsequent opposite-model plan review, before implementation.
Plan review: `cross-plan-tricigo`; implementation review areas: `access`, `dispatch`, `money`
(`docs/review/areas.json:112`, `:153`, `:214`). This document changes no application code or database objects.

## Goal

Make `/rides/[id]`, `/users/[id]` and `/drivers/[id]` useful investigation records, including the separate
marketing records. Show the available ride evidence, recent rides and wallet entries, honest missing-data states,
readable fraud details, an accessible submissions link and automatic framing of visible live-map points.

Build on TG-145 part A (`claude/tg145a-panel-people`, PR #1532, not yet merged): keep `PersonCell`, the explicit
person FK embeds and the links between user and driver records. Do not implement that work again. Read the part A
plan at `docs/superpowers/plans/2026-12-14-tg145a-panel-people.md`; the evidence below describes this worktree,
including its existing part A code, rather than assuming all of that plan was implemented.

## Out of scope

- `/users`: replace the admin-only Administradores tab with Equipo covering the four panel roles, after TG-146 part B.
- `/users`: email search and `postgrestQuote` protection for free text containing a comma, after TG-146 part B.
- `/rides`: search by name and phone, after TG-146 part B.
- `/rides`: Mixto and Mensajería filters, after TG-146 part B.
- `/rides`: flag impossible distances, after TG-146 part B.
- TG-146 part B list pagination and its files: `2026-12-14-tg146b-server-paging.md` is absent from this worktree.
- Dispatch actions, approval rules, fares, refunds, wallet writes, permissions expansion and database migrations.

## Evidence (audit 2026-12-08, N15, checked against this worktree)

References are repository-relative `file:line` locations in the starting tree. They are not live database evidence.
The role provider is actually `apps/admin/src/lib/panelRole.tsx:15`, not `panelRole.ts`: it shapes the UI;
RLS and RPC gates still decide access. Route access is in `packages/utils/src/adminPanelAccess.ts:21`, `:55`, `:138`;
`detail.full` includes the operator (`:210`), while marketing uses the read-only branches. Unknown/loading roles
must not start privileged reads.

### Current record and page readers

| Surface and entry point | API service and present reads | Panel roles opening it |
| --- | --- | --- |
| `/rides/[id]`, `apps/admin/src/app/rides/[id]/page.tsx:111` | `admin.service.ts:1539`, `getRideDetail`: `rides` through `readRideWithGuest`, `ride_transitions`, latest `ride_pricing_snapshots`; `driver_profiles`, `users`, `delivery_details` with `ops_delivery_details` fallback, `ride_messages` (`:1565`, `:1604`, `:1633`). | admin, super_admin, operator use the full record; marketing uses the next row. |
| `components/panel/RideDetailReadOnly.tsx:30` | `panel-read.service.ts:367`: `panel_rides`, `ride_transitions` ascending, latest pricing snapshot, `users`, `panel_driver_profiles`; no chat, codes or coordinates. | marketing; mounted by the ride page's `detail.full` branch. |
| `/users/[id]`, `apps/admin/src/app/users/[id]/page.tsx:130`, `:643` | `admin.service.ts:1364`, `getUserDetail`: `users`, `wallet_accounts`, latest 20 `wallet_transfers`, latest 10 `cancellation_penalties`, completed `rides` limited to 10,000; work wallet for drivers. Review summary is a separate read. | admin, super_admin, operator; marketing uses the next row. |
| `components/panel/UserDetailReadOnly.tsx:54` | `panel-read.service.ts:437`: `users` and at most 10,000 `panel_rides` with status/fare, without order, reduced into counts and spend. `DriverProfileLink` reads `panel_driver_profiles` by `user_id` (`UserDetailReadOnly.tsx:24`). | marketing. |
| `/drivers/[id]`, `apps/admin/src/app/drivers/[id]/page.tsx:196` | `admin.service.ts:371`, `getDriverDetail`: `driver_profiles` with `users` and work-wallet embed, one active `vehicles` row, latest 100 `driver_documents`, latest 20 `driver_score_events`. Separate selfie checks, review summary, contract, `driver_churn_risk`, account history and `ops_vehicles` reads (`page.tsx:182`, `:198`, `:213`). | admin, super_admin, operator; marketing uses the next row. |
| `components/panel/DriverDetailReadOnly.tsx:31` | `panel-read.service.ts:402`: `panel_driver_profiles`, latest 100 `panel_driver_documents`, latest 20 `driver_score_events`, `panel_driver_churn_risk`; `ReviewsReadOnly` separately reads reviews/summary. | marketing. |
| `/fraud`, `apps/admin/src/app/fraud/page.tsx:49` | `fraud.service.ts:13`, `getFraudAlerts`: `fraud_alerts` with part A's optional `user:users!fraud_alerts_user_id_fkey(...)`, created descending, screen limit 100. No `panel_*` view. | admin, super_admin, operator; marketing cannot open it. |
| `/pois`, `apps/admin/src/app/pois/page.tsx:67` | `poi.service.ts:116`, `list`: `admin_list_pois`, page size 50, server `total_count`; underlying POI catalog. No `panel_*` view. | admin, super_admin, marketing; operator cannot open it. |
| `/pois/submissions`, `apps/admin/src/app/pois/submissions/page.tsx:68` | No API service today: direct `list_poi_submissions({p_status, p_limit:100, p_offset:0})`, reading `cuba_pois_submissions`. | admin, super_admin, marketing; marketing read-only; operator cannot open it. |
| `/live-map`, `apps/admin/src/app/live-map/page.tsx:171` | `adminService.getRides({status},0,100)` for each active status (`admin.service.ts:612`, `rides`), plus `getOnlineFleet` (`admin.service.ts:1982`, `admin_get_online_fleet` with `vehicles` enrichment). No `panel_*` view. | admin, super_admin, operator; marketing cannot open it. |

All service paths in this table are under `packages/api/src/services/`; all component paths under `apps/admin/src/`.
Ancillary history, document signing and existing actions keep their current services; this plan does not redesign them.

### Repository access evidence, including later policy changes

| Reading | admin / super_admin | operator | marketing | Repository authority |
| --- | --- | --- | --- | --- |
| Other people's `users` rows | yes | yes | yes | `00109_admin_rls_select_policies.sql:15`; dynamic `users_select_marketing` in `00642_marketing_role_permissions.sql:223`; dynamic operator policy in `00668_operator_role_base.sql:163`, `:175`. |
| Safe rides and driver records | yes | yes | yes, through views only | Views created in `00642:262`, expanded in `00663_marketing_wider_view.sql:46`, `:77`, `:99`, `:128`; grants at `00663:170`. `00668:196` onward patches their gates to add operator. |
| Transitions, pricing snapshots, reviews | yes | yes | yes | Existing admin policies; marketing additions in `00663:203`, `:208`; operator loop `00668:163`, `:166`. |
| Wallet accounts, entries, transactions | yes | yes, read-only | no general access | `wa_select`, `lt_select`, `le_select` in `00001_initial_schema.sql:574`; operator additions `00668:165`; `00627_admin_money_through_rpcs.sql:49` removes money writes, not those SELECT policies. |
| Arbitrary ride GPS trail | yes | no general policy | no general policy | Last change to `rl_select`: `00703_trail_read_current_driver_only.sql:52`, not initial `00001:593` or `00295:138`. Admin branch is `is_admin()`; remaining branches are the ride's own rider/current driver. `is_admin()` remains admin/super_admin only (`00592_is_admin_anon_safe.sql:33`). |
| All offers for a ride | yes, assist RPC | yes, assist RPC | no | `00628_support_assisted_matching.sql:727`, gate patched to `is_ops_staff()` by `00668:310`; direct `ride_offers` policy `00120_ride_offers.sql:44` admits the recipient driver or admin, not general operator. |
| Other vehicles with the same plate | yes, `ops_vehicles` | yes, `ops_vehicles` | no RPC access | `00745_multi_vehicle_drivers.sql:1255`, `:1267`, `:1288`; marketing gets only the chosen vehicle's safe fields in `panel_driver_profiles`, not `vehicles`. |
| POI submissions | yes | route denied | yes, read-only | Original RPC `00303_pois_submissions.sql:355`, gate extended to marketing in `00663:251`; no operator route or permission is added here. |

The seven `panel_*` views deliberately read as their owner with a role gate; do not change `security_invoker`, add GPS
columns, embed relationships that do not exist on the views, or bypass them for marketing. `CLAUDE.md:3265` and
`:3280` explain this exception. `00668` explicitly omits `ride_location_events` and `ride_offers` from its policy loop.
Thus the prose in `CLAUDE.md:3314` about the operator's full detail is not evidence of a trail SELECT grant.
No permissions or deployed function bodies were inspected against a service for this draft.

### Specific findings and existing fixes

- **Trail source and representation.** `ride_location_events` stores `location geography(Point)` and `recorded_at`,
  not latitude/longitude columns (`00001:348`). Its ride/time index already exists (`:358`).
  `location.service.ts:121` only reads the latest point. `_postgis-point.ts:1`, `:45` already decodes EWKB, WKT,
  GeoJSON and coordinate objects and rejects invalid points. `received_at` is server time from `00659`; plotting uses
  the device's `recorded_at` (`CLAUDE.md:2857`). The current-driver rule is explicit at `CLAUDE.md:2720` and in
  `00692_trail_current_driver_only.sql:73`: use current driver's points, all points only when ride.driver_id is null.
- **Existing track RPC is not a known contract.** The repository patches `admin_get_ride_track(uuid)` in `00692:73`
  but contains no complete CREATE body, return shape or original grant for it. No API service calls it. Do not invent
  its response or assume the operator may call it. Use the table-backed admin read described below.
- **Map precedent.** `live-map/page.tsx:35` uses dynamic `react-leaflet` with `ssr:false`, tiles, markers and popups;
  fixed island center/zoom are at `:82`, used at `:421`. There is no fit-to-points effect. `CLAUDE.md:2076` names
  `/fleet` as another precedent, but there is no `apps/admin/src/app/fleet/page.tsx` in this tree; use `/live-map`.
- **Sent offers.** Asistir calls `rideAssistService.getAssistContext(id)` at `rides/[id]/assist/page.tsx:86`; the
  service calls `admin_ride_assist_context(p_ride_id)` at `ride-assist.service.ts:373`. SQL at `00628:762` reads
  `ride_offers`, joins driver profiles/users, orders `offered_at DESC`, has no offer limit and no active-status gate.
  `00683_support_ride_owner.sql:1095` adds owner information; `00738_support_actions_truth.sql:71` adds
  `last_sent_at` from support actions (resends keep `offered_at`). UI at `assist/page.tsx:332` renders the offers.
  The unique `(ride_id,driver_profile_id)` at `00120:31` means these are current per-driver offer rows, not a complete
  event log of every resend. `openAssist` at `assist/page.tsx:151` is a separate action and must not run in a record.
- **Two ride chronologies.** Full detail renders transitions from `ride_transitions`, ordered `created_at ASC`
  (`admin.service.ts:1548`, `rides/[id]/page.tsx:635`), then a second chronology from the ride's stored timestamps
  (`page.tsx:658`). The latter has created, accepted, driver arrived, pickup, completed and canceled but omits arrived
  at destination. Marketing already has a single transition card (`RideDetailReadOnly.tsx:130`).
- **Available history query patterns.** `adminService.getRides` (`:612`) and `panelReadService.getRides` (`:302`)
  order `created_at DESC` with default range 0..19, but neither supports a person filter (`_search.ts:46`).
  They cannot supply a person's history by filtering one downloaded page. `getUserDetail`'s 20 `wallet_transfers`
  (`admin.service.ts:1379`) are gifts/transfers, not the ledger. Part A's `getAdminTransactions` (`:736`) reads
  transaction entries/accounts/owners, range 0..19, ordered descending; its positive-leg sum (`:766`) is transaction
  gross, not this person's signed movement. `walletService.getTransactions` (`wallet.service.ts:118`) uses
  `get_my_wallet_transactions`; that RPC is for the caller's own account, not a panel record of another person.
- **Partial financial totals already exist.** `admin.service.ts:1394`, `:1406` and `panel-read.service.ts:441`, `:453`
  sum bounded ride results and present lifetime spend. A server row cap can truncate even `.limit(10000)`.
  Do not carry this calculation into the new history or treat a 20-row history as a lifetime total.
- **999 days.** `00286_driver_churn_risk_net_earnings.sql:51` emits sentinel 999 for no completed ride. Full driver
  detail prints it verbatim (`drivers/[id]/page.tsx:1323`). Marketing already intercepts values >= 999
  (`DriverDetailReadOnly.tsx:110`), but that also mislabels a real long absence. `CHURN_NEVER_RODE_DAYS` lives at
  `panel-read.service.ts:173`. `getDriverChurnRisk` currently swallows errors as null (`admin.service.ts:950`).
- **5.0 without ratings.** Driver metrics print cached `profile.rating_avg` (`drivers/[id]/page.tsx:1224`), and
  marketing treats any positive cache as a rating (`DriverDetailReadOnly.tsx:92`). The initial driver cache defaults
  to 5 (`00001_initial_schema.sql:69`); `get_review_summary` also defaults to 5.00 but
  returns an authoritative `total_reviews` (`00026_rider_rating.sql:11`). `reviewService.getReviewSummary`
  (`review.service.ts:225`) expects a **users.id**; full driver detail currently passes the profile id (`page.tsx:199`).
  `ReviewsReadOnly.tsx:47`, `:81` already reads by user id and handles a genuinely empty review list separately.
- **Missing account name.** Both full and marketing user headers use `users.full_name || '—'`
  (`users/[id]/page.tsx:247`, `UserDetailReadOnly.tsx:86`); driver headers do likewise for their user/view name
  (`drivers/[id]/page.tsx:563`, `DriverDetailReadOnly.tsx:78`). `DriverProfile` and `CustomerProfile` have no separate
  account-name field (`packages/types/src/driver.ts:12`, `user.ts:69`). `users.full_name` is already the public account
  name; original signup copies `auth.users.raw_user_meta_data.full_name` (`00001:634`). No panel reader here exposes
  another person's current Auth metadata. Part A's `personLabel` (`PersonCell.tsx:21`) supplies an existing readable
  name/phone/real-email/id fallback; it does not retrieve a missing Auth name.
- **Two document counts.** `drivers/[id]/page.tsx:508` counts verified/all latest uploaded types and prints X/Y at
  `:674`; `:517`, `:525` counts verified mandatory types out of five and prints approval progress at `:610`.
  Optional operating licenses affect the first but not the second; reuploads are deduplicated by type in
  `admin.service.ts:446` and `panel-read.service.ts:419`. The five mandatory types include slots not uploaded yet.
  Multi-vehicle docs also exist, so the record's per-type count is not a count of every file on every vehicle.
- **Repeated plates already have a UI.** Full detail calls `loadDriverVehicles` (`drivers/[id]/page.tsx:97`), renders
  `VehicleReviewCard` (`:936`), and that component already shows a repeated badge and linked other accounts
  (`components/vehicles/VehicleReviewCard.tsx:336`, `:375`). `vehicleReviewService.getDriverVehicles` calls
  `ops_vehicles({p_driver_id})` (`vehicle-review.service.ts:128`). `same_plate` comes from server-normalized plate
  comparison, excludes the same driver and removed peer vehicles (`00745:1066`); no new duplicate scan is needed.
- **Fraud is partly readable already.** Part A's person cell is present (`fraud/page.tsx:103`). The detail uses
  `fraudDetailText` (`:140`, `lib/labels.ts:499`), which only accepts primitive values with five known keys and drops
  others. The column is hidden below lg (`:143`). Known producer keys are in `00013_fraud_wallet_freeze.sql:129`,
  `:142`, `:156`; do not claim arbitrary JSON is already fully explained.
- **POI part A gap.** Submissions still show only `submitter_role` (`pois/submissions/page.tsx:214`); their type has
  `submitted_by` but no person (`:26`). `00303:55` references `auth.users`, not `public.users`, so there is no public
  users FK embed to add. The RPC returns no person name (`00303:359`). `/pois` header (`pois/page.tsx:307`) has no
  submissions link. Keep this as work remaining, despite its inclusion in the part A plan.

## Design

1. **Independent section reads and role boundaries.** Use a small shared record-section state with loading, ready,
   empty and unavailable states. A section owns its request or receives a service result with an explicit unavailable
   flag; secondary errors never reject the main record request. Handle both rejected promises and Supabase
   `{data:null,error}` replies. Clear results on record-id changes, discard late replies and provide localized retry
   for a failed read. Reuse `useRequestGuard` where already present. Refresh sections when the record refreshes or an
   existing relevant action succeeds. No new realtime channel is needed. Main-record absence/errors keep today's
   not-found/error behavior; the guarantee concerns auxiliary sections. Keep the marketing components as separate
   consumers of safe readers. Restricted sections show `panel_view.not_available` ("No disponible") without starting
   a forbidden query. Do not interpret RLS's successful empty response as proof of permission.

2. **Ride map and GPS trail.** Add `components/panel/RideRecordMap.tsx` using existing Leaflet dependencies,
   dynamically loaded with `ssr:false`, and a shared `components/maps/MapFitBounds.tsx` helper. Display distinct pickup
   and destination markers plus the actual GPS polyline; an endpoint connection is not evidence of a driven route.
   Decode the raw full-detail pickup/dropoff geography with `_postgis-point.ts` in `admin.service.ts`; return optional
   normalized map points alongside the existing result, without changing `Ride` globally or injecting `(0,0)` for
   missing data. This also avoids relying on the raw row's cast to `Ride` (`admin.service.ts:1563`).

   Add `locationService.getRideTrack(rideId,currentDriverId)` for admin/super_admin only at the caller. Query
   `ride_location_events.select('id,driver_id,location,recorded_at')`, `eq('ride_id',rideId)`, and, when assigned,
   `eq('driver_id',currentDriverId)`; order `recorded_at ASC`, then `id ASC`. Read pages of 500 via `range`, stopping
   on a short page; at 5,000 valid/raw rows stop with an explicit partial-trail flag, never a claim of completeness.
   A failed continuation makes the trail unavailable; do not draw a misleading prefix as the whole track. Reuse
   `parsePostgisPoint` rather than inventing latitude fields. Break the line at invalid points rather than connecting
   across them. Test the current-driver filter and the null-driver case. Guard results by ride id **and driver id**
   so a reassignment cannot draw the former driver's pending response.

   Operator gets the map's endpoints from the full ride read but a trail section marked No disponible, with no trail
   SELECT; marketing gets No disponible for map/trail and no coordinates or raw ride request. A denied admin query or
   bad/missing map points affects that subsection only; addresses, people and the chronology remain readable.
   Successful zero GPS rows means "Sin rastro GPS", including old tracks removed by retention
   (`00342_data_retention_policy.sql:40`, 90 days), not proof that the ride never moved. One point is a marker, zero
   points keeps available endpoints. No distance, wait charge or fare is recomputed from this visualization.

3. **Sent offers in the ride record.** Add `components/panel/RideRecordOffers.tsx`, call the existing read-only
   `rideAssistService.getAssistContext(id)` independently for admin/super_admin/operator and render only `offers`.
   It works for searching, active and closed rides because this reader has no status gate. Do not mount Asistir,
   call `openAssist`, change support ownership or send an offer on record open. Keep the server order, driver profile
   links through `PersonCell`, localized stored status, first sent time, optional last sent time, expiry and response
   time. Missing `last_sent_at` on pre-00738 servers uses `offered_at`. Label as sent offers, not every delivery/push
   attempt; do not synthesize expiry from the browser clock. Marketing sees No disponible without the RPC. Missing
   function, forbidden response, malformed/null context or HTTP failure yields No disponible in this card; successful
   `offers:[]` gets its own empty message. No new direct `ride_offers` read or permission is needed.

4. **One ride chronology.** Keep the transition log, including repeated states, reason and event time. Remove the
   full record's separate timestamps grid. Include a clearly labelled request-created item from `ride.created_at`
   without duplicating a matching initial transition. Successful empty transition log can show known ride timestamps
   as a labelled "stored times" fallback, including `arrived_at_destination_at`, with no invented transitions.
   A failed transition read shows No disponible, not an empty/successful history. Update `getRideDetail` in both
   services: full detail currently swallows the transition error, marketing currently throws it (`panel-read:377`).
   Return an explicit section flag and keep the ride. A shared `components/panel/RideRecordTimeline.tsx` renders both
   records. Retain the existing localized cancellation explanation outside the removed grid; do not expose raw
   stored cancellation codes in its replacement. This is a read/presentation change, with no ride writes.

5. **Recent rides on both person records.** Add dedicated methods to `panelReadService`, not new arguments to the
   list methods or `_search.ts`: `getRecentRidesForUser(userId,page=0)` and
   `getRecentRidesForDriver(driverProfileId,page=0)`. Use `panel_rides` for every panel role, selecting only
   `id,created_at,status,customer_id,driver_id,service_type,ride_mode,pickup_address,dropoff_address`.
   `cancellation_fee_cup` does not exist in `panel_rides` (`00663:46`). Display code/date, route, type and state,
   linking to `/rides/<id>`; omit monetary columns rather than misstate a charge from an incomplete projection.
   Filter by `customer_id = users.id` for
   "Viajes como pasajero" and `driver_id = driver_profiles.id` for "Viajes como conductor". Order `created_at DESC`,
   then `id DESC`, range `page*20..page*20+19`. Include load-next/previous controls, no invented total pages. An empty
   first page is "Sin viajes"; an empty next page is an end-of-history state. Never filter a global page locally.

   Shared `components/panel/RecordRides.tsx` mounts in full and read-only user/driver records. The user record is
   explicitly passenger history; a driver user's driving history remains reachable through part A's driver-record
   link. The driver record shows driving history, with the user-record link for passenger history. A read failure is
   No disponible in that card; marketing uses the same safe projection and links with no management actions.

   Replace the bounded aggregate read in `panelReadService.getUserDetail` with independent exact server counts on
   `panel_rides`: `select('id',{count:'exact',head:true}).eq('customer_id',userId)`, separately for all, completed and
   canceled. Do not derive counts from the history's 20 rows. Failed counts leave only those metrics unavailable.
   Remove the bounded lifetime-spend reduction in both `getUserDetail` readers. Return an unavailable spend value
   and show No disponible for lifetime ride spend until a suitable server aggregate exists. Do not substitute wallet
   outflow for ride spend, or `users.total_spent` (already identified as a dead cache at `admin.service.ts:1392`).
   Keep current server-maintained ride metrics where they already exist; do not equate them with the page length.

6. **Wallet movements, scoped to the account.** Add `adminService.getRecordWalletEntries(userId,accountType,page=0)`
   rather than changing the global wallet list or reusing the own-account RPC. First read
   `wallet_accounts.select('id,account_type').eq('user_id',userId).eq('account_type',accountType).maybeSingle()`.
   Then read `ledger_entries` with
   `id,account_id,transaction_id,amount,balance_after,created_at,transaction:ledger_transactions!ledger_entries_transaction_id_fkey(id,type,status,reference_type,reference_id,description,created_at)`,
   `eq('account_id',account.id)`, `order('created_at',{ascending:false})`, `order('id',{ascending:false})`, range
   `page*20..page*20+19`. Existing account/time index and FK support this (`00001:194`, `:203`). A missing transaction
   embed must not discard its entry: no `!inner`; render metadata No disponible while preserving signed amount.

   `components/panel/RecordWalletEntries.tsx` shows one server ledger entry per row, signed amount and, if displayed,
   that entry's stored `balance_after`, not the global transaction gross or an inferred net. Use the account's existing
   currency convention/formatters. No client sum, period subtotal, running balance or lifetime financial total.
   In user records offer customer_cash, and tricicoin for driver accounts; in driver records default to tricicoin,
   using **profile.user_id**, never the driver profile id. Keep the existing gifts/transfers card distinctly labelled;
   it is not the movement list. Never use `created_by` to attribute a wallet entry.

   Admin/super_admin/operator get these read-only entries under existing policies. Marketing gets a No disponible
   section and makes no wallet, ledger or own-wallet RPC call. Distinguish no wallet/no entries after a permitted
   successful read from permission/HTTP failure (No disponible). Wallet lookup and entry queries have independent
   failure handling from the person record. Do not add wallet actions for the operator; existing money capabilities
   and RPCs remain as they are.

7. **Honest names, ratings and no-trip states.** Reuse part A's `personLabel` in the four user/driver headers and
   breadcrumbs with the already read `users`/view account fields, trimmed. No new Auth API call or inferred name from
   email. If the audit meant a name existing only in Auth metadata, that is an open question, not a claimed fix.

   Use `reviewService.getReviewSummary(users.id)` in both driver versions to decide the metric: `total_reviews===0`
   means "Sin calificaciones", positive count permits the server average, and a failed read means No disponible.
   Fix the full driver's current profile-id argument. Keep the summary (not just top tags) to avoid duplicate reads
   where feasible. `ReviewsReadOnly` already isolates errors; retain that behavior and align empty wording in these
   records without making its recent-review slice the authority for the rating count. User records must not gain a
   synthetic 5.0 metric. Test a real average of 5.0 with a positive count as distinct from the default.

   For days since last completed ride, use an independently scoped latest completed `panel_rides` read for the driver:
   `select('id,completed_at').eq('driver_id',profile.id).eq('status','completed')`, order `completed_at DESC` with nulls
   last, then `id DESC`, limit 1. No row means "Sin viajes"; a null date/failure means No disponible; an existing date
   gives elapsed days using the panel's date convention. Do not infer "never rode" just from 999 or >=999. Keep the
   server risk score; only its absence-days caption changes. Preserve null/error distinction when loading churn
   (`getDriverChurnRisk` currently loses it); do not let the churn failure hide the independent last-ride caption.

8. **Documents and plates.** Keep the server approval behavior and required types. Make both counts explicit:
   "Obligatorios verificados: {{done}} de {{total}}" for the five mandatory latest types, and
   "Tipos subidos verificados: {{done}} de {{total}}" for all uploaded latest types, including optional types.
   Explain that the latter counts types on this profile, not vehicle files. Reuse the same latest-by-type calculation
   for the full and marketing display (safe metadata only for marketing); do not change approval eligibility or move
   vehicle review. Add deterministic `id DESC` after `uploaded_at DESC` in both document readers.

   The existing 100-row limit can hide a type behind many reuploads. Request exact count with the existing document
   select; if total exceeds returned rows, or count is missing/error, mark the **summary counts** unavailable rather
   than claim completeness. Leave available document rows and vehicle cards visible. Add section flags instead of
   turning a document read error into a blank page (`panel-read.service.ts:417`). A failed score-event auxiliary read
   must likewise not erase the driver. Do not broaden this task into new approval gates.

   Plate badges/peer links already exist: retain them and add a regression fixture using `same_plate`, including a
   non-active but non-removed peer. Use existing `ops_vehicles`; no whole-fleet scan, new normalization or index.
   When that RPC is missing/fails, keep the legacy vehicle card but explicitly show No disponible for the repeated
   plate check. Marketing also gets No disponible for that check and no `ops_vehicles`/raw `vehicles` read; its view
   cannot determine duplicates. No changes to `VehicleReviewCard` are needed unless tests reveal a display gap.

9. **Readable fraud details.** Keep the existing `PersonCell` and list query. Add a small
   `components/panel/FraudAlertDetails.tsx`: labelled, wrapping fields for supported producer keys using
   `FRAUD_DETAIL_LABEL`/i18n, plus an accessible disclosure when other detail fields exist. The disclosure renders
   escaped, indented JSON as secondary technical evidence, with wrapping/scrolling and a size bound; the primary
   explanation is never `[object Object]`, raw JSON or a raw snake_case key. Unknown shapes get a localized
   explanation; null/invalid details get No disponible. Preserve falsy values such as 0 and false in evidence.
   Make detail access available on narrow screens by placing it in a visible cell/disclosure, without changing
   shared `DataTable`. This requires no new read; a malformed detail must not break other alerts or resolve actions.
   No new service API or fraud-detection behavior is needed.

10. **POI submissions navigation and people.** Add a localized `/pois/submissions` link to `/pois` for roles allowed
    to open it, including marketing even without `pois.act`. Move the existing list read, unchanged in limit/status,
    into `poiService.listSubmissions(status)` and a typed result local to that service. Keep approval/rejection behavior.
    After the 100-row RPC response, batch unique `submitted_by` ids into a separate
    `users.select('id,full_name,phone,email,role').in('id',ids)` lookup; at most 100 ids, no request for an empty batch.
    Attach optional person data and render `PersonCell` linking to `/users/<submitted_by>` regardless of submitter
    role (that id is a user id). There is no FK embed on the RPC. A failed/hidden person lookup retains submissions
    and part A's readable id fallback plus a No disponible indication for unavailable attribution. List RPC failure
    stays local to the submissions list with retry and leaves navigation available. Marketing sees names and links,
    but no approval/rejection buttons. Operator gets no new POI link or route access.

11. **Frame visible live-map points.** Reuse `MapFitBounds` for the ride map and `/live-map`. Supply exactly the points
    actually drawn: drivers from the selected driver state when the driver layer is on, and parsed pickup points of
    filtered rides when the ride layer is on (`live-map/page.tsx:436`, `:464`). Reject nonfinite/out-of-range points;
    expose the existing pure `parsePostgisPoint` decoder through the API package and use it for both drawing and
    framing raw ride pickups, replacing the page's incomplete object-only parser (`:85`). Keep `getRides` and its
    list contract unchanged. For two or more distinct points use
    `fitBounds` with padding and maximum zoom; one point uses a bounded zoom; zero points keeps the current/default
    island viewport. Fit when data first becomes available or the operator changes a layer/filter. Preserve manual
    pan/zoom on ordinary 30-second refreshes; offer a localized "Encuadrar puntos" action to fit again. A layer failure
    leaves the other available layer usable and frames its visible points. Do not change marker sizing/status logic
    or fit to hidden rows. No new backend read or permission is required.

## Files

Only this plan is created by the drafting task. The following is the proposed implementation footprint:

- `packages/api/src/services/admin.service.ts`: isolated detail-section availability, normalized map points, scoped
  wallet-entry reader, removal of bounded ride-spend sum and explicit churn availability.
- `packages/api/src/services/panel-read.service.ts`: scoped recent/last-completed rides, exact counts, section flags,
  honest spend, deterministic document order and completeness metadata. Leave list methods unchanged for TG-146.
- `packages/api/src/services/location.service.ts`: paged current-driver trail reader, using `_postgis-point.ts`.
- `packages/api/src/index.ts`: expose the existing pure point decoder for the live-map consumer; no new dependency.
- `packages/api/src/services/poi.service.ts`: typed submissions list and optional batched attribution.
- `packages/api/src/services/ride-assist.service.ts`: reuse `getAssistContext` as-is; no production edit expected.
- `apps/admin/src/app/rides/[id]/page.tsx`: map, offers, one chronology and independent errors.
- `apps/admin/src/app/users/[id]/page.tsx`, `apps/admin/src/app/drivers/[id]/page.tsx`: histories, missing-data
  metrics, labelled document counts, account-name fallback and optional-read handling only.
- `apps/admin/src/components/panel/{RideDetailReadOnly,UserDetailReadOnly,DriverDetailReadOnly,ReviewsReadOnly}.tsx`:
  marketing parity within safe projections, unavailable sensitive sections and honest rating/aggregate states.
- New `apps/admin/src/components/panel/{RideRecordMap,RideRecordOffers,RideRecordTimeline,RecordRides,RecordWalletEntries,FraudAlertDetails}.tsx`
  and `apps/admin/src/components/maps/MapFitBounds.tsx`; section state/document summary helpers beside consumers as
  needed, without extracting unrelated page logic. Reuse `PersonCell.tsx` unchanged.
- `apps/admin/src/app/fraud/page.tsx`, `apps/admin/src/app/pois/page.tsx`,
  `apps/admin/src/app/pois/submissions/page.tsx`, `apps/admin/src/app/live-map/page.tsx`: only the features above.
- `packages/i18n/src/locales/{es,en,pt}/admin.json`: new labels, unavailable/empty/retry/partial states and explanations.
- Tests under `packages/api/src/services/__tests__/` and `apps/admin/src/screens/__tests__/` as listed below;
  focused map-helper tests beside the new component. Shared types can stay service-local; update API exports only
  if a new type needs exporting. No dependency/configuration or `packages/types` change is currently required.
- Do not touch `DataTable.tsx`, `FilterBar.tsx`, `DataTablePagination.tsx`, `/users/page.tsx`, `/rides/page.tsx`,
  `_search.ts`, other TG-146 list surfaces or `supabase/migrations/` and `supabase/tests/`.

## Risks

- **Operator GPS access is incomplete.** Latest `rl_select` (`00703:52`) does not admit arbitrary operator reads.
  Default here: endpoints map plus No disponible trail. If full GPS for operator is required, stop that expansion
  for a separately numbered migration/policy rehearsal and refreshed cross-plan review; no number is chosen here.
  Reusing the incompletely documented track RPC is not a proven alternative. Marketing GPS remains excluded.
- **Lifetime spend has no established complete server aggregate for these records.** The current bounded sums
  (`admin.service.ts:1406`, `panel-read.service.ts:453`) are unsafe. No-migration alternative selected: unavailable
  lifetime spend, exact server ride counts and bounded histories with no financial totals. A new aggregate RPC/view
  would require its own access/money review and migration number; do not quietly reuse wallet totals.
- **Auth-only account name is not available through known readers.** No-migration alternative selected: public
  `users.full_name`, then existing phone/real-email/id fallback. A new server projection/RPC for another person's Auth
  metadata would require explicit scope and access review; never ship privileged Auth credentials to the browser.
- **Document counts can be incomplete.** Existing 100-row reads and per-type dedup do not cover unlimited vehicle
  files (`admin.service.ts:398`, `:446`). Exact raw-row count detects truncation; no-migration fallback is unavailable
  summary, retaining rows. Exact latest-by-type summaries at scale may need a server projection/index; no migration
  is proposed, and this plan does not change approval's five required types.
- **Plates and schema rollout.** `ops_vehicles` is gated and may be absent (`drivers/[id]/page.tsx:97`). Keep the
  existing vehicle fallback and mark duplicate verification unavailable. Marketing cannot reconstruct the result
  from its chosen-vehicle view. Any new safe duplicate view is separate work; do not add a permissive vehicles policy.
- **Trail completeness, retention and reassignment.** Admin RLS sees all drivers, so the service must filter by the
  current driver itself (`00692:77`). Long tracks get an explicit partial label, failed pages become unavailable,
  old tracks can be pruned, and a role/id change must cancel or ignore pending results. The existing ride/time index
  supports the initial query; if representative measurements later require another index, keep the bounded reader
  and request a numbered follow-up instead of adding an unreviewed migration.
- **Pagination and caps.** Offset pages can shift under concurrent inserts; this is a recent-history viewer, not a
  reconciled statement. Stable secondary order avoids ties; no end-of-history or total is inferred from amounts.
  Exact count errors/absence are unavailable. Do not reuse record history as an export of all money.
- **Fraud shape and responsive visibility.** Unknown payloads are not interpreted as evidence of a known fraud
  condition. Escape technical values, bound output and keep the disclosure accessible below lg. Do not change global
  table breakpoints or accidentally nest a person link inside a button.
- **Part A and TG-146 coordination.** References include unmerged part A. Reconcile against its final result before
  implementation; retain its tests. Dedicated record methods avoid the TG-146 list contracts. Review any remaining
  shared-service conflict with the coordinator before editing that code; never overwrite its work.
- **Fake backend limits.** jsdom/fake Supabase proves requests, UI and fallback behavior, not Postgres RLS or actual
  Leaflet/browser geometry. Record those limits; do not claim database/live-map permissions were executed locally.

## Acceptance

1. Admin/super_admin ride records show endpoints and permitted GPS trail, sent offers and one chronological card;
   operator gets endpoints/offers with an unavailable trail, and marketing keeps safe detail with restricted sections
   unavailable. No record-open path mutates support ownership, ride state, money or dispatch.
2. Full and marketing user/driver records show the scoped 20-row ride history and working ride links. Full records
   show account-scoped ledger entries for permitted roles; marketing starts no sensitive read. Each history's
   identity filter, sort and page range are asserted. Signed entry values are preserved without client totals.
3. No bounded sum is labelled lifetime spend. No default 5.0 is shown with zero reviews; a real 5.0 is retained.
   No sentinel 999 is printed as a real absence or used alone to claim no trips. Names use the available public
   account name/fallback in all four person record headers; Auth-only name retrieval remains explicitly open.
4. The two document counts explain their different populations, with optional types/reuploads covered and incomplete
   reads marked unavailable. Existing repeated-plate badge/peer links remain covered, including RPC-unavailable and
   marketing cases. No approval rule changes.
5. Fraud detail is readable on narrow screens, including unknown/null payloads; submissions are linked from `/pois`
   and show available people with links, including marketing, with an isolated attribution failure.
6. Live-map framing uses only visible valid points, handles zero/one/many points and layer errors, fits after a
   filter/layer change and does not undo manual framing on every poll.
7. Injecting a failure into every newly added auxiliary read leaves the main record/page visible with No disponible
   only in the affected section. Changing id/account/page while a request is pending cannot show another person's
   results. Successful empty data has distinct empty copy.
8. New panel strings exist in es/en/pt and contain no em dash or standalone hyphen as punctuation. Spanish uses tú.
   Existing unrelated copy is not rewritten. Focused service/screen checks and touched package types pass; the
   orchestration runs repository validation and the required opposite-model reviews before implementation/PR release.

## Implementation order

Deliver one implementation PR on top of the final part A result if this bounded, migration-free scope remains viable.
Each step includes its test; do not create a separate service-only delivery with unused behavior.

1. **Independent availability and accurate person summaries.** Add section flags to detail readers, remove bounded
   spend sums, add server counts, correct rating id/count, last-completed read, name fallback and document labels.
   Cover query contracts and admin/operator/marketing record screens, including a failed auxiliary read.
2. **Scoped ride and wallet histories.** Add the dedicated readers and shared cards in full/read-only records with
   pagination, signed-entry evidence and role gating. Add service and fake-backend screen tests in the same step.
3. **Ride evidence.** Add bounded current-driver trail, map/bounds helper, sent offers through existing RPC and single
   chronology. Test all permitted roles, GPS restriction, failures, reassignment and closed rides.
4. **Fraud and POI details.** Add readable responsive disclosure, submissions link and batched attribution. Keep
   existing person cells and moderation capability checks. Test unknown/null details and attribution/RPC failure.
5. **Live map and final validation.** Wire the shared bounds helper to visible points, add fit action and preserve
   poll/manual behavior. Run focused regressions and hand off the cross-review evidence and i18n/type checks.

If a new database capability is made mandatory, cut before that capability: retain this plan's unavailable fallback
in the migration-free PR and put the permission/aggregate/view change in a separately numbered and reviewed follow-up.
If the UI/test footprint needs two PRs for reviewability, cut after step 2; steps 3-5 then reuse the section contract.
Agree that cut with the coordinator, not by editing TG-146 or silently weakening acceptance.

## Tests

This drafting task adds no executable tests: only a plan changes. The following tests belong to implementation,
and each new behavior must have a test that fails with that behavior removed. Use fictional fixtures only.

### Service tests and expected requests

- `packages/api/src/services/__tests__/admin.test.ts`: add account-scoped ledger tests for the precise select/FK,
  wallet `user_id` and `account_type`, entry `account_id`, descending timestamp/id order and range 0..19 / 20..39.
  A staff-created credit to the subject must appear; an entry in someone else's wallet must not. Assert signed
  amount and balance_after unchanged, null transaction embed retained, no gross/subtotal reduction or own-wallet RPC.
  Cover wallet failure, entry failure and absent wallet distinctly. Add explicit unavailable secondary-result tests
  for transitions/documents/churn and ensure no bounded monetary reduction remains in user detail.
- `packages/api/src/services/__tests__/panel-read.test.ts`: assert `panel_rides` safe explicit projection, the two
  different id filters, deterministic orders/ranges, latest completed query with nulls last/limit 1, exact HEAD counts
  independent of paged rows, count error, and removal of the 10,000-row monetary aggregate. Assert no raw rides,
  wallet or Auth read in marketing readers. Detail remains available when transitions/docs/score events fail;
  document count/order uses exact count and latest-by-type fixtures, with truncation flagged.
- `packages/api/src/services/__tests__/location.test.ts`: exact table/select, ride/current-driver filters, ascending
  time/id, ranges 0..499 then 500..999, short page, ceiling/partial flag, failed continuation and null-driver case.
  Decode EWKB/WKT/GeoJSON using real parser; invalid coordinates do not make false line segments. Retain
  `__tests__/postgis-point.test.ts` as decoder regression coverage, without rewriting it to mirror the new method.
- `packages/api/src/services/__tests__/ride-assist.test.ts`: existing reader covers RPC/args; add coverage only for
  missing/null/malformed replies needed by the record boundary. Service tests must not call mutations to read offers.
  Screen fixtures include a terminal ride and absence of optional `last_sent_at`.
- New `packages/api/src/services/__tests__/poi.test.ts`: typed submissions method asserts RPC name/status/100/0,
  one `users.in(id,uniqueIds)` lookup, requested person columns, no empty batch/no FK embed, and isolation of a
  failed people read from successful submissions. Keep the existing POI list contract intact.
- `packages/api/src/services/__tests__/vehicle-review.test.ts`: retain existing `ops_vehicles({p_driver_id})`
  contract; add only missing regression coverage. Do not create a second plate-detection implementation.

### Screen and map tests

Use `installFakeSupabase` under `apps/admin/src/screens/__tests__/`, as in `panelPeople.screen.test.tsx:1`.
Mock Next navigation/link and `usePanelRole`, keep real API services, use fake HTTP handlers and assert URL query
parameters/RPC bodies as well as rendered output. Do not stub entire service methods. Keep part A's
`panelPeople.screen.test.tsx`, `panelLabels.screen.test.tsx`, `driverVehicles.screen.test.tsx`,
`rideCharge.screen.test.tsx` and `rideCancelReason.screen.test.tsx` as focused regressions.

- New `panelRecords.screen.test.tsx`: full user/driver plus marketing read-only components. Assert row links, correct
  passenger/driver ids, second-page request, empty history, negative/positive wallet entries, no money totals, labels
  for unavailable spend/counts, 0 reviews versus real 5.0, latest-trip absence versus a real 999-day gap, trimmed name
  fallback and mandatory/uploaded document populations. Include operator with read-only wallet history and no new
  money controls. For marketing, fail the test on any raw `rides`, `driver_profiles`, `vehicles`, GPS, wallet/ledger or
  assist RPC request. Return 403/500 for an auxiliary permitted read and assert header, links and other sections stay.
  Include late responses after id/account/page changes. Retain duplicate badge/other-driver link using `same_plate`;
  missing `ops_vehicles` produces unavailable duplicate check without losing legacy vehicle data.
- New `rideRecordEvidence.screen.test.tsx`: full admin, super_admin, operator and marketing branches. Assert one
  chronology, repeated transitions preserved, created event dedup, empty stored-times fallback including destination
  arrival, localized cancellation reason, failed transition read isolated, permitted offers on a closed ride and
  unavailable restricted/failing sections. Assert no `openAssist`, `ops_open_ride_assist`, offer/send/assign or money
  mutation HTTP calls. For operator, fail on GPS table read but allow assist context; for marketing fail on both.
  Mock only the Leaflet boundary for the screen and assert the actual normalized endpoints/trail passed to it.
- New `panelRecordDetails.screen.test.tsx`: fraud known/unknown/nested/zero/null detail, disclosure behavior, long
  escaped payload, person link retained; `/pois` navigation visible for marketing, submissions named user links and
  optional-person failure. Assert marketing has no moderation buttons or mutations. Structural disclosure assertions
  run in jsdom; real responsive appearance needs a browser check outside the sandbox.
- New `liveMapBounds.screen.test.tsx` plus `components/maps/MapFitBounds.test.tsx`: Leaflet adapter spy for
  `fitBounds`/`setView`, real point selection and filter/layer controls. Hidden layer excluded; zero/one/multiple,
  coincident/invalid points; late first points frame; filter changes refit; identical poll/manual-pan sequence does
  not refit; explicit fit action does; fleet failure keeps ride points usable. No tile/network fetches in tests.
- Copy fixtures/checks must load actual es/en/pt translations, reject missing keys, preserve placeholders and reject
  em dash/standalone punctuation hyphens in new strings. Proposed core copy:

| Meaning | es | en | pt |
| --- | --- | --- | --- |
| Unavailable | No disponible | Unavailable | Indisponível |
| Empty rides | Sin viajes | No rides | Sem viagens |
| No ratings | Sin calificaciones | No ratings | Sem avaliações |
| Empty GPS | Sin rastro GPS | No GPS trail | Sem rastro GPS |
| Partial GPS | Rastro parcial | Partial trail | Rastro parcial |
| Recent passenger rides | Viajes recientes como pasajero | Recent rides as a passenger | Viagens recentes como passageiro |
| Recent driver rides | Viajes recientes como conductor | Recent rides as a driver | Viagens recentes como motorista |
| Wallet entries | Movimientos de billetera | Wallet entries | Movimentações da carteira |
| Required documents | Obligatorios verificados: {{done}} de {{total}} | Required types verified: {{done}} of {{total}} | Tipos obrigatórios verificados: {{done}} de {{total}} |
| Uploaded document types | Tipos subidos verificados: {{done}} de {{total}} | Uploaded types verified: {{done}} of {{total}} | Tipos enviados verificados: {{done}} de {{total}} |
| Submission navigation | Lugares sugeridos | Suggested places | Lugares sugeridos |
| Fit action | Encuadrar puntos | Fit points | Enquadrar pontos |
| Retry | Volver a intentar | Try again | Tentar novamente |
| Technical evidence | Datos de la alerta | Alert data | Dados do alerta |

Reuse existing translated offer statuses and `PersonCell` labels. Add the same keys in all three locales for every
additional empty/history-page/loading/unknown-detail explanation chosen during implementation.

## Verification commands for the reviewer

Read-only evidence checks for this draft, from the repository root:

```bash
git status --short
git diff --check
rg -n 'MARKETING_ROUTES|OPERATOR_ROUTES|detail.full|canOpenPanelPath' packages/utils/src/adminPanelAccess.ts
rg -n 'getRideDetail|getUserDetail|getDriverDetail|getAdminTransactions|getRecordWalletEntries' packages/api/src/services/admin.service.ts
rg -n 'panel_rides|panel_driver_profiles|panel_driver_documents|panel_driver_churn_risk' packages/api/src/services/panel-read.service.ts
rg -n 'CREATE POLICY|ALTER POLICY|DROP POLICY' supabase/migrations | rg 'rl_select|ride_location_events|ro_select|ride_offers'
rg -n 'ride_location_events|ride_offers|wallet_accounts|ledger_entries|CREATE POLICY|is_ops_staff' supabase/migrations/00668_operator_role_base.sql
rg -n 'admin_ride_assist_context|last_sent_at' supabase/migrations/00628_support_assisted_matching.sql supabase/migrations/00668_operator_role_base.sql supabase/migrations/00683_support_ride_owner.sql supabase/migrations/00738_support_actions_truth.sql
rg -n 'same_plate|ops_vehicles|_plate_key' supabase/migrations/00745_multi_vehicle_drivers.sql apps/admin/src/components/vehicles/VehicleReviewCard.tsx
rg -n 'list_poi_submissions|submitted_by|submitter_role' apps/admin/src/app/pois/submissions/page.tsx supabase/migrations/00303_pois_submissions.sql supabase/migrations/00663_marketing_wider_view.sql
```

After implementation, run only the focused tests from their package directory (new filenames above are planned,
not files claimed to exist in this draft):

```bash
# From packages/api
node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/admin.test.ts src/services/__tests__/panel-read.test.ts src/services/__tests__/location.test.ts src/services/__tests__/postgis-point.test.ts src/services/__tests__/ride-assist.test.ts src/services/__tests__/poi.test.ts src/services/__tests__/vehicle-review.test.ts
# From apps/admin
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/panelRecords.screen.test.tsx src/screens/__tests__/rideRecordEvidence.screen.test.tsx src/screens/__tests__/panelRecordDetails.screen.test.tsx src/screens/__tests__/liveMapBounds.screen.test.tsx src/components/maps/MapFitBounds.test.tsx
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/panelPeople.screen.test.tsx src/screens/__tests__/panelLabels.screen.test.tsx src/screens/__tests__/driverVehicles.screen.test.tsx src/screens/__tests__/rideCharge.screen.test.tsx src/screens/__tests__/rideCancelReason.screen.test.tsx
# From repository root
node node_modules/typescript/bin/tsc --noEmit -p packages/api
node node_modules/typescript/bin/tsc --noEmit -p apps/admin
node scripts/review-areas.mjs --base origin/master
git diff --check
```

The orchestration runs broader checks outside this sandbox: `pnpm lint`, `pnpm check-types`, touched/dependent package
tests and `pnpm check:i18n`. No migration rehearsal is part of this scope because no migration is added. If a reviewer
is under the orchestra's read-only restriction, all vitest/tsc commands are **to check outside**, not commands to run
in that review sandbox. Runtime browser verification outside the sandbox must inspect real Leaflet bounds, loading
and failure states, narrow-screen fraud disclosure and the marketing records; fake HTTP does not validate RLS.

The coordinator owns the plan review and later code review/PR operations. No network/service calls, database apply,
commit, push or PR action are authorized by this draft.

## Open questions and decisions before implementation

1. Does the missing account name in N15 mean a populated `users.full_name`, or a name present only in Auth metadata?
   The repository only supports the first source plus fallbacks. Obtain a synthetic reproduction if Auth-only
   recovery is required; do not claim this draft can recover that name.
2. Is the no-migration operator trail fallback acceptable, or must a separately reviewed policy/RPC change be added?
   No full track-RPC body/grants were found; the current policy alone does not support the expansion. The selected
   default is endpoints with unavailable trail, and no GPS for marketing.
3. Is unavailable lifetime ride spend acceptable until there is a complete server aggregate? This draft deliberately
   removes the misleading bounded sums; it does not invent a replacement total or migration number.
4. Have part A's final reviewed files changed these references or already completed the POI gap? Reconcile once with
   its final result. The TG-146 plan is absent here, so its exact future shared-service diff cannot be established
   from this checkout; keep list contracts/files untouched and coordinate any conflict before implementation.

## Coordinator decisions (2026-12-14)

Answers to the open questions above, so implementation does not wait on them:

1. **Names:** `users.full_name`, then the existing phone, real email and short-id fallback. No
   Auth-metadata reader in this task.
2. **Operator trail:** endpoints plus «No disponible» for the trail; marketing gets no GPS. No
   policy or RPC change in this task.
3. **Lifetime spend:** remove the bounded sums and show «No disponible» until a complete server
   aggregate exists. No new aggregate in this task.
4. **Part A and TG-146:** part A (#1532) is still in review and is merged into this branch; the
   implementation re-checks against its final state. TG-146 part B is being implemented on
   `claude/tg146b-impl` from `claude/tg146b-server-paging`; this plan keeps the list pages and
   their service contracts untouched, and any shared-service conflict is resolved by the
   coordinator when the second branch merges.
5. No migrations, views, RPCs or policies in this plan. One PR.
