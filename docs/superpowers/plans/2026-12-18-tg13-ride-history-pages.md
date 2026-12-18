# TG-13 — Rider history status and pagination

## Plan

The [QA plan](../../qa/plan-2.0.0.md) includes “Mis viajes” in the rider round. Start at `90262412` with a read-only check of the native history tab. The existing filter screen test covers service and payment choices. The tab refresh tests exercise paging against a stubbed service. This pass combines the status controls, actual history query builder and rendered list.

1. Use fictional history rows and simulated HTTP GETs. Check the distinction between an account with no rides and a filter with no matches. Clear the filter and check the request and rows together.
2. Check that a full filtered page offers another read, that changing status restarts at the first page and that a delayed page from the previous status cannot replace the new results.
3. Fail a filtered page and retry. Verify that the status survives recovery and that overlapping or empty pages neither duplicate nor discard the visible history.
4. Run deliberate regressions in a disposable client copy. Verify the original with focused and full client tests, type checks, lint, translations and the PR gate. Report any distinct defect separately with reproduction steps.

The tab classifies as dispatch. The ride service and imported dependencies also classify as access and money. Only new tests and documentation are planned. No runtime, trip, account, scheduling, fare, CSV, notification or service changes are in scope. The harness does not contact a live backend or verify a native device.
