# Business shipments on the web · TG-5

[Approved scope](https://edua56621636.atlassian.net/browse/TG-5?focusedCommentId=13971)
and [role and settlement tables](../specs/2026-12-19-locales-mensajeria-design.md).
Use current master for implementation. The reference checks below use
`757db753`. No activation.

**Corrected on 24 December 2026.** The
[independent review](../specs/2026-12-23-tg5-plan-review.md) blocked the first
version with seven P1 findings. This one answers them, applies
[Eduardo's answers of 23 December](../specs/2026-12-19-locales-mensajeria-design.md#answers-of-23-december)
(D1 to D6) and is split into the slices at the end. Findings are cited as P1-1
and so on. A slice starts when what it needs is on master.

## Goal and boundaries

A business can request, recover, track and reconcile one prepaid shipment
per authorized requester using the existing network. A second shop under
the same owner must have independent spending power. No catalog, goods
payment, personal funding fallback or new messaging provider.
[The approved terms](https://edua56621636.atlassian.net/browse/TG-5?focusedCommentId=14070)
apply only to the pilot. Preserve other corporate and personal flows.
[It goes in 2.0.0, switched off](https://edua56621636.atlassian.net/browse/TG-5?focusedCommentId=14980)
(Eduardo, 25 December; until then it was separate). The web and the server do not
wait for the stores. The driver's half (S13b) is meant for that build; it is
JavaScript, so what is not ready by then can follow by OTA. Each business is switched
on by itself, after the whole test (S16) and with Eduardo's go-ahead. Then measure
the five businesses in Havana for 30 days against the metrics
in the specification.

The first vertical test uses two employees and two shops with one owner.
Fund only A with one fare. Two employees in A race to book. One request
wins and its first response is lost. Retry, remove that employee, deliver
with a code and reconcile from A's admin view. Assert one shipment, one
hold consumed, one charge, no access for the former employee and no
change in B. Run each failure case below before changing its behavior.

## Rules every slice follows

**Old doors stay closed (P1-4).** A company of the pilot is marked in
`business_pilot_accounts` (00840), a table of its own that only
`admin_set_business_pilot()` writes. For a marked company
`tg_rides_validate_corporate` refuses every ride that starts being charged or
attached to it, and `corporate_employees` takes no direct insert. S7 adds the one
exception, for its own function, with a transaction setting that no client can
write. What makes a ride a pilot shipment is its hold, never the mark of the
company, which can change while the parcel is on the way.

**The server sets the price (P1-1).** Booking takes the id of a quote the server
issued. No function of the pilot takes a fare, a distance, a duration or a weather
multiplier from a client.

**One lock order (P1-3).** Every function of the pilot takes its locks like this:

1. the ride;
2. its hold;
3. every wallet it will move, in one statement, by ascending `wallet_accounts.id`;
4. counters of the company.

Step 3 is the order of `revalue_anchored_wallets()`, which locks the anchored
wallets by id in one transaction every night. Locking the shop first and the driver
second, as 00447 does today, is what let that job kill a settlement in the review.
Booking locks, before the ride, the quote and the requester's membership (so two
requests of one person line up) and the pickup with `FOR SHARE`, and never locks
`corporate_accounts` with anything stronger than the foreign key does.

A transaction that already holds an account does not wait for another one: it takes
it at once or leaves the work to the cron job. One statement can cancel shipments of
several shops, and waiting there is what a deadlock with the nightly job needs.
The settlement waits for no ride, hold or account: what ends a ride may have paid a
referral or a bonus before, and the job has the accounts of the shipments before.

**Dispatch comes after the money, and the money after the dispatch of others.** The
booking (S7) opens the hold **before** it inserts `delivery_details`: that insert
dispatches, and each offer locks its driver's profile, so a booking that waited for
the shop's account would stop the heartbeat of every driver it was offered to. When a
ride ends, the trigger that moves its money fires last (`zz_`), after the one that
dispatches the other searches (00388).

**A failure leaves a row (P1-3).** Nothing that moves money ends in a `WARNING`. If a
release or a settlement fails, the ride keeps its state, the hold stays `active`, the
failure is written down, a cron job retries with the same key and the existing
watchdogs report it.

**The hold (P1-5, D2).** One row per ride in `business_holds`. The money leaves the
available account and goes to the reserved one in the same ledger transaction. The
reserved account is in fixed CUP and out of the nightly revaluation. Available is
what the first account says, with nothing to subtract. The worked example is in the
specification. 00625 stops counting pilot rides against the creator's other
companies.

| What happens | Hold |
| --- | --- |
| Booking fails at any step | Never existed (same transaction) |
| Nobody accepts and another round starts | Stays |
| The driver cancels before pickup and 00753 looks for another | Stays |
| The driver goes silent, the ride is released and maybe returned (00686) | Stays |
| Support reassigns or releases the ride | Stays |
| Requester, shop admin (D5) or support cancels before pickup | Released once, in full |
| The search is dropped because nobody took it | Released once, in full |
| Delivered | Captured. The difference is released |
| Not delivered after pickup (D4) | Captured for the trip out. A return has its own hold |
| Company suspended, or employee removed, with a parcel on the way | Stays. The shipment can finish |
| The settlement or the release failed | Stays until the retry |

## Work order and acceptance

### [TG-444](https://edua56621636.atlassian.net/browse/TG-444) · Permissions and pickups

1. In the web registration and corporate profile tests, reuse the keyed
   application receipt from 00793. Lose the first response. A retry recovers
   one application. A pending applicant cannot see staff, funds or shipments.
   TG-251 is settled (00796 stores the answers of the request).
2. In fresh migrations and matching isolated SQL fixtures, model approved
   pickup addresses and explicit booking grants scoped to a corporate
   account and an active membership. Keep the owner protections in 00675.
   Public partner places cannot confer pickup rights. Apply RLS, explicit
   grants and server-side account and role checks on every read and write.
   For any privileged routine constrain search_path and caller privileges.
3. Extend `packages/api/src/services/corporate.service.ts`,
   `apps/web/src/app/profile/corporate/page.tsx` and
   `apps/admin/src/app/businesses/[id]/page.tsx`. Authorize business admins
   separately from platform operators. Test the approved five-role matrix
   both through the service and directly in the isolated SQL harness.
4. On removal, invalidate the employee's cached reads and pending writes.
   The shop administrator can find the shipment immediately and manage the
   recipient link. Recheck membership before returning any saved receipt.
   Test withdrawal between quote and confirmation and after assignment.

5. Keep manual platform approval. Support multiple branches and pickups.
   Replace direct enrollment by phone in the pilot with an invitation to
   a TriciGo account. The invitation is stored by number and binds only to the
   account that confirmed that number with a code (`_user_id_by_verified_phone`,
   00598, and the invitations of 00676), never to `users.phone`. The admin gets the
   same answer whether or not the number has an account. Limit invitations per
   company per day. Test pending, accepted, revoked, repeated and stale
   invitations independently of booking permission. No staff cap. Cover
   19/20/21 web and 49/50/51 panel members with pagination and accurate
   counts. The current web list stops at 20 and the panel requests 50.
6. Switch A to B with a staff request in flight. Deliver A last. Neither
   A's list nor its unsent phone draft may appear under B. Scope responses
   by identity, account and request generation. On the employee route
   return only the funding verdict with the quote. Exclude balance and
   monthly budget from the response as well as the UI. Today every active
   employee reads the whole row of `corporate_accounts` (00027), budget and
   spending included, and 00625 writes the remaining budget in its refusal:
   close both for pilot companies.

### [TG-445](https://edua56621636.atlassian.net/browse/TG-445) · Admission and funding

1. First prove that a second company under the same creator can reach the
   shared corporate wallet in 00624/00625. Each business gets two rows of
   `wallet_accounts` with `user_id` NULL and its `corporate_account_id`: available
   (`corporate_cash`, follows the dollar) and reserved (`business_hold`, fixed CUP).
   A second row for the same user breaks `UNIQUE (user_id, account_type)`, and
   making that index partial breaks `ensure_wallet_account`. No transfer from the
   creator's wallet. Every reader and writer that finds the company's money through
   its creator is listed in the review (P2-4): for a pilot company each one uses the
   business account or refuses.
2. Give a booking intent a stable request key scoped to actor and company.
   A repeated key with the same payload returns the same authorized result.
   A changed payload requires a fresh key. An application receipt cannot
   serve as a shipment receipt. Race two tabs and two separate companies.
3. In one server transaction lock membership, pickup and funding records
   in the order above. Recheck the server's quote, range, package, recipient, allowed
   service kind (00722), capacity and available funds net of active holds.
   Preserve the 00769 one-active-slot constraint across companies. Require
   the atomic delivery path of 00733, including stops. Validate that its
   dispatch trigger cannot expose a request before all details and the
   reservation commit. Roll back the whole operation on failure.
4. Add a dedicated operation in the corporate API with tests next to
   `createRideLostAnswer.test.ts`. Simulate two employees claiming the last
   fare and a lost response. Exactly one ride can consume the funds. Never
   retry through legacy personal booking or the non-atomic fallback in
   `ride.service.ts`. An unavailable operation disables pilot confirmation.

5. **First version (D1):** a platform admin credits the business against a payment
   already received. The function takes the company, the amount, the payment
   reference and the receipt, refuses a reference already used by any company,
   refuses the caller's own company and leaves an `admin_actions` row. It needs a
   fresh exchange rate, because the balance follows the dollar (D2). No card
   recharge: an intent for a pilot company is refused before the provider is
   called. A creator cannot delete their account while their business is in the
   pilot. The rest of this item and item 6 belong to S15, when cards are wanted.

   Route intent, credit, refund and reversal to the same business ledger.
   Audit `process_recharge_payment` (00300 and 00471) together with
   `process_recharge_refund` (00467 and 00639). In the isolated legacy
   fixture two payment intents for two shops credited 77,000 and 154,000
   CUP to one account. The pilot must keep them separate. Refund the
   first twice. Expect one reversal, B unchanged and no double debit.
   Reconcile a reversal after spending with support and block unfunded
   bookings. Do not extend credit. A withdrawal requires manual support
   review and a traceable, replay-safe outcome.
6. Verify an active admin of the approved business server-side. Trace
   `apps/web/src/app/profile/corporate/page.tsx` through
   `packages/api/src/services/payment.service.ts`, the shared funding
   helper, both `create-{netopia,stripe}-payment-intent` functions and
   their webhooks. The existing USD 100–10,000 checks recur in the web
   handler, input, shared currency helpers, app copy and both functions.
   Apply no commercial minimum or maximum to pilot recharges. Test
   0.01, 99.99, 100, 100.01, 10000 and 10000.01 with a stub provider,
   then provider refusal. Run the small amounts through the credit function too: it
   compares the amount charged, fee included, with the net amount, and refuses under
   10 USD (P2-5). Without a maximum something has to replace the limit against a
   stolen card, because companies are exempt from the hourly one. Reject zero,
   negative, malformed, non-finite,
   excess precision and unrepresentable values. Preserve all provider,
   region, authorization and fraud checks. Test both legacy tiers unchanged.

### [TG-446](https://edua56621636.atlassian.net/browse/TG-446) · Booking and tracking

1. Build a business entry in the corporate web profile with its own
   shipment form, reusing validation from `packages/utils/src/deliveryForm.ts`
   and the existing delivery quote. Follow the migrated web components and
   localization conventions. On account switch, clear the draft, recipients,
   cached history and quote. Ignore late responses belonging to another
   account. A second tap or reconnection recovers the previous intent.
2. Use an authorized shipment reader from searching through cancellation
   and completion. A settled invoice is insufficient for active history.
   **Whose shipment it is (P1-6).** `rides.customer_id` stays the employee who asked,
   and the shipment also stores the business. Every read or action on it goes through
   functions that check the membership of today. The paths that hang from
   `customer_id` refuse a requester who is no longer an active member: the ride, the
   recipient and the code (00511), `cancel_ride`, the tracking link and the chat. On
   removal the shipment goes on and an admin becomes its contact for notices and
   calls (D5). The admin can cancel it before pickup (D5). A search stays alive for a
   fixed time without the tab open: today it is dropped ten minutes after the
   requester closes it. Prove each refusal in SQL as the former employee.
   Exercise the admin business details route and the employee view for
   empty, loading, rejected and stale responses. Verify desktop and mobile.
3. Use the existing network, `delivery.service.ts` and
   `apps/web/src/app/track/share/[token]/page.tsx`. Use existing notification
   channels. Limit sharing to one parcel, and test token expiry, revocation,
   fresh reads after revocation and handoff. Never expose staff or finances.
   Today the recipient's SMS carries the link and the code together and the
   employee's first name, and completion writes a new token, which kills the
   recipient's link and revives one the admin had revoked. For pilot shipments the
   message and the page name the shop, the code goes in its own message and the token
   survives completion.
   A recipient link must never confer management access.

4. Expose `/negocios` using the current web redesign on mobile and desktop.
   Repeating a parcel creates a new intent after a new quote and explicit
   confirmation. Recover an interrupted intent separately. On the existing
   booking page, selecting B after entering A's parcel retains the name,
   phone and description. Assert all three clear on account change while
   reselecting A preserves its draft. Verify stale route and fare replies.
5. Provide a live map and explicit WhatsApp link sharing. Never bundle the
   proof code with the tracking URL. Filter by date, employee, status and
   branch. Export Excel-compatible CSV using the existing safe cell
   encoder, with the same filters and permissions across all pages.
   Exercise spreadsheet formulas, accented text, empty results and a
   membership removal before export. A public link cannot authorize export.

### [TG-447](https://edua56621636.atlassian.net/browse/TG-447) · Settlement and returns

1. Integrate the existing completion, cancellation and corporate billing
   paths. A locked terminal transition owns the one settlement for each
   shipment. Prevent both the existing corporate debit and a new debit from
   posting for one shipment. Use the approved split below. One function settles a
   pilot shipment, called where `handle_corporate_ride_completion` (00447) is called
   today. 00447 skips rides with a hold. That function today ends every error in a
   `WARNING`: delivered, nobody charged, driver unpaid and no trace (P1-3).
   All monetary entries use the server ledger in integer CUP. No direct
   balance updates. Do not use the personal wallet or cash fallback.
2. Test the five approved cases with 100 available and 80 reserved. For 70,
   post 70 once, release 10 and display 30 available. For 110 the **additional
   cost is 30** and the funding gap is 10. Require admin approval and funds
   before charging extra. Keep any unresolved amount visible for review,
   without inventing debt or blocking the recording of physical delivery.
   The settlement captures at most the hold. TriciGo pays the driver 85% of the
   agreed total that day (D3). The rest is a pending extra of the shop, in its own
   row, with its own approval and key, up to the limit per shop. Today's completion
   charges the agreed price plus waiting and never less, so the case of 70 is a
   synthetic one. The pilot does not add stops to a shipment after booking.
3. Race cancellation, late completion and retries. Apply the existing
   cancellation policy once. **After pickup nobody uses the plain cancel (P1-7,
   D4):** today 00486 lets the customer and the driver end the ride for free with
   the parcel on the way. The states are waiting, return authorized, returned and
   kept by support, each with who may move it and what it charges. The trip out is
   charged in full. The return is another trip with its own quote and hold. If the
   shop does not answer, the driver keeps the parcel 30 minutes and then support
   decides. An old driver app shows its cancel button and receives the refusal.
   Require prior authorization before returning
   an undeliverable parcel to the shop at its expense. Track custody and a
   separate return reference. Require an authorized TriciGo reviewer and a
   unique adjustment reference for corrections. Replaying a correction
   cannot repeat it. The original entry remains available for audit.
4. Prove the same balances, holds and history in the panel and on the web.
   Exercise repeated approvals, revocation before approval and stale quotes.
   Review insufficient funds handling explicitly before enabling live use.

5. Price and settle a single 15% transport commission in integer CUP
   using the same recorded rate and rounding (`numeric`, never double precision).
   The mechanism: `payment_method` stays `corporate`, the company rate stays empty and
   booking stores `default_commission_rate_snapshot = 0.15` in the estimate snapshot.
   A payment method of its own would fall in the cash branch of
   `complete_ride_and_pay`. The driver app shows amounts from
   `platform_config.commission_rate`, so check them too. On 1,000 CUP expect a
   1,000 debit, 150 platform and 850 driver. Verify ties (70 gives 11
   and 110 gives 17), retries, repricing and a late cancellation. Audit
   the estimate in 00725, completion calculation in 00537 and snapshot
   timing in 00678 before relying on 00447. Setting only a company rate
   is insufficient. In the isolated legacy calculation, a 10% default
   gives a 100 fee and a 20% default lowers the fare to 950. Require
   pilot consistency under both defaults, and unchanged legacy results.
6. Capture the pickup photo. Keep final photo and code checks with
   delivery time and location. In `apps/driver/src/components/DriverTripView.tsx`
   the final arrival action can require proof first. Record a separate
   server-verified arrival for absence without marking delivery. Require
   five minutes and two contact attempts before escalation. Test 299 and
   300 seconds with one and two attempts, duplicate taps and reconnects.
   Opening the dialer alone proves no contact. If the shop is unreachable,
   involve support and retain custody pending explicit authorization.
7. Link a claim from the shipment. The ordinary
   `apps/web/src/app/support/SupportTickets.tsx` route can omit a ride
   booked by a different employee. Check 00653 and the support service.
   Test an authorized admin after the employee leaves, a former employee,
   an unrelated admin and a revoked link. Require an authorized business
   relationship and an auditable shipment reference without broadening
   ordinary ticket access. Loss or damage requires manual review.
   Never auto-credit a claim or expose proof in recipient tracking. The refund of a
   dispute goes to the business account, with a unique reference:
   `process_dispute_refund` pays the personal wallet of the employee today (P2-1).

## Slices

One day of review each. S13 has a server half and an app half.

| | Ticket | Delivers | Migration | Needs |
| --- | --- | --- | --- | --- |
| S1 | 444 | The switch of the pilot, off, and the old doors closed | 00840 | — |
| S2 | 444 | Invitations by confirmed phone, members with pages | Yes | S1 |
| S3 | 444 | Branches, pickups, booking permission, company reader without money | Yes | S1 |
| S4 | 445 | Business account, credit by staff with receipt, statement, creator's deletion | 00845 | S1 |
| S5 | 445 | Quote issued by the server | 00846 and an Edge Function | S4 |
| S6 | 445 | Holds in fixed CUP, release, retry and lock order | 00847 | S4 |
| S7 | 445 | Booking in one transaction with its own key, 15% stored | 00848 | S3, S5, S6 |
| S8 | 447 | Settlement, failed settlements, what was missing | 00849 | S7 |
| S9 | 446 | Shop's reader, handoff, revoke, cancel before pickup, the search without the tab ([plan](2027-01-01-tg446-business-shipments.md)) | 00872 | S7 |
| S10 | 446 | `/negocios`: quote, confirm, recover | No | S7 |
| S11 | 446 | Recipient's message, page and token | Yes | S1 |
| S12 | 446 | History, filters, repeat, CSV | No | S9 |
| S13a, S13b | 447 | Undelivered parcel, custody and return, on the server and then in the driver app | Yes, no | S8 |
| S14 | 447 | Corrections, approval of extras, disputes to the shop, claims ([plan](2027-01-01-tg447-s14-corrections-and-claims.md)) | 00875 | S9, S13a |
| S15 | 445 | Card recharges, refunds and chargebacks. Not in the first version (D1) | Yes | S4 |
| S16 | 446, 447 | The first vertical test end to end, panel and web with the same numbers | No | all but S15 |

After S1 these go in parallel: S2 with S3, S4, and S11. After S4, S5 with S6.

Order in production: 00722 and 00780 have to be applied before these; then 00840,
00845, 00846 and 00847, each in its own transaction (00847 uses a value of an enum
that 00845 adds), and after them and 00843, 00848 and then 00849.

**No business enters the pilot before S8 is applied, nor before S14.** With S7 and
without S8, a delivered shipment would be charged by the old path (00447) to the wallet
of the creator, and its hold would stay. Without S14, what a driver's wait costs over the
reserve is paid by TriciGo and nobody can approve it or stop it from adding up.

What the reviews of S4, S5 and S6 left for later:

- **Taking money out of a business account** (445, before the first real credit). A
  credit with a wrong amount, or what is left when a business leaves, has no function
  that takes it back: `admin_adjust_wallet` finds wallets by person. A reversal tied to
  the credit, for platform admins, with a receipt.
- **What is missing after a shipment** (S14). `business_extras` has a row for each one:
  the approval by an admin of the business, its charge with a key of its own, and the
  limit of D3, which should stop new bookings and never the driver's payment. The limit
  and who may raise it are Eduardo's to say. Until an extra is approved,
  `get_platform_earnings`, the panel's `commission_today` and `_team_digest_totals` count
  it as earned, because they add up the final snapshot: whoever adds the approval takes
  the pending ones out of those three.
- **The 5% bonus of a delivery** (Eduardo). Today TriciGo adds 5% to the driver of any
  delivery that ends with its code and its photo. S8 leaves it out of the pilot, where
  85% and 15% were agreed. If it has to be paid, it goes inside the settlement, because
  its accounts have to be locked with the others.
- **Disputes and corrections** (S14). `process_dispute_refund` still pays the wallet of
  the employee.
- **Reports** (S16). `team_daily_metrics` counts as recharged only card payments, so a
  credit by staff does not appear in the daily figure.
- **A hold of a shipment canceled after pickup** (S13). It stays, on purpose, and until
  S13 nothing lists it.
- **Routes around the bay**. If the apps start to price a motorcycle or a tricycle
  around the bay (#2076), `_shared/server-route.ts` has to do the same, or the two
  prices differ. The same if somebody turns `routing_google_enabled` on: the apps
  ask Google first and the server does not.
- **The page that books** (S10). It makes the key once per shipment and keeps it with
  the draft, also if the page is closed, until there is an answer. After an error that is
  not a refusal (`businessDeliveryService.book` says which) it sends the same key again.
  `business_requester_busy` says whether a personal ride or a shipment is in the way.
- **Only Cuban mobiles receive** (S7, S11). The recipient gets a code by SMS and two calls
  of the driver, and a phone abroad or a landline can answer neither.
- **What support cannot do to a shipment** (S14). Change its vehicle or its price: the
  server refuses, because the reserve is worth one price. It is canceled and asked for
  again.
- **Several vehicles for one address** (S10). Each vehicle is its own call today, with
  its own route and one of the 60 an hour. The page needs one call with a list of
  vehicles over one measured route, and the vehicles checked before the router.
- **Review areas.** `00846`, `00847`, `quote-business-delivery` and `server-route.ts`
  set and hold money, and `docs/review/areas.json` does not list them under money. The
  gate reads that file from `master`, so it goes in its own PR.

## Rollout and verification

Review access, money, dispatch, schema and edge-functions together.
Reclassify routes, services and native dependencies before implementation. Allocate fresh migration numbers
only after checking all branches. Rehearse every migration twice with
fresh synthetic fixtures. Preserve old clients and disable pilot operations
if the new database contract is absent. Stop new bookings first on rollback.
Keep recovery, tracking and reconciliation available for in-flight shipments.
Do not enable real payments, messages or dispatch in the rehearsal.

For end-to-end acceptance use an isolated test account, the QA driver and
outbound messages disabled. Exercise registration, approval, pickup choice,
quote, booking, lost response, tracking, pickup, delivery code, settlement,
admin statement and a revoked link. Run with both role changes and failures.
Record the exact builds, device or browser, test ledger and results.

## Verification commands for the reviewer

Run on a separate checkout of `757db753` with workspace dependencies.
The seven SQL suites require a disposable local PostgreSQL instance with
PostGIS, a test superuser and the environment documented by each runner.
Each runner drops its own test database. Use an isolated cluster only.

```sh
(cd packages/utils && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 corporatePolicy.test.ts deliveryForm.test.ts)
(cd packages/api && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 corporate-ride-kind.test.ts corporate-readers.test.ts corporate-limits.test.ts corporate-request-key corporate-request-flow-release corporate-request-weblock createRideLostAnswer delivery.test.ts)
(cd apps/web && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 companyRequestReplay.screen businessRequestForms.screen corporatePolicy.screen bookDelivery.screen bookDeliveryForm.screen bookDeliveryVehicles.screen deliveryShareParity.screen)
(cd apps/client && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 companyRequestReplay.screen)
(cd packages/utils && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 currency.test.ts fareCalculator.test.ts)
(cd packages/api && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 corporate-funding.test.ts payment.test.ts)
grep -n 'v_creator' supabase/migrations/00625_*.sql
grep -n 'create_ride_with_delivery' packages/api/src/services/ride.service.ts
```

```sh
# Only inside an isolated rehearsal environment with PGBIN and PGPORT set.
for n in 00625 00675 00722 00733 00769 00780 00793
do
  result=0
  bash "supabase/tests/$n/run.sh" none || result=$?
  test "$result" = 1 || exit 1
  bash "supabase/tests/$n/run.sh" supabase/migrations/"$n"_*.sql || exit 1
done
```

On 21 December 2026 the existing suites passed 40 utility, 127 API,
100 web and 20 client tests. With PostgreSQL 17.12 and PostGIS 3.5.2
each SQL suite failed on the baseline and passed with its migration twice.
For 00769 the expected baseline failure is the missing requester column.
Another 139 currency and fare tests and 42 payment and funding tests
passed on the same master. These checks cover the existing primitives. The new pilot and its
cross-company financial behavior still need implementation and testing.

## Plan review

[Independent review](../specs/2026-12-23-tg5-plan-review.md) of 23 December: blocked,
with seven P1 and twelve P2. This version answers the P1s in place. Product approval
covers the requirements. The slice that closes each P2:

| P2 | Slice |
| --- | --- |
| 1 · a dispute refunds the employee | S14 |
| 2 · how the 15% is applied | S7 stores it, S8 settles with it |
| 3 · charging above the hold | S8 |
| 4 · the shape of the account and the creator's deletion | S4 |
| 5 and 6 · small recharges, refunds and chargebacks | S15 |
| 7 · the search ends with the tab | S9 |
| 8 · what the recipient's link and message reveal | S11 |
| 9 · employees read the budget | S3 |
| 10 · one active shipment | S7: the pilot has no scheduled shipments, and the message says when a personal ride is what stops it (D6) |
| 11 · account deletion, retention, 00805 | Each slice that adds a table or touches the booking function |
| 12 · whose phone an invitation is for | S2 |

A separate code review and isolated end-to-end evidence are required.
