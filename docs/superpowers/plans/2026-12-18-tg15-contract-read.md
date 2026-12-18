# TG-15 · Driver contract reads

[Reservation 12186](https://edua56621636.atlassian.net/browse/TG-15?focusedCommentId=12186) covers the contract section in the driver record at `fa0d993e`. Exercise only the read path with invented data, intercepted HTTP and simulated role providers. Do not sign, generate, request a signed URL, download or send a document.

1. Check the profile filter, acceptance date in Cuba, the Spanish and Romanian buttons and a confirmed empty result for the three full-detail roles. Make sure marketing sees its restricted profile without a contract request.
2. Compare a blocked contract query with a genuine empty result. Confirm that an obsolete response cannot replace a different driver's contract.
3. Run mutations in disposable copies, then the new tests on the original base and the branch. Run the applicable admin checks with a single worker, plus types, lint, language parity and review checks. Keep any real failures outside the passing suite and provide a replay.

The page, role hook and imported services involve access, dispatch and money. Read the general checklist and those three checklists. Only a new test and documentation are in scope. They touch no sensitive paths. The review runner is unavailable. The TG-271 correction below changes the service and the page; it is waiting for independent review.

## Verification

Run `pnpm --filter @tricigo/admin exec vitest run --maxWorkers=1 driverContractRead.screen`. Ten tests failed in a disposable copy after changing the displayed contract number, language condition, generation button and full-detail routing. All ten passed on the unmodified `fa0d993e` with just the new test added and on this branch. No mutations were made to the checkout.

The assertions distinguish the driver's profile ID from the user ID, check a UTC timestamp that falls on the previous day in Cuba, verify each available PDF language and exercise profile switching with a pending response. Marketing's restricted profile renders without a contract read. The checks cover UI behavior and requests under simulated roles. Server-side access checks and authenticated browser testing remain pending.

## TG-271

[Open finding, medium severity](https://edua56621636.atlassian.net/browse/TG-271). On 2026-12-18 at 20:28 UTC, Vitest rendered the driver record in jsdom on Linux using intercepted HTTP. Leave all successful reads in place except the contract GET. Return 403 with code 42501 for the selected profile. The record identifies the driver correctly but reports that no contract exists and offers generation.

| Simulated role | Successful contract read | Successful empty response | Refused read |
| --- | --- | --- | --- |
| Operator, admin or super admin | Number, acceptance date and available languages | Missing, with generation button | Incorrectly identical to empty |
| Marketing | Restricted profile uses no contract read | Not requested | Not requested |

![Offline test showing a contract and a failed read of the same synthetic profile](2026-12-18-tg15-contract-read.png)

Chromium rendered only the two contract sections from the captured operator test DOM, offline. The generation and download controls were never pressed. No document was generated, signed, fetched or emailed. A denied fixture does not establish a server permission issue.

### Proposed correction for independent review

`packages/api/src/services/admin.service.ts:1008-1020` returns null both for a successful empty query and for errors. The full-detail page at `apps/admin/src/app/drivers/[id]/page.tsx:209-222` independently converts a rejected contract read into null. The block at lines 986–1040 then offers generation.

Keep the rest of the profile usable if the contract read fails or the table is unavailable. Preserve explicit loading, unavailable, confirmed empty and present states. Show a retry for unavailable results. Offer generation only after a confirmed empty result and the existing capability check. Retest recovery, switching profiles during retry and the restricted marketing view. Keep the server authorization checks unchanged and review access, dispatch and money dependencies before changing the service or page.

### Correction

`adminService.getDriverContract` resolves null only after a read that succeeded with no row. A refused read, a missing table or a client error throws `AppError` with code `CONTRACT_READ_FAILED`, and a request that never reached the server throws `NetworkError`. `generateDriverContract` still returns null when the generated row cannot be read back. It has no other callers.

The full-detail page reads the contract on its own, outside the profile `Promise.all`, with four states: loading, unavailable, confirmed empty and present. Unavailable keeps the rest of the profile usable and shows a retry. Generation is offered only for a confirmed empty read and `drivers.review`. Only the newest read writes the section, and the page still remounts per profile (`key={id}`), so a late retry for one driver cannot reach another. Marketing's restricted view makes no contract read. Server authorization, RLS and migrations are unchanged. New text: `drivers.contract_loading`, `drivers.contract_unavailable` and `drivers.contract_retry` in es, en and pt.

### Regression tests

`driverContractRead.screen.test.tsx` adds the three refused reads (operator, admin, super admin), recovery after a retry and a profile switch while a retry is pending. `packages/api/src/services/__tests__/admin-contract.test.ts` separates an empty result from a refused read, a missing table, a network failure and a client error, and covers the read back after generation.

On `dec417aa4` the five new screen cases and four of the eight service cases failed; the ten committed controls passed. With the correction, all fifteen screen cases and all eight service cases pass, as do the seven admin screen files that render the driver page (163 tests). Admin and `packages/api` type checks, lint on the touched files and `pnpm check:i18n` pass.
