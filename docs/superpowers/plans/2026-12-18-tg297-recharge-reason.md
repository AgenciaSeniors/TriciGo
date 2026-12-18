# TG-297 · Keep a rejection reason with its recharge request

Plan only. Opposite-model review is pending. No product code has changed.
This finding came from TG-15, reservation 12507, at 32eb7cb9.

## Reproduce without processing a recharge

Mount the real admin wallet page and confirmation dialog in jsdom. Use
two synthetic pending rows A and B. Replace `adminService.processRecharge`
with a local spy before mounting. Mock the page, total and stats readers.
Keep both rows available across refreshes. Never try these steps on a
live request.

| Dialog sequence in one mount | Expected spy arguments | Observed |
| --- | --- | --- |
| Reject A with Alpha | A, false, Alpha | A, false, empty string |
| Open A, type Cancelled and cancel | No new call | No new call |
| Open B, verify empty input, type Beta and confirm | B, false, Beta | B, false, Cancelled |

Both admin and super admin failed the same assertion. The operator control
passed with no reject action. Both privileged runs had one synthetic HEAD
request each and no simulated writes. No real request was made. This checks
the page-to-service boundary. It does not prove an end user saw the reason.

## Cause and risk

In `apps/admin/src/app/wallet/page.tsx` the rejection branch schedules
`setRejectReason('')`, then stores an async action that closes over the
previous render's reason. The visible input uses the latest state, but
`AdminConfirmModal` runs the stored action. The request ID stays correct.
The reason can belong to a different dialog. The unchanged service in
`packages/api/src/services/admin.service.ts` uses the argument for the
request's rejection reason and the admin action record. A stale value
could disclose text intended for another request.

## Proposed fix and acceptance

1. Add the failing sequences to the wallet screen tests under
   `apps/admin/src/screens/__tests__/`. Also cover a first rejection
   followed directly by a second, an edit before confirmation, a failed
   operation followed by a fresh dialog, and duplicate clicks.
2. Keep a single pending decision on the wallet page containing the row
   identity, decision kind and reason. Derive the confirmation handler
   from the current render. Snapshot that decision once before awaiting.
   Never store a callback with the old input. Clear the entire draft on
   cancel or close. Opening any decision starts with a fresh draft.
3. Expect the service spy to receive the current row, admin and visible
   reason exactly once. Preserve the current empty-reason policy. Approval
   must keep its existing arguments and never inherit a reason. Preserve
   the in-flight lock, authorized roles, error feedback, refresh and
   pending-row guard. Do not change the shared modal or service contract.
4. Keep all tests offline. Check the affected screen and related suites,
   type checks, lint and localization. Repeat in an isolated browser
   fixture. Ask for code review after implementation. Roll back only the
   page and its new tests if necessary. Historical records are outside
   scope and must not be changed.

## Verification commands for the reviewer

These existing commands run from a checkout with dependencies installed.

```sh
sed -n '72,118p;366,386p;410,424p' apps/admin/src/app/wallet/page.tsx
sed -n '56,78p' apps/admin/src/components/ui/AdminConfirmModal.tsx
sed -n '2211,2264p' packages/api/src/services/admin.service.ts
printf '%s\n' apps/admin/src/app/wallet/page.tsx packages/api/src/services/admin.service.ts packages/api/src/services/wallet.service.ts | node scripts/review-areas.mjs --stdin
(cd apps/admin && ../../node_modules/.bin/vitest run walletPaging panelApproveDestructive)
```

The existing suites passed 37 tests. The external screen probe failed
for both privileged roles and passed for the operator. The page and its
imported service paths map to money, access and dispatch. Review the
plan before writing implementation code.
