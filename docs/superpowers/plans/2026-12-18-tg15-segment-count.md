# TG-15 · Province totals in Segments

[Reservation 12462](https://edua56621636.atlassian.net/browse/TG-15?focusedCommentId=12462) covers only the order in which the province card accepts results from `admin_segment_users` on `/segments`. The card requests one row for a preview. Opening the list fetches a page and its total. The province ID alone cannot distinguish two requests for the same selection.

1. On `5e2bf3d3`, hold the first preview of A while selecting B and A again. Resolve the first request last. Repeat with a new full list for A returning before its preview. Check the visible count, list and export label in the real screen with synthetic HTTP.
2. Confirm that selecting a province while another segment loads does not cancel that list. Verify a failed preview and a successful retry. Retain the existing province change, clearing, paging and export checks.
3. Give previews their own freshness check. A new selection or an authoritative province list must invalidate older previews. Leave the independent list request guard intact.
4. Run the focused regression tests, all panel tests with one worker, type checking, lint, translations, review area detection and the local PR gate. Record red and green evidence and verify any shared QA entries.

The route and its campaign and city services match no sensitive review area. The independent test-account notice reads an access-sensitive service and stays unchanged. No change to roles, test-account rules, audiences, RPCs, dates, messaging or CSV generation. No live requests or accounts.

## TG-289

[Medium priority · TG-289](https://edua56621636.atlassian.net/browse/TG-289) was reproduced on December 18, 2026 at 22:05 UTC with the shared Segments screen for admin, super admin and marketing. The tests mount that page directly with simulated HTTP. They do not sign in or verify permissions.

1. Select province A and hold the one-row preview with a total of 41. Open its list and return two passengers with total 2. Release the preview. On `5e2bf3d3` the card returned to 41 while the list and export button still indicated 2.
2. Select A, B, then A. Hold A's first preview and return 20 for B and 30 for the second A. Release the first A. The stale total of 41 replaced 30.

![Extracts from the synthetic DOM showing the card, two rows and export button before and after the fix](2026-12-18-tg15-segment-count.png)

Each selection now invalidates earlier previews. A province list invalidates the current preview only when the list becomes visible. Invalidating at the start of a list request left the card blank if the user switched to another segment before the list returned. A separate test covers this case. Another checks recovery from a preview failure while an unrelated list is pending.

To reproduce, copy only the updated `segmentExport.screen.test.tsx` from `b6f29220` to the same path in a disposable checkout of `5e2bf3d3`. Run the first command there and both commands on the branch.

```sh
pnpm --filter @tricigo/admin exec vitest run --maxWorkers=1 segmentExport.screen
pnpm --filter @tricigo/admin exec vitest run --maxWorkers=1 segmentExport.screen segmentsUnavailable.screen
```

Two of the 16 export and list checks failed on the base. All 20 checks across both files passed after the fix. The image uses the actual test DOM with simplified styling. An authenticated desktop and mobile browser round remains pending.
