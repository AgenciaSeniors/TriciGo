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

## Results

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

## Repeat the open cases

In a disposable copy of
`apps/admin/src/screens/__tests__/fraudAlertReads.screen.test.tsx`,
add `flush` to the import from `@tricigo/screen-test/dom` and `deferred` to
the import from `./pagingFixture`. Paste the following inside the existing
`describe.each`, just before its final closing line. Run the command above
with only the `fraudAlertReads` filter. Both runs on the baseline produced
nine failures and nine passing controls. The six delayed responses exercise
TG-262 and the three failed initial loads exercise TG-263.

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
