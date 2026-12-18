# TG-15 · Passenger segments and CSV export

Section 3 covers the panel's segment lists and download. Service tests already
cover paging in isolation. Use the real Segments page, services, translations
and CSV writer. Stub HTTP and the browser's download boundary only, with invented
passenger and city data. Keep campaigns and the visual redesign outside this work.

## Plan

1. Verify the six named groups use their own counts and request the right segment
   even after a province has been selected. Check the empty list and export button.
2. Change province or group with an earlier request in flight. Verify stale rows
   cannot replace the current list and clearing the selection disables export.
3. Open a later table page and export a complete province across the 1,000-row
   boundary. Inspect the actual CSV bytes, column order, special characters,
   missing fields and all three marketing consent labels. Check the filter on
   every page and verify the download has no internal IDs.
4. Fail a later export page. Check for a useful error, no partial download and
   a retry from the first page. Check a refused list request and recovery.
5. Compare the same tests in two isolated archives of master, introducing
   deliberate regressions in one only. Run the full panel suite, type checking,
   lint, i18n and review area checks. Document independent findings separately.

## Limits

Only this plan and screen tests change. No live database, real accounts,
campaign actions or external files are involved. The server decides membership,
email eligibility and permissions. Those checks and actual device downloads
remain outside the scope of these local tests.
