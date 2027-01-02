# TG-15 · User directory reads

Point 6, /users. Local screen tests only. The four simulated panel roles can
open the list. This checks what the screen requests and displays. It does
not check authentication, server authorization, user details or blocking.

1. Mount the real page with the existing paging fixture and synthetic rows.
   Intersect the driver tab and blocked state with one Havana calendar day.
   Verify both page and count at the boundaries of the short and long days.
2. Delay an older request, fail the newer one, then retry. Check the error
   is distinct from an empty list and late results cannot replace recovery.
3. Clear a pending search and filters. Verify the stale input cannot
   accidentally run a new search after the debounce expires.
4. Prove sensitivity by temporarily breaking each behavior in this isolated
   checkout, restoring the original before running the final checks.

## Results

On `373eda8d` all 20 new tests passed. The date inputs represent Havana
days regardless of the browser's time zone. The cases include a repeated
midnight (2 November 2025), a skipped midnight (8 March 2026) and the
extended summer time rule (1 November 2026). The last day ends at 04:00 UTC
on 2 November under the repository's Cuba time rules. The fixtures include
one millisecond before each boundary and the boundary itself, plus rows
excluded by role and active state. The exact rows and both HTTP predicates
are checked independently.

For the retry case a delayed passenger page finishes after the driver page
failed with a synthetic 503 and recovered on retry. Export stays disabled
during the pending read and the failure. The search case clears the form at
299 ms and advances past the 300 ms delay.

### Reproduce the sensitivity checks

In a disposable checkout, change one line of
`apps/admin/src/app/users/page.tsx` at a time. Run
`pnpm --filter @tricigo/admin exec vitest run --maxWorkers=1 userDirectoryFilters -t "<group>"`.
Restore that line before the next case.

| Group | Temporary change | Observed result |
|---|---|---|
| combines role | Pass an empty string to the dateTo filter | 12 failed, missing upper bound |
| retries the failed | Set the table's onRetry to clearFilters | 4 failed, only one driver read |
| clears a pending | Omit setSearch('') in clearFilters | 4 failed, previous search remained |

With the original page restored, run
`pnpm --filter @tricigo/admin exec vitest run --maxWorkers=1 userDirectoryFilters panelLists panelPaging panelPagination`.
Real browser sessions for each role and QA account actions remain open.

### Separate finding · TG-222 also affects /users

The 52 focused checks passed after restoring the page. The new 20 passed
again under `TZ=Pacific/Auckland`. A separate probe found the same
shared footer problem as the one reported in TG-222 on the rides page.
The permanent retry test checks that the table body shows an error
instead of its filtered empty state. The footer can still say “Sin resultados”
at the same time. The table fix belongs to the active TG-222 reservation.

To reproduce, in a temporary copy of the retry test record
`const prior = summary()` immediately before pressing Retry. After the
last assertion add `expect(prior).not.toBe(tr('admin:pagination.empty'))`.
Run the copy with `-t 'retries the failed'`. All four simulated roles
fail the extra assertion. HEAD returns one matching driver, GET returns
503 and the error alert is visible. After retry the footer reads “1 a 1 de 1”.
A new check should distinguish this case from a successful zero-row read
when the shared table fix is available.

![Selected Vitest output from the isolated probe](2026-12-18-tg15-user-directory-footer.png)
