# TG-234 · Keep a retry from registering the same company twice

[Web QA, item 9](https://edua56621636.atlassian.net/browse/TG-14) ·
[Open finding](https://edua56621636.atlassian.net/browse/TG-234) ·
Medium · 2026-12-18 16:09 UTC · web 0.0.1 on cc2c5d23

## Reproduction

Both web forms call `corporateService.submitClientRequest`. The first
operation returns a new account. A separate update writes the operating
hours and the request data to the account. A failed update rejects the
whole call. Both forms re-enable Submit with the fields intact. Pressing
it again starts a new registration.

A disposable screen test used the existing fake backend, real forms and
real TypeScript service. No requests reached a live database. The
synthetic responses assigned A and B to successive registration calls.
The test observed two calls with identical payloads, not two real rows.

| Route | Normal submission | Details fail, then user retries |
| --- | --- | --- |
| /empresas/registro | Register A, update A | Register A, update A fails, register B, update B |
| /profile/corporate | Register A, update A | Register A, update A fails, register B, update B |

The screenshots show the first error with Submit enabled. Chromium 156
on Linux rendered the recorded jsdom markup offline with the local web
stylesheet and font. The company and contact fields are fixture values.
These captures do not test a browser session, device or live deployment.

[Registration screen](2026-12-18-tg234-registration.png) ·
[Profile screen](2026-12-18-tg234-profile.png)

## Verification commands for the reviewer

Run from a checkout with dependencies installed.

```sh
pnpm --filter @tricigo/web exec vitest run businessRequestForms corporatePolicy --maxWorkers=1
pnpm --filter @tricigo/api exec vitest run src/services/__tests__/corporate.test.ts --maxWorkers=1
git grep -n 'submitClientRequest(' -- apps packages/api/src
sed -n '674,723p' packages/api/src/services/corporate.service.ts
sed -n '64,105p' supabase/migrations/00601_register_corporate_account.sql
```

The 13 web tests and six service tests passed on cc2c5d23. The service
tests cover the registration RPC and a lost reply. The failure in this
report happens **after** that RPC has returned success.

For a local red check, in a disposable checkout, add a case inside
`describe.each(FORMS)` in
`apps/web/src/screens/__tests__/businessRequestForms.screen.test.tsx`.
Use the existing fake sign-in and registration response. Count writes
to `/rest/v1/corporate_accounts` separately from reads.

1. Complete the required fields as in the successful phone case. On
   the first PATCH respond with a synthetic HTTP 400 and a message.
   Respond with success on the second PATCH. Keep reads unchanged.
2. Submit, wait for the first PATCH and the enabled button, then
   press it again. Read `registerCalls()` and compare request bodies.
   A second create after the first confirmed registration is a failure.
3. Repeat with a successful first PATCH and no retry. The screen should
   make one registration and one details write.

The two retry cases failed the single-registration assertion with two
calls each. Both controls passed. These are observations of the old
two-request protocol. Test committed registrations at the database
boundary if the transaction design below is adopted.

## Proposed correction for review

Make a corporate client request atomic. Keep the existing
`register_corporate_account` signature and non-client callers unchanged.
A new, distinctly named RPC would accept only the existing request fields,
use the caller's verified identity, register the new account using the
existing operation, and store details on that new account in the same
transaction. A details failure or zero affected rows must roll back
registration, administrator membership and any wallet bootstrap for
that request. Preserve any existing wallet. No client-supplied status,
role, account ID or balance should be accepted.

* Review a new migration and its rehearsal in `supabase/tests` before
  implementation. Verify the live dependencies and the next available
  number under the repository's migration rules when authorized. Leave
  00601 intact. Use explicit grants and a restricted search path. Check
  that unauthenticated and cross-user calls cannot create or edit data.
* In `packages/api/src/services/corporate.service.ts`, change only
  `submitClientRequest` and add contract tests. Preserve the request
  envelope, optional hours, return type and distinction between an
  unapplied function and an ambiguous response. Do not fall back to
  the two-write path after a timeout or a rejected transaction. On an
  older server, keep the form data and report that submission is
  unavailable until the new operation exists.
* Review ambiguous outcomes separately. A lost response can follow
  commit. Include an idempotency key scoped to the requester and the
  logical submission, with an atomic uniqueness check. A replay of
  the same request must return the same account. Reject a conflicting
  payload for an existing key. Do not deduplicate by company name.
  Decide the lifetime of an interrupted submission before shipping.
* Exercise both web forms and the shared native caller in
  `apps/client/src/components/CorporateRequestForm.tsx`. Confirm one
  account after a retry, no false success after a rollback, no duplicate
  membership or wallet, and a deliberate new request still works.
  Cover a double tap, a lost response, another user, a missing migration
  and the normal success path. A real device check remains pending.

## Plan review

Work ID `tg234-company-registration-plan`. The proposed change involves
money, access and schema. The personal cross-review runner is absent.
Independent plan review is pending. No implementation, migration, service
or application test change is included.
