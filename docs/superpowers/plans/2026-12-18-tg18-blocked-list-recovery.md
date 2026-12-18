# TG-18 point 1 · Web blocked list recovery

## Scope

Exercise the real blocked list and service in the web screen harness with
synthetic HTTP replies. A rider returning to a tab should see the current
list, even if a previous request is still pending. Do not change the page,
mobile clients, API, permissions or dispatch. Do not contact live services.

1. Check that hidden tabs ignore focus and visibility events. Returning to
   a visible tab should recover from the initial failure without a reload.
2. Hold a manual retry open after the first failure. Let a return to the tab
   supply the current list, then finish the retry with obsolete data or an
   error. The new list must remain visible and usable.
3. Deliver the read started by a visibility event after a more recent focus
   read. A current empty list must survive the older, nonempty reply.
4. Compare these scenarios with the version before #1480, run the full
   driver safety suite and check the web app's types and lint. Record the
   exact scope of simulation. Phone and real-account checks remain open.

## Reproduction

Use a disposable checkout of this branch with the web dependencies installed.
The first command substitutes only the historical page. The tests, services
and harness stay at this branch's versions. Restore the current page in
that disposable checkout before running the broader checks.

```sh
page=apps/web/src/app/profile/blocked-users/page.tsx
git show 8aac657f:"$page" > "$page"
pnpm --filter @tricigo/web exec vitest run --maxWorkers=1 driverSafety -t 'blocked list recovery on tab return'
git show HEAD:"$page" > "$page"
pnpm --filter @tricigo/web exec vitest run --maxWorkers=1 driverSafety rideDetailTrail trackShare
pnpm --filter @tricigo/web check-types
pnpm --filter @tricigo/web lint
```

All four cases failed with the page before #1480. That page did not make
a second request on return. With the page in `373eda8d` all 29 driver safety
cases passed. The test backend records RPC requests but never blocks or
unblocks a real user. Visibility and focus events are synthetic. The
actual browser lifecycle, matching behavior and QA accounts still need
the checks described in TG-18 and TG-14.

A second local control kept the focus listeners but temporarily removed the
visibility check and the guards against outdated list results. All four
new cases failed again. The hidden tab sent three reads instead of one.
Both late retries displaced the current row and the old visibility reply
replaced the current empty state. Restoring the original page byte for
byte made all four pass. The wider run passed 73 tests in four files.
Web type checking passed. Lint reported 19 warnings in unchanged files.
