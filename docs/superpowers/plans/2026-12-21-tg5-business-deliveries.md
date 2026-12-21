# Business shipments on the web · TG-5

[Approved scope](https://edua56621636.atlassian.net/browse/TG-5?focusedCommentId=13971)
and [role and settlement tables](../specs/2026-12-19-locales-mensajeria-design.md).
Use current master for implementation. The reference checks below use
`757db753`. This is a proposal for independent review, with no activation.

## Goal and boundaries

A business can request, recover, track and reconcile one prepaid shipment
per authorized requester using the existing network. A second shop under
the same owner must have independent spending power. No catalog, goods
payment, personal funding fallback, new channel, commission change or
recharge limits. Keep the existing corporate flows working during rollout.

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

### [TG-447](https://edua56621636.atlassian.net/browse/TG-447) · Settlement and returns

1. Integrate the existing completion, cancellation and corporate billing
   paths. A locked terminal transition owns the one settlement for each
   shipment. Prevent both the existing corporate debit and a new debit from
   posting for one shipment. Keep the current commission treatment unchanged.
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

## Rollout and verification

Review access, money, dispatch and schema together. Review Edge Functions
as well if their implementation changes. Allocate fresh migration numbers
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
These checks cover the existing primitives. The new pilot and its
cross-company financial behavior still need implementation and testing.

## Plan review

Independent review pending. Product approval covers the requirements.
A separate code review and isolated end-to-end evidence are required.
