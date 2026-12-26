# Business shipments on the web · TG-5

[Approved scope](https://edua56621636.atlassian.net/browse/TG-5?focusedCommentId=13971)
and [role and settlement tables](../specs/2026-12-19-locales-mensajeria-design.md).
Use current master for implementation. The reference checks below use
`757db753`. This is a proposal for independent review, with no activation.

## Goal and boundaries

A business can request, recover, track and reconcile one prepaid shipment
per authorized requester using the existing network. A second shop under
the same owner must have independent spending power. No catalog, goods
payment, personal funding fallback or new messaging provider.
[The approved terms](https://edua56621636.atlassian.net/browse/TG-5?focusedCommentId=14070)
apply only to the pilot. Preserve other corporate and personal flows.
The pilot is separate from 2.0.0. After operational authorization,
measure the five businesses in Havana for 30 days against the metrics
in the specification.

The first vertical test uses two employees and two shops with one owner.
Fund only A with one fare. Two employees in A race to book. One request
wins and its first response is lost. Retry, remove that employee, deliver
with a code and reconcile from A's admin view. Assert one shipment, one
hold consumed, one charge, no access for the former employee and no
change in B. Run each failure case below before changing its behavior.

## Work order and acceptance

### [TG-444](https://edua56621636.atlassian.net/browse/TG-444) · Permissions and pickups

1. In the web registration and corporate profile tests, reuse the keyed
   application receipt from 00793. Lose the first response. A retry recovers
   one application. A pending applicant cannot see staff, funds or shipments.
   Reconcile the decision on TG-251 before storing additional answers.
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
   a TriciGo account. Test pending, accepted, revoked, repeated and stale
   invitations independently of booking permission. No staff cap. Cover
   19/20/21 web and 49/50/51 panel members with pagination and accurate
   counts. The current web list stops at 20 and the panel requests 50.
6. Switch A to B with a staff request in flight. Deliver A last. Neither
   A's list nor its unsent phone draft may appear under B. Scope responses
   by identity, account and request generation. On the employee route
   return only the funding verdict with the quote. Exclude balance and
   monthly budget from the response as well as the UI.

### [TG-445](https://edua56621636.atlassian.net/browse/TG-445) · Admission and funding

1. First prove that a second company under the same creator can reach the
   shared corporate wallet in 00624/00625. Propose a separate ledger-backed
   account per participating business with no implicit transfer from the
   existing creator balance. Keep pilot funding disabled unless this
   separation is verified. Review ledger account constraints, settlement
   readers and the existing corporate charge trigger together.
2. Give a booking intent a stable request key scoped to actor and company.
   A repeated key with the same payload returns the same authorized result.
   A changed payload requires a fresh key. An application receipt cannot
   serve as a shipment receipt. Race two tabs and two separate companies.
3. In one server transaction lock membership, pickup and funding records
   in fixed order. Recheck current quote, range, package, recipient, allowed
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

5. Route intent, credit, refund and reversal to the same business ledger.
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
   then provider refusal. Reject zero, negative, malformed, non-finite,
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
   Exercise the admin business details route and the employee view for
   empty, loading, rejected and stale responses. Verify desktop and mobile.
3. Use the existing network, `delivery.service.ts` and
   `apps/web/src/app/track/share/[token]/page.tsx`. Use existing notification
   channels. Limit sharing to one parcel, and test token expiry, revocation,
   fresh reads after revocation and handoff. Never expose staff or finances.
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
   posting for one shipment. Use the approved split below.
   All monetary entries use the server ledger in integer CUP. No direct
   balance updates. Do not use the personal wallet or cash fallback.
2. Test the five approved cases with 100 available and 80 reserved. For 70,
   post 70 once, release 10 and display 30 available. For 110 the **additional
   cost is 30** and the funding gap is 10. Require admin approval and funds
   before charging extra. Keep any unresolved amount visible for review,
   without inventing debt or blocking the recording of physical delivery.
3. Race cancellation, late completion and retries. Apply the existing
   cancellation policy once. Require prior authorization before returning
   an undeliverable parcel to the shop at its expense. Track custody and a
   separate return reference. Require an authorized TriciGo reviewer and a
   unique adjustment reference for corrections. Replaying a correction
   cannot repeat it. The original entry remains available for audit.
4. Prove the same balances, holds and history in the panel and on the web.
   Exercise repeated approvals, revocation before approval and stale quotes.
   Review insufficient funds handling explicitly before enabling live use.

5. Price and settle a single 15% transport commission in integer CUP
   using the same recorded rate and rounding. On 1,000 CUP expect a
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
   Never auto-credit a claim or expose proof in recipient tracking.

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

Independent review pending. Product approval covers the requirements.
A separate code review and isolated end-to-end evidence are required.
