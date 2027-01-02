# TG-12 · Driver penalty history reads

1. Exercise Profile → Penalties with a synthetic account and intercepted
   REST responses. Inspect the read, displayed amounts and empty state.
2. Check focus, foreground and retry. Hold a response and release it after
   a newer empty list. Try both late rows and a late error. Check that
   recovery on focus clears any previous failure.
3. Check each passing assertion against a local mutation. Keep any failing
   scenarios reproducible separately. Leave the app, service, financial
   data and permission checks unchanged.

## Findings on fa0d993e

Driver 1.8.1, 2026-12-18 20:23 UTC. The screen tests use jsdom with
the real driver service and synthetic HTTP. The same five probes failed
twice. The four controls passed on both runs. No penalty was applied.

![Selected Vitest output for penalty history](2026-12-18-tg12-driver-penalty-reads.png)

| Issue | Trigger | Result | Expected |
|---|---|---|---|
| TG-255 | Return to the screen or foreground the app after a 503. The next read succeeds. | The previous error still covers both rows. | Show the current rows and total. |
| TG-256 | Hold a focus read. Foreground the app and confirm an empty list. Finish the older read with two rows or a 503. | The old 170 CUP total or the error replaces the confirmed empty list. | Only the latest read can change the list, summary or error. |
| TG-257 | Retry after a 503. Hold the response, then return two rows. | The screen announces no penalties while waiting. | Wait for a confirmed empty result before saying the history is empty. |

The screen sets an error on failure and clears it only in the retry
handler. Every completion can update the view regardless of read order.
Retry clears the error without putting the initial empty view back into
a loading state. Any runtime change to this screen needs review for
access, dispatch and money. This PR only tests the current behavior.

## Proposed correction for TG-255, TG-256 and TG-257

**Goal.** Show a driver's latest confirmed penalty history, including an
empty result, without letting a delayed response or a previous account
change the visible state. The existing PR covers tests and documentation.
Runtime work starts only after plan review.

### Files and sequence

1. In `apps/driver/src/screens/__tests__/driverPenaltyReads.screen.test.tsx`
   promote the five probes below to permanent regressions. Keep the four
   controls. Reproduce the failures on the implementation base first.
2. In `apps/driver/app/profile/penalties.tsx`, let `PenaltiesScreen` read the
   current user from `useAuthStore`. Put the list and its request state in a
   local child keyed by user ID. With no user, mount no list and start no
   GET. An account change, including logout, must immediately remove the
   old rows, total and error. A new ID starts its own initial load.
3. In that child, use the existing `useRefreshOnFocus` as the sole initial,
   refocus and foreground trigger. Remove the extra mount call. The hook
   subscribes once and saves the current callback in a ref. A callback
   change alone cannot initiate an account-specific load, hence the key.
   Route `onRefresh` and the `ErrorState` retry button through the same
   stable `fetchData` entry point. Do not change the shared hook.
4. Increment a component-local request counter before each read and
   invalidate it on cleanup. Capture the counter in the request. Ignore
   every older success, error and completion, including a late attempt to
   stop a newer spinner. Apply the current result as a single state update.
   Keep the read contract of `driverService.getCancellationPenalties(userId, 50)`
   in `packages/api/src/services/driver.service.ts`.
5. Distinguish initial loading, a confirmed result with optional refresh,
   and failure. Initial load and retry after failure render a progress
   indicator until the latest attempt settles. Keep previously confirmed
   rows visible during refresh, with a refresh indicator. Show the empty
   message only for a confirmed empty array. A current success replaces
   both data and error. A current failure shows the existing retryable
   `ErrorState`. Derive `totalAmount` from the same rows used by the list.
   Keep existing translated labels, back navigation, insets and CUP format.
6. Record app version, test evidence and remaining device checks in
   `docs/qa/bugs-rondas.md` and the three issues. Keep them open until the
   actual change is reviewed and device verification is recorded.

### Acceptance and additional experiments

Use intercepted HTTP and synthetic IDs and amounts. Run the controls and
the five cases in the findings table. Require all nine to pass after the
fix. Add these boundaries in the implementation PR.

- One initial GET with an authenticated user. No GET before the user is
  available. Swap A for B while A is delayed. Return B first, then A.
  Neither A's error nor A's amount may appear. Repeat with logout and
  unmount before completion. No reads after unmount.
- Reverse the completion order in TG-256. An older success must not stop
  the pending indicator or overwrite a newer failure. A second retry that
  also fails must keep Retry available. A later confirmed empty success
  must remove the error and total.
- Check pull-to-refresh separately on a QA phone. Interrupt connectivity
  and restore it. Check the progress indicator, repeated pulls, leaving
  and returning, a foreground event and subsequent back navigation.
  Record no account details. A jsdom result cannot confirm a native gesture.

### Review checklist and risks

- **Access** (`docs/review/access.md`). Verify the current user filter,
  the account-switch experiment and no cross-account retention. Existing
  RLS remains authoritative. The synthetic service response proves only
  the client query. No auth, role, table, policy, grant or RPC change.
- **Dispatch** (`docs/review/dispatch.md`). Limit changes to list reads.
  Verify that refresh and retry perform only the expected GETs. No ride
  state change, cancellation, offer, GPS check, event channel or timer.
- **Money** (`docs/review/money.md`). Preserve newest-first ordering, the
  50-row limit, integer CUP values and `formatCUP`. Keep 125 + 45 displayed
  as a 170 CUP deduction. Replaying Retry cannot issue or reverse a penalty.
  Assert no mutating requests. No payment, commission, wallet or ledger
  operation. A returned subset does not establish an all-time balance.
- **Rejected alternatives.** Clearing the error only on success still lets
  an old error win. A shared in-flight lock can discard the foreground
  refresh. A global cache can retain another driver's rows. Avoid changing
  shared service behavior for a screen-local race.
- **Rollback.** Keep this read fix separable. If it regresses, revert the
  screen change through the normal review process and retain the evidence.
  There is no migration or financial correction to undo.

## Verification commands for the reviewer

Run from the root of the PR checkout with its existing dependencies. The
first commands show the intended runtime scope and run the green controls.

```sh
printf '%s\0' apps/driver/app/profile/penalties.tsx | node scripts/review-areas.mjs --stdin
sed -n '19,60p;87,91p;118,139p' apps/driver/app/profile/penalties.tsx
sed -n '22,44p' apps/driver/src/hooks/useRefreshOnFocus.ts
sed -n '1565,1580p' packages/api/src/services/driver.service.ts
sed -n '153,159p' packages/utils/src/currency.ts
corepack pnpm --filter @tricigo/driver exec vitest run --project screens driverPenaltyReads bottomEdge pendingApproval --maxWorkers=1
```

The current PR yields 29 passing tests. The area check for the proposed
screen names access, dispatch and money. The committed test and plan
alone do not touch a sensitive area.

### Reproduce the three open issues

Run the block below in a disposable PR checkout. It combines the existing
controls and the probes from this document in a temporary sibling file,
then removes that file on exit. No tracked file is modified. Expect Vitest
to exit **1** with **five failed, four passed**. Confirm the failure names
and assertions against the table above. Any other failure needs diagnosis.

```sh
python3 - <<'PY'
from pathlib import Path
from subprocess import run
from tempfile import NamedTemporaryFile

plan = Path('docs/superpowers/plans/2026-12-18-tg12-driver-penalty-reads.md')
tests = Path('apps/driver/src/screens/__tests__')
source = tests / 'driverPenaltyReads.screen.test.tsx'
probes = plan.read_text().split('\n```tsx\n', 1)[1].split('\n```', 1)[0]
assert "describe('penalty recovery and late responses'" in probes
with NamedTemporaryFile(mode='w', dir=tests, prefix='penaltyReview',
                        suffix='.screen.test.tsx') as scratch:
    scratch.write(source.read_text() + '\n' + probes + '\n')
    scratch.flush()
    result = run(['corepack', 'pnpm', '--filter', '@tricigo/driver', 'exec',
                  'vitest', 'run', '--project', 'screens',
                  Path(scratch.name).name, '--maxWorkers=1'])
raise SystemExit(result.returncode)
PY
```

### Probes to promote after plan review

```tsx

describe('penalty recovery and late responses', () => {
  it.each(['focus', 'foreground'] as const)('clears the earlier error after a successful %s read', async via => {
    await open(failed);
    expect(getButton(tr('retry'))).toBeTruthy();
    const initial = reads().length;
    backend.onPath(path, () => json(rows));
    await resume(via);
    expect(reads()).toHaveLength(initial + 1);
    expect(screenText()).toContain('-170 CUP');
    expect(screenText()).not.toContain(tr('retry'));
  });

  it.each(['rows', 'error'])('preserves the confirmed empty list after late %s', async outcome => {
    await open(() => json(rows));
    let finish!: (r: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    backend.onPath(path, () => pending);
    const initial = reads().length;
    await resume('focus');
    expect(reads()).toHaveLength(initial + 1);
    backend.onPath(path, () => json([]));
    await resume('foreground');
    expect(screenText()).toContain(empty());
    await act(async () => { finish(outcome === 'rows' ? json(rows) : failed()); });
    await flush();
    expect(screenText()).toContain(empty());
    expect(screenText()).not.toContain(total());
    expect(screenText()).not.toContain(tr('retry'));
  });

  it('does not announce an empty history while retry is pending', async () => {
    await open(failed);
    let finish!: (r: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    backend.onPath(path, () => pending);
    await press(getButton(tr('retry')));
    await flush();
    const during = screenText();
    await act(async () => { finish(json(rows)); });
    await flush();
    expect(screenText()).toContain('-170 CUP');
    expect(during).not.toContain(empty());
  });
});
```

## Checks on the committed tests

Run the focused command without the extra block. In a disposable copy,
make one change at a time to `apps/driver/app/profile/penalties.tsx`
and restore the file between runs.

| Temporary change | Checks that failed |
|---|---|
| Change the read limit from 50 to 10. | Query and amounts |
| Replace the addition in the reducer with the last row's amount. | Query and amounts, retry |
| Remove the focus hook. | Returning on focus, returning to foreground |
| Clear the error on retry without calling fetchData. | Retry |

The four controls and 25 related checks passed with the original screen.
The focus and foreground cases also check that unmounting stops further
reads. To repeat this on a QA phone, use a test account and controlled
connectivity, verify return and retry states, and compare the visible
amounts with the latest confirmed read. No native gesture or device
lifecycle was exercised here.

## Plan review

Work ID `tg-255-257-driver-penalties-plan`. Proposed areas are access,
dispatch and money. The plan is pending independent review under
`.agents/skills/cross-plan-tricigo/SKILL.md`. The Codex runner check and
plan context command stopped before round one because the personal
`cross-review` runner is missing in this environment. No verdict or
review findings exist. Do not infer approval from CI.

The author ran the two reviewer blocks on 2026-12-18. The focused suite
passed 29/29. The temporary suite exited 1 with exactly the five expected
failures and four passing controls. The temporary file was removed.

On a review host with the runner, use the work ID above and the three
areas for plan review. Record the verdict and disposition of any findings
here before implementation. The reviewer must run a passing check and
try an additional case independently. The future screen diff also needs
the three area reviewers and a separate code review under
`.agents/skills/cross-review-tricigo/SKILL.md`.

## Implementation (fix is in)

Branch `claude/driver-penalties-race-fix-7ln1c8`, on top of `0e0b886f4`.
Only `apps/driver/app/profile/penalties.tsx` changed at runtime; the
service call, texts and CUP formatting are the same.

- `PenaltiesScreen` reads the user from `useAuthStore` and renders
  `PenaltyHistory` keyed by the user ID (`signed-out` with no user, which
  makes no GET). Switching accounts or logging out drops the old rows,
  total and error at once.
- `useRefreshOnFocus(fetchData)` is the only trigger for the first read,
  focus and foreground. The extra mount effect is gone, so opening the
  screen makes one GET.
- A local counter (`latestRequest`) is bumped before each read and on
  unmount. An older success or error is ignored, including its attempt to
  stop the refresh spinner.
- State is `loading | ready(rows) | error(message)`. Retry sets `loading`,
  which shows an `ActivityIndicator` (`testID="penalties-loading"`). The
  empty message shows only for a confirmed empty array. The total is
  derived from the same rows as the list.

### Tests

`apps/driver/src/screens/__tests__/driverPenaltyReads.screen.test.tsx` now
holds the four controls, the five probes as regressions and these
boundaries: one GET on open and no writes, no GET before the user is
known, account switch while A is pending (late rows and late error),
logout while a read is pending, an answer after unmount, an older success
after a newer failure, an older success during a pending retry, and a
second failed retry followed by an empty answer.

On `0e0b886f4` with the screen unchanged: 11 failed, 7 passed. After the
fix: 18 passed. Removing the newest-request check fails 4; removing the
loading state on Retry fails 2. The focused command
(`driverPenaltyReads bottomEdge pendingApproval`) passes 43/43, driver
`tsc --noEmit` and eslint with `tools/lint-rules.config.mjs` exit 0, and
`pnpm check:i18n` passes (no new keys).

Still open: plan and code review for access, dispatch and money, and the
QA phone checks for pull to refresh listed above. Keep TG-255, TG-256 and
TG-257 open until both are recorded.
