# TG-15 · Ride directory by city and Havana date

Section 5 covers ride list filters. The existing screen tests check the
home link for today, party search, status, payment, service, sorting and
pagination. Date utilities and API tests cover individual conversions.
This pass enters dates in the actual panel and checks the linked rides
and the independent total with the same synthetic responses.

1. Exercise both date controls together and separately. Check the first
   and last included instants and their neighbors for a short Havana day,
   a repeated midnight, and the extended UTC−4 winter at year end.
2. Change city and status, including a switch from page two. Check that
   rows and totals retain the selected dates and restart at the first row.
   Clear filters from an empty combination and from the advanced controls.
3. Delay a previous query and fail a current one. Check recovery with
   filters intact. Check that the date controls work independently of the
   city choices.
4. Verify the new cases against temporary regressions, an unmodified
   baseline and the branch. Run panel tests, types, lint, translation
   checks, area classification and the PR gate.

The route imports access and dispatch code. Only tests and evidence change.
Use synthetic roles and intercepted reads with the real screen and service.
No active trips, live data, exports, ride actions, prices or account changes.
Browser sessions and database authorization are outside this check.
