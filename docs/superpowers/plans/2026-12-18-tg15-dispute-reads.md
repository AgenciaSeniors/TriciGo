# TG-15 · Dispute list and selection reads

Section 7 includes disputes. Existing tests cover case actions and reading
a single proposal. Test the tray and the selected case independently when
staff move quickly between statuses or cases.

1. Exercise each status tab and the unfiltered list with the four simulated
   panel roles. Check the active filter, count, rows and role-specific source.
   Retry a failed read and distinguish a successful empty response.
2. Select two cases in turn. Check that a proposal belongs to the displayed
   case, that switching tabs clears the selection and that marketing does
   not request proposals. Never press any case or payment action.
3. In a separate copy, delay the first read until after the second. Check
   successful and failed old responses, including a missing proposal.
   Capture any mismatch and prepare a reusable regression for review.
4. Exercise the permanent tests against deliberate regressions in a
   disposable copy, then against the clean base and branch. Run admin
   tests, types, lint, translation, area and pull request checks.

The route and imported services include money and access review areas.
Limit this branch to screen tests with intercepted synthetic GET requests
and QA documentation. The tests do not establish database authorization,
server payment behavior or the state of a deployed browser session.
