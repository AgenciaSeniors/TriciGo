# TG-12 · Driver performance summary reads

Base fa0d993e. Keep the real driver performance route and focus hook.
Stub the summary and trend API methods before rendering. Use only synthetic
counts for a single profile. Do not access any backend, change account
data, compute actual rates or modify the application.

1. Reject the initial summary calls. Check whether the app distinguishes
   an unavailable read from a confirmed absence of data. Restore the
   response and verify the latest summary on focus.
2. Load a valid summary. Start two refreshes. Complete the newer request
   first, then settle the older one with either a stale success or a
   failure. Check the current values and cancellation warning after each.
3. Document reproducible failures separately. Keep recovery and ordered
   refresh controls in the suite. Test the controls with a simulated
   outage that persists. Record any proposal as pending independent
   review. The route and driverService map to access, dispatch and money.

## Reproduction on driver 1.8.1

On 2026-12-18 at 20:26 and 20:27 UTC, Vitest and jsdom on Linux mounted
the real Profile → Mi desempeño screen with synthetic summary responses.
The trend was empty for all cases. No backend, device, trip, penalty or
balance was involved. The capture represents visible text from the DOM.

![Observed states on the driver screen](./2026-12-18-tg12-driver-performance-reads.png)

Run `../../node_modules/.bin/vitest run --maxWorkers=1 driverPerformanceReads.screen`
from `apps/driver`. Use the following probes only in a disposable copy of
`src/screens/__tests__/driverPerformanceReads.screen.test.tsx`. Each run
of the two probes failed both checks with two passing controls.

### TG-267 · A failure looks like a confirmed absence

In the first test insert the following before `const calls`.

```ts
expect.soft(screenText()).not.toContain('Sin datos disponibles');
```

After both initial reads reject, the screen shows “Sin datos disponibles”
with no retry control. Returning to the screen with a successful response
restores the summary. The failure handler logs the error and the loading
flag clears. There is no separate state for an unavailable read.

### TG-268 · An older result revives a warning

Duplicate the last test, change “fails late” to “succeeds late” and
replace the deferred rejection with a successful prior response.

```ts
let resolveOlder!: (value: Summary) => void;
const pending = new Promise<Summary>((resolve) => { resolveOlder = resolve; });
// Keep both refocus calls and the first expectRecentSummary().
await act(async () => { resolveOlder(prior); });
expectRecentSummary();
```

After the second refocus finishes, acceptance is 91%, cancellations 10%
and response time 12s. Completing the older refresh replaces those
values with 72%, 20% and 19s and restores the warning about exceeding
15% cancellations. The screen commits every successful result directly.
A late rejection alone leaves the current numbers in place.

## Proposed correction pending independent plan review

1. In the driver performance route, distinguish initial failure from an
   empty result. Offer a localized retry. Keep a valid summary visible
   during refresh for the same driver and clear any stale error on success.
2. Give the current profile and latest request exclusive ownership of
   the displayed summary, loading state and error. Invalidate superseded
   reads on profile changes and unmount. Keep foreground refresh. Do not
   change the rates, thresholds, trend query or backend.
3. Activate both probes with the correction. Exercise slow successes,
   delayed failures, manual retry, missing profile and switching profiles.
   Verify the real app on Android and iOS under intermittent connectivity.

The personal cross-review runner was unavailable. This is a proposal.
No application or service changes are included. With the supplied controls,
all three summary tests pass. Keeping the simulated outage active breaks
all three. The related contrast and locale suites bring the total to 14.

## Correction implemented (2026-12-18)

Applied on the branch of draft PR #1660 without the independent plan review,
which is still pending. Only `apps/driver/app/profile/performance.tsx` and the
driver locale files changed. Rates, thresholds, the trend query and the backend
are untouched.

- The screen keeps one read state for the current profile: loading, ready
  (with or without a summary) or error. A failed read with no figures for the
  driver shows `performance.load_error` and a `performance.retry` button.
  "Sin datos disponibles" appears only after a successful answer without a
  summary. A failed refresh keeps the figures already shown for that driver.
- Each read takes a number; only the newest one writes the screen. A profile
  change and the unmount move the number on, so pending reads write nothing.
  A summary of another profile is never shown, not even while the new one loads.
  Focus and foreground refresh are kept.
- The probes above are now regressions in
  `src/screens/__tests__/driverPerformanceReads.screen.test.tsx`, with delayed
  failure, manual retry (successful and failing), confirmed empty answer,
  missing profile, switching profiles in both orders, late older success and
  failure, and unmount. 14 tests: 8 red on `4965319` with the screen unchanged,
  14 green after (commits f3f4d67 and 44ca0b1 carry the outputs).

Still open: verification on Android and iOS under intermittent connectivity,
and the independent review of this plan and code.
