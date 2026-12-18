# TG-15 · Driver directory filters and recovery

Section 4 covers the `/drivers` list. Existing screen tests check links from
the home page, server sorting, page size and the pending queue. This pass
covers how the additional controls combine and how the screen recovers
when its independent reads disagree or fail.

1. Compare the visible driver links and the filters sent for the list and
   counts after choosing province, vehicle, minimum rating, activity, trips
   and registration date. Check the time boundaries with a fixed clock.
2. Clear the combined controls and verify that a pending search cannot
   reapply an old filter. Check a rapid change with a delayed first reply.
3. Fail a counter independently of the page. Fail the page independently
   of the counters and retry with the same filters. Compare the result
   with a successful read that genuinely found no matching drivers.
4. Run deliberate regressions in an isolated copy and pass the same tests
   on the original source. Check the full admin suite, types, lint,
   translations, changed areas and the PR gate.

The route and read service fall under access review. Change tests and
evidence only. Use the real screen, list hooks and services, a synthetic
panel role and intercepted HTTP. No real profiles, exports, account actions,
live authorization checks or database access.
