# TG-12 · Driver reviews after returning to the profile

## Test plan

Exercise item 13 with the driver reviews screen, its current profile,
the review service and synthetic HTTP. Existing tests cover translated
tags. Check the selected driver, visible reviews, newest-first order,
first page size, real empty results, replacing the list and summary
on focus and recovery via the retry button. No review reports, live
accounts or server changes. Keep the existing screen and service intact.

Before editing, the route, auth store, tag component and review service
mapped to access. Read the general and access checklists. Any proposed
runtime fix needs independent review first.

1. Add controls that break when the request filters, replacement,
   summary refresh or retry are broken in a disposable copy.
2. Separately probe a failed read followed by successful focus and
   out-of-order focus reads. Compare the list with its summary.
3. Run driver tests, types, lint and locale checks. Record evidence
   and missing device checks separately from any fix.
