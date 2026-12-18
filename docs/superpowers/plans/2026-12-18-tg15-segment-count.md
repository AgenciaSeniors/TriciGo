# TG-15 · Province totals in Segments

[Reservation 12462](https://edua56621636.atlassian.net/browse/TG-15?focusedCommentId=12462) covers only the order in which the province card accepts results from `admin_segment_users` on `/segments`. The card requests one row for a preview. Opening the list fetches a page and its total. The province ID alone cannot distinguish two requests for the same selection.

1. On `5e2bf3d3`, hold the first preview of A while selecting B and A again. Resolve the first request last. Repeat with a new full list for A returning before its preview. Check the visible count, list and export label in the real screen with synthetic HTTP.
2. Confirm that selecting a province while another segment loads does not cancel that list. Verify a failed preview and a successful retry. Retain the existing province change, clearing, paging and export checks.
3. Give previews their own freshness check. A new selection or an authoritative province list must invalidate older previews. Leave the independent list request guard intact.
4. Run the focused regression tests, all panel tests with one worker, type checking, lint, translations, review area detection and the local PR gate. Record red and green evidence and verify any shared QA entries.

The route and its campaign and city services match no sensitive review area. The independent test-account notice reads an access-sensitive service and stays unchanged. No change to roles, test-account rules, audiences, RPCs, dates, messaging or CSV generation. No live requests or accounts.
