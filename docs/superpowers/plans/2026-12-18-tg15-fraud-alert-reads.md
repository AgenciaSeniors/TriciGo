# TG-15 item 8 · Reading fraud alerts

1. Render the actual /fraud page and its data table as operator, admin
   and super_admin. Use synthetic rows and intercept HTTP. No resolutions.
2. Check the selected tab, query, visible rows, pending count and empty
   messages. Force a 503 on All and retry. Verify that no write occurred.
3. Delay the All response until a newer unresolved read finishes. Return
   a resolved alert or a 503. Check that only the latest tab supplies rows
   or errors. Check the heading while a failed read is waiting for retry.
4. Prove the passing checks detect mutations in a disposable copy. Document
   any failures separately, without editing the live page or other PRs.

## Results from the initial QA pass

TG-15 item 8, 2026-12-18 at 20:23 UTC. Linux, Vitest and jsdom on
`fa0d993e`. The three simulated roles were operator, admin and super_admin.
The HTTP backend contained only synthetic alerts. No real accounts,
moderation actions or writes. The captures replay the operator DOM in
offline Chromium with the local panel CSS. Authenticated browser and
phone checks remain pending.

Run the checks from the repository root.

```sh
pnpm --filter @tricigo/admin exec vitest run --maxWorkers=1 fraudAlertReads moderationRoles panelRecordDetails riskyActions
```

All 44 checks passed, including the nine new controls. Each mutation
below ran against a disposable page copy and failed for all three roles.

| Change in the copy | Control that failed |
| --- | --- |
| Remove the unresolved predicate | The unresolved tab includes a resolved alert |
| Switch back to unresolved on retry | The resolved row never returns on All |
| Reuse the unresolved empty title on All | The selected tab has the wrong empty message |

## TG-262

On `/fraud`, select All, delay that response, return to Unresolved and
wait for the correct list. Finish the All response with a resolved row,
then repeat with a 503. The selected tab still reads Unresolved, but the
older data adds a resolved row or replaces the current list with an error.
Only the latest request should change rows, loading or error state.

![Resolved alert under the unresolved tab](2026-12-18-tg-262-fraud.png)

## TG-263

Return a 503 on initial load. The retry message is correct but the header
still reports zero pending alerts. Reserve the zero message for a successful
read that confirms no pending alerts. The last committed control covers
the successful empty case.

![A failed read and an unsupported zero in the heading](2026-12-18-tg-263-fraud.png)

## Implementation plan for TG-262 and TG-263

**Goal.** On `/fraud`, show rows, errors and a pending summary only for
the most recent read of the selected tab. An unknown result must never
look like a confirmed empty response. The list is capped at 100 rows. If All
returns a full page of resolved rows, omit the zero message because
additional pending rows could be outside the result. Preserve the existing
page-local count for visible pending rows. An exact global count would
require a separate decision and a different query.

**Current cause.** In `FraudAlertsPage`, every completion of `fetchAlerts`
can update the same three state variables. Its error path clears the rows.
The heading derives zero from that empty array even when the table renders
an error. A late `handleResolve` can also call the read function captured
before a tab change.

### Proposed changes after plan review

1. In `apps/admin/src/screens/__tests__/fraudAlertReads.screen.test.tsx`,
   first promote the probes below to permanent tests. Confirm all nine fail
   on the current implementation. Add the boundary cases in the table below.
2. In `apps/admin/src/app/fraud/page.tsx`, give each read a monotonically
   increasing ID held in a component ref. Invalidate the previous ID on a
   real tab change and unmount. Keep the active filter in a ref updated by
   the tab handler before starting the new read. A stable `fetchAlerts`
   should read that filter at call time, including after a delayed resolution.
   Use a single trigger per tab change, with the existing effect responsible
   for initial load and filter changes. Selecting the same tab is a no-op.
3. Store the filter and read state together. Render loading immediately when
   the result belongs to another filter. Apply success or failure only if
   the ID is still current and the component remains mounted. End loading
   only through the matching completion. Cleanup invalidates the ID and
   suppresses new reads from late actions after unmount. Exercise a second
   mount so cleanup cannot permanently suppress future reads.
4. Derive `unresolvedCount` from a successful current response. Omit the
   summary during loading and on failure, preserving the existing table
   message and Retry. Reuse the current translated singular, plural and
   zero labels on success. Preserve the existing filter predicate, ordering,
   limit and empty-state variants. Do not infer a global total from All.
5. Keep the existing `handleResolve` RPC, modal, captured alert ID, note,
   permission checks and toasts. Route its success and stale-action refresh
   through the same current-filter reader as Retry. Add the delayed refresh
   check to `apps/admin/src/screens/__tests__/moderationRoles.screen.test.tsx`
   using its existing synthetic RPC interception. No change to
   `packages/api/src/services/fraud.service.ts` or shared UI is planned.

### Acceptance and boundaries

Repeat the screen cases as operator, admin and super_admin. Use fake HTTP
and the real route component, service and data table.

| Case | Required observation |
| --- | --- |
| Old All succeeds or fails after Unresolved | Only the pending row remains. No stale error. |
| Old request finishes while the new one is pending | Keep loading. Show neither stale rows nor a pending summary until the new request finishes. |
| Unresolved → All → Unresolved | An older response from the same tab cannot replace the newest result. |
| Newest read fails, older read succeeds | Keep the current error and Retry. Never display the zero message. |
| Initial load, 503, retry, empty success | No count during either wait or the error. Show zero only on success. Retry retains the selected predicate. |
| All returns exactly 100 resolved rows | The summary does not imply there are zero pending alerts outside the page. |
| Successful responses with one and two pending rows | Preserve singular and plural text and exclude resolved rows. |
| A delayed resolution finishes after the tab changes | One simulated resolution for the original alert. Refresh the active tab on success or stale action. Do not repeat the mutation. |
| Unmount while waiting | Ignore old responses and do not start a follow-up read after unmount. |

After implementation, repeat in a QA browser at desktop and mobile widths
with test accounts and controlled fixture delays. Verify marketing stays
outside this route through the existing navigation and role tests. No
marketing session or live authorization was tested here.

**Alternatives and risks.** Checking the filter alone fails on rapid return
to the same tab. A request counter alone cannot correct an obsolete filter
captured by an action. Disabling the tabs would block navigation on slow
connections. Cancellation would require service plumbing and would still
need to handle a response that has already completed. If reviewing the
reader reveals a need for a wider API or authorization change, stop and
review that separately. Revert the isolated page change if retry or
resolution refresh regresses. No migration or data repair is involved.

### Access and money review checklist

The page itself is classified as both access and money. The current PR
only adds tests and documentation. The following checks are for the
future implementation.

- [ ] [Access](../../review/access.md). Compare the changed paths with the
  three files above. Preserve the existing route lists, `moderation.act`,
  the row restriction to unresolved alerts and server ownership checks.
  Keep the selected columns, user fields and rendering unchanged. Verify
  all list scenarios issue only GETs. No extra logs or personal data.
- [ ] No new endpoints, grants, RLS, role changes, auth flows, secrets or
  workflows. The fake roles do not establish backend permissions. Confirm
  the existing role matrix still excludes marketing in an authorized QA
  environment before accepting any access-related change.
- [ ] [Money](../../review/money.md). No change to amounts, balances,
  ledger entries, payment intents, commissions, fares, promotions, bonus
  logic or financial RPCs. A repeated tab change or retry must only read
  alerts. Confirm the delayed resolution control intercepts one existing
  moderation RPC and no wallet operation. This prevents retrying an action
  just because the post-action read failed.
- [ ] Review against [general checks](../../review/general.md), inspect
  the final patch and re-run area detection. Obtain the access and money
  reviews and independent code review on the eventual implementation.

## Verification commands for the reviewer

Run from the root of this PR with its locked dependencies installed.
These checks use the existing code. In the first two lines the branch
reports no sensitive area and the prospective page reports access and money.

```sh
corepack pnpm review:areas
printf '%s\0' apps/admin/src/app/fraud/page.tsx | node scripts/review-areas.mjs --stdin
sed -n '30,90p;162,202p' apps/admin/src/app/fraud/page.tsx
sed -n '13,30p' packages/api/src/services/fraud.service.ts
git grep -nE 'fraud|moderation\.act' -- packages/utils/src/adminPanelAccess.ts
corepack pnpm --filter @tricigo/admin exec vitest run --maxWorkers=1 fraudAlertReads moderationRoles panelRecordDetails riskyActions
corepack pnpm --filter @tricigo/utils exec vitest run --maxWorkers=1 adminPanelAccess
corepack pnpm --filter @tricigo/admin check-types
corepack pnpm --filter @tricigo/admin lint
```

On the review branch, these checks passed on 2026-12-18. The admin
command ran 44 tests and the route and capability suite ran 38. Type
checking passed. Lint reported 15 warnings in untouched files and zero
errors. These are author checks, separate from the required plan review.

## Plan review

Proposed work ID `tg-262-263-fraud-reads-plan`, areas `access,money`.
Pending. The personal runner was unavailable in this workspace.
No review round or verdict has been recorded. Run `cross-plan-tricigo`
before editing the page. Record each verdict, finding and response here.
An independent reviewer must run at least one passing check and inspect
a case outside this list.

## Repeat the open cases

The following command runs the probes against the exact controls on
this branch. Use a disposable checkout with the admin dependencies
installed. It creates a uniquely named temporary test beside the controls
and cleans it up after Vitest exits. The existing test and page stay
untouched. Run it from the repository root before promoting the probes.

```sh
node <<'NODE'
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const dir = 'apps/admin/src/screens/__tests__';
const plan = fs.readFileSync('docs/superpowers/plans/2026-12-18-tg15-fraud-alert-reads.md', 'utf8');
const tests = fs.readFileSync(dir + '/fraudAlertReads.screen.test.tsx', 'utf8');
const probes = plan.match(/^`{3}tsx\n([\s\S]+?)^`{3}$/m)?.[1];
if (!probes || !tests.trimEnd().endsWith('});')) throw Error('Check the test layout');
const file = 'fraudProbe-' + randomUUID() + '.screen.test.tsx';
const copy = tests.trimEnd().slice(0, -3)
  .replace('import { getButton,', 'import { flush, getButton,')
  .replace('import { at, params,', 'import { deferred, at, params,');
fs.writeFileSync(dir + '/' + file, copy + probes + '});\n', { flag: 'wx' });
try {
  const run = spawnSync('corepack', ['pnpm', '--filter', '@tricigo/admin', 'exec',
    'vitest', 'run', '--maxWorkers=1', file], { stdio: 'inherit' });
  if (run.error) throw run.error;
  process.exitCode = run.status ?? 1;
} finally {
  fs.unlinkSync(dir + '/' + file);
}
NODE
```

Expect a nonzero exit **only with nine failed assertions and nine passing
controls** on the unchanged page. Six delayed responses exercise TG-262.
The three failed initial loads exercise TG-263. A setup error does not
reproduce the bugs. After the fix, all 18 should pass.

```tsx
  it.each(['rows', 'error'])('ignores a delayed All response with %s', async kind => {
    const late = deferred();
    const reads = serve(backend, 'fraud_alerts', [pending, closed], req => {
      if (!params(req).has('resolved')) return late.promise;
    });
    await open();
    await waitFor(() => expect(screenText()).toContain(pending.user.full_name));
    await press(tab('all'));
    await press(tab('unresolved'));
    await waitFor(() => expect(screenText()).toContain(pending.user.full_name));
    expect(reads.calls.map(req => params(req).get('resolved'))).toEqual(['eq.false', null, 'eq.false']);
    late.release(kind === 'rows' ? json([pending, closed]) : unavailable());
    await flush();
    expect(tab('unresolved').getAttribute('aria-pressed')).toBe('true');
    expect(screenText()).not.toContain(tr('admin:common.load_error'));
    expect(screenText()).not.toContain(closed.user.full_name);
    expect(screenText()).toContain(pending.user.full_name);
  });

  it('does not report zero pending alerts on a failed initial read', async () => {
    serve(backend, 'fraud_alerts', [], unavailable);
    await open();
    await waitFor(() => getButton(tr('admin:common.retry')));
    expect(screenText()).not.toContain(label('zero_pending'));
  });
```
