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

## Reproduce locally

In a disposable copy of this branch append the following block to
`apps/driver/src/screens/__tests__/driverPenaltyReads.screen.test.tsx`.
Run `pnpm --filter @tricigo/driver exec vitest run --project screens driverPenaltyReads --maxWorkers=1`.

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
