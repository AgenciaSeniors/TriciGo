# TG-15 · Incident list reads

Section 7 includes incidents. Existing screen coverage checks the home link,
labels, actions and detail. This pass tests the list at `/incidents` with
synthetic HTTP reads. The real screen, capabilities and both read services
run locally. It does not test database permissions or deployed sessions.

1. Check the data source and visible actions for each role. Marketing reads
   the panel view. Operations and administrators read the incident table.
   No actions are submitted.
2. Exercise open, investigating and resolved tabs, pagination, resetting
   the page, a retry on page two and a late success or failure after
   switching tabs. Compare the table and compact cards.
3. In a separate reproduction, check whether the last full page offers
   another page without any results. Compare exact multiples of 20 with
   neighboring sizes on both read paths. Record the first and last visible
   rows and whether Previous restores the last real page.
4. Confirm the new tests detect regressions in a disposable copy, then run
   them against the clean base and the branch. Run the admin suite, type
   checking, lint, translation parity, area detection and PR checks.

The page imports services in the access and money review areas. Limit this
branch to screen tests and QA evidence. Any production change to the page
or those services needs a separate plan review.
