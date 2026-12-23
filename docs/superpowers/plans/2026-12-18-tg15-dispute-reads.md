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

## TG-235

[Wrong proposal under the selected dispute](https://edua56621636.atlassian.net/browse/TG-235).
Highest priority, open. The observed issue is an incorrect proposal on
screen and a risk of acting on a different dispute. No payment action was
pressed, no operation was sent and no financial loss was established.

1. Open Escalated and select AAA. Hold the GET for its pending proposal.
2. Select BBB, then return BBB's proposal for 200 synthetic units. Verify
   that the currently selected ride, statement and proposal all belong to BBB.
3. Return AAA's proposal for 100. BBB stays selected with its own statement,
   but the proposal switches to AAA. The refund button is present for admin
   and super admin. The operator sees the same mismatch without that button.
4. Repeat with an empty response for AAA. The correct proposal disappears.
   In both cases, only BBB's proposal should remain.

![Synthetic admin screen before and after the first proposal arrives late](2026-12-18-tg15-dispute-selection.png)

In `apps/admin/src/app/disputes/page.tsx`, `loadEscalation` publishes the
result of every read, even after a newer selection. The section is shown
whenever `escalation` exists. The handler uses the proposal ID and amount
without comparing its dispute to the selected ID. The service filters its
GET correctly by dispute and pending status. A late, valid response can
therefore be displayed under another case.

### Correction for review

- Bind proposal state to the current dispute ID and a separate request
  generation. Invalidate it on every selection change, role change,
  deselection and unmount. Ignore late rows, nulls and errors. Compare
  generations even when switching from A to B and back to A.
- Derive a single current proposal for both display and the refund handler.
  Require the returned `dispute_id` to match the current selection. Suppress
  any mismatched or pending result immediately, including before effects run.
  Keep existing capability checks and server-side amount checks.
- After review, add a mismatched-response fixture, a late error, an A–B–A
  switch and a deselection with a pending read. Verify that no stale
  proposal or control can appear. Keep marketing on its read-only view.

## TG-233

[Older status overwrites the dispute list](https://edua56621636.atlassian.net/browse/TG-233).
Medium priority, open. Hold the initial Open request, select Closed and
return the closed ride NEW. Then return the open ride OLD or HTTP 400
for the first request. Closed remains selected but displays OLD or a load
error. It should keep NEW in both cases.

![Synthetic operator screen with the Closed filter and a late open row](2026-12-18-tg15-dispute-tray.png)

In the same page, `fetchDisputes` updates the rows, error and loading
state on every completion. Give tray reads their own request identity,
independent of proposal reads. Apply it to success, failure and completion.
After asynchronous actions, refresh the current filter instead of an older
closure. Also test a stale response while the current read is still pending.

## Verification and regression cases

Linux, admin 0.0.1, Vitest and jsdom on `cc2c5d23`, 2026-12-18 16:10 UTC.
Chromium rendered the synthetic DOM snapshots offline. The role and HTTP
responses were simulated. Only GETs for the relevant dispute source and
staff proposal reads were allowed. Marketing did not read proposals.

| Reply received late | Affected simulated roles | Failures |
| --- | --- | --- |
| Pending proposal or no proposal | operator, admin, super_admin | 6 of 6 |
| Open rows or error | operator, admin, super_admin, marketing | 8 of 8 |

A separate observation checked the selected ride, statement, proposal and
button visibility for all six proposal cases. The route needs access and
money review before a fix. The cross-review runner was unavailable here.

Append the following to `apps/admin/src/screens/__tests__/disputeReads.screen.test.tsx`
in a disposable checkout. Run
`pnpm --filter @tricigo/admin exec vitest run --maxWorkers=2 disputeReads.screen`.
The ten sequential cases pass. The fourteen delayed cases fail. After
correction all 24 should pass.

```tsx
import { deferred } from './pagingFixture';
import { flush } from '@tricigo/screen-test/dom';

for (const role of roles) {
  it.each(['rows', 'error'])('ignores a late open tray response as ' + role + ' with %s', async kind => {
    panel.role = role;
    const late = deferred();
    const older = dispute('OLD', 'open');
    const current = dispute('NEW', 'closed');
    const api = serve(backend, source(), [older, current], req => {
      if (params(req).get('status') === 'eq.open') return late.promise;
    });
    await openTray();
    expect(api.lastPage().get('status')).toBe('eq.open');
    await switchTab('closed');
    expectTray('closed', [current]);
    late.release(kind === 'rows' ? json([older]) : unavailable());
    await flush();
    expect(screenText()).not.toContain(label('load_error_title'));
    expectTray('closed', [current]);
  });
}

for (const role of staff) {
  it.each(['pending', 'none'])('keeps the second proposal as ' + role + ' after the first returns %s', async kind => {
    panel.role = role;
    const late = deferred();
    serve(backend, source(), [first, second]);
    backend.onPath(proposals, req => params(req).get('dispute_id') === 'eq.AAA'
      ? late.promise : restRowsResponse(req, [proposal(second.id)]));
    await openTray();
    await switchTab('escalated');
    await select(first.id);
    await select(second.id);
    const reads = backend.requests.filter(req => req.path.startsWith(proposals));
    expect(reads.map(req => params(req).get('dispute_id'))).toEqual(['eq.AAA', 'eq.BBB']);
    expect(screenText()).toContain(second.description);
    expect(screenText()).toContain(proposal(second.id).reason);
    late.release(restRowsResponse(reads[0]!, kind === 'pending' ? [proposal(first.id)] : []));
    await flush();
    expect(screenText()).toContain(second.description);
    expect(screenText()).not.toContain(proposal(first.id).reason);
    expect(screenText()).toContain(proposal(second.id).reason);
  });
}
```

## Branch checks

In a temporary copy, the ten permanent cases failed after restricting the
All tab to closed rows, disabling retry and retaining the previous selection
on tab changes. All ten passed on the clean base with the new tests and
again on the branch. The full admin suite passed 906 tests in 62 files.
Admin types passed. Lint reported 16 warnings in unchanged files and no
errors. Translation parity passed for five namespaces and two locales.
The QA register merged to identical content in all 720 orders with #1567,
#1594, #1612, #1618 and #1620 against `4dafc144`.
