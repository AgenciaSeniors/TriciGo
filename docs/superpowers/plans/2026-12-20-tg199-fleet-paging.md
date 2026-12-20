# TG-199 · Stop the fleet directory on the final full page

## Goal

Show at most 20 accounts per page on `/businesses` and enable Next only
when another account matches the selected status. Respect the same
operator, admin and super_admin route checks. Keep both fleet lookups
and the pending badge scoped to visible accounts.

## Evidence and validation plan

Reproduce the two exact boundaries from [the original QA pass](2026-12-18-tg15-fleet-directory-qa.md#standalone-reproduction)
on the current base. Verify the existing paging helper independently
with tied creation dates and an extra account at each
boundary. Check the existing directory tests for badge and retry coverage.

## Proposed change for cross-plan review

1. In `packages/api/src/services/corporate.service.ts`, add a directory
   reader alongside `listAccounts`. Preserve the array-returning API.
   Select the fields used by the table and fleet helpers only
   (`id, name, is_fleet_owner, contact_phone, status, current_month_spent,
   monthly_budget_trc, created_at`) from `corporate_accounts`. Return a
   `PanelPageResult` of the corresponding `Pick<CorporateAccount, …>`.
   Use the existing client and the same optional status equality filter
   before paging. Keep the existing role checks and row policies.
2. Use `readPage` from `packages/api/src/pagination.ts` with page size
   20 and `['created_at']`. The helper breaks ties by ascending ID.
   Its inclusive range spans 0–20, 20–40 and 40–60. The final row only
   sets `hasMore`. Simply passing 21 to the existing reader would skip
   account 21 when moving to the second page.
3. In `apps/admin/src/app/businesses/page.tsx`, use the projected type
   for the table and use only the returned `rows` in
   `getAccountIdsWithFleet` and `getPendingMemberCounts`. Check
   `isLatest()` after the account read and again after both dependent
   lookups. Publish rows, badges and `hasMore` together. Keep the page
   stride, retry action, page label and reset on filter changes. A current
   read failure must clear all three results and disable Next. Stale
   successes and failures cannot change the current rows or controls.
4. Keep `fleetDirectory.screen.test.tsx` intact. Add the boundary cases
   below in a new screen suite. Extend service coverage to verify the
   selected fields, ordering and status before slicing. Use equal times
   and reverse IDs in the fixture. Verify the full ordered sequence once
   across all pages and that no call for badges includes a hidden ID.

| Matching rows | Visible page sizes | Next enabled on pages |
| --- | --- | --- |
| 0, 1 or 19 | 0, 1 or 19 | None |
| 20 | 20 | None |
| 21 | 20, 1 | First |
| 40 | 20, 20 | First |
| 41 | 20, 20, 1 | First and second |

Include 20 approved accounts and one pending account, then reverse
the filters. Inject a late result for the earlier tab. Fail each of the
three reads on the final page, then retry. The latest successful read
must restore the filtered page, badges and final Next state. A hidden
21st account with members pending review must not contribute any badge.

## Risks and release boundary

The account service and fleet dependency require access and money
review. A user must not obtain additional accounts by changing the
page or filter. Verify unchanged role routing and policies with authorized
test accounts during the separate role round. The extra row is subject
to the same authorization and filter. It does reach the client, so the
projection excludes unused fields such as tax ID and email. Synthetic
HTTP tests cannot establish live policy behavior. No balance, quota,
membership, billing, grant, migration or policy changes are proposed.

The ID tie-breaker is deterministic for a stable dataset. Concurrent
deletes may still empty a page already requested. This change only
prevents advancing beyond known results on a full page. Roll back the
directory reader and caller together if the existing badges or filter
contract regress.

## Verification commands for the reviewer

From a clean worktree, run the existing green suite. The original
five-case reproduction linked above can be run separately in a disposable
checkout. On `757db753` all 10 directory tests passed. The reproduction
failed for 20 and 40 and passed for 19, 21 and 41.

```sh
(cd apps/admin && pnpm exec vitest run --maxWorkers=1 fleetDirectory.screen)
printf '%s\n' apps/admin/src/app/businesses/page.tsx packages/api/src/services/{corporate,fleet}.service.ts | node scripts/review-areas.mjs --stdin
```

The following offline probe exercises the current helper with prefiltered
rows, including a final partial page and equal timestamps. It checks the
requested order and ranges. The service and UI remain unmodified.

```sh
node --experimental-strip-types --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { readPage } from './packages/api/src/pagination.ts'
for (const count of [0, 1, 19, 20, 21, 39, 40, 41, 60, 61]) {
  const rows = Array.from({ length: count }, (_, id) => ({ id, created_at: 1 }))
  const visible = []
  for (let page = 0; page < Math.max(1, Math.ceil(count / 20)); page++) {
    const order = []
    const query = {
      order(key, options) { order.push([key, options.ascending]); return this },
      range(start, end) {
        assert.deepEqual(order, [['created_at', false], ['id', true]])
        assert.deepEqual([start, end], [page * 20, page * 20 + 20])
        return { data: rows.slice(start, end + 1), error: null }
      }
    }
    const result = await readPage(query, { page, pageSize: 20 }, ['created_at'])
    assert.equal(result.hasMore, count > (page + 1) * 20)
    assert.ok(result.rows.length <= 20)
    visible.push(...result.rows)
  }
  assert.deepEqual(visible, rows)
}
console.log('10 paging cases passed')
JS
```

Cross-plan review is pending. The helper check does not approve an
implementation or replace the role and device round.
