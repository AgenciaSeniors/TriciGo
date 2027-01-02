# TG-13 item 12 · Reading the rider's blocked list

1. Use the existing rider screen and service with fake HTTP. Keep the native
   refresh callback and expose it as a test button. No account or block writes.
2. Distinguish a confirmed empty response from repeated read failures. Test
   retry, clearing a list on refresh and refreshing after a failed read.
3. Simulate focus and foreground. Hold the initial response while a manual
   refresh completes, then check what the rider sees when the old read finishes.
4. Record any failures as separate Jira issues. Keep the reproducible failing
   probes here and the green controls in the suite. Check that each control
   fails under a local mutation. Do not change the product in this QA branch.

## Findings on 373eda8d · 18 December 2026, 16:31 UTC

Rider 1.8.1, jsdom, synthetic responses to the real service. Two runs
produced the same four failures. The server's block list was never changed.

- **TG-243.** Return to the mounted screen or bring the app to the
  foreground. The initial row stays visible and only one request is made
  in total. A manual refresh does fetch the updated list.
- **TG-244.** Start a manual refresh before the initial request finishes.
  The second response confirms an empty list. An older success restores a
  row and an older 503 replaces the empty state with Retry. The latest
  response should remain visible in both cases.

![Selected output of the screen tests, including the failing probes](2026-12-18-tg13-blocked-reads.png)

## Fixed

The screen now reads on opening, on focus and on return to the app
(`useRefreshOnFocus`), only the newest read changes the screen, and a failed
read after a confirmed answer keeps the list or the empty state with an
inline Retry. The four probes below are now regular tests in
`blockedListRefresh.screen.test.tsx`, together with two for a failed refresh.

## Reproduce the four failures

In a disposable checkout containing this test, append the following block
to `apps/client/src/screens/__tests__/blockedListRefresh.screen.test.tsx`.
From the repository root run
`pnpm --filter @tricigo/client exec vitest run --project screens --maxWorkers=1 blockedListRefresh`.
Expected baseline result is four failing probes and four passing controls.

```tsx
import { AppState } from 'react-native';
import { refocusScreens } from '@tricigo/screen-test/expo-router';

it.each(['focus', 'foreground'])('reloads after returning via %s', async mode => {
  const events = vi.spyOn(AppState, 'addEventListener');
  await open(() => json([row]));
  expect(getByText(row.full_name)).toBeTruthy();
  backend.onPath(path, () => json([]));
  await act(async () => {
    if (mode === 'focus') refocusScreens();
    else for (const [event, fn] of events.mock.calls) if (event === 'change') fn('active');
  });
  await flush();
  expect(backend.requests).toHaveLength(2);
  expect(screenText()).toContain(tr('block.no_blocked'));
  expect(screenText()).not.toContain(row.full_name);
});

it.each(['row', '503'])('ignores a delayed initial %s after a newer pull', async result => {
  let resolve!: (response: Response) => void;
  const pending = new Promise<Response>(done => { resolve = done; });
  await open(() => pending);
  await pull(() => json([]));
  expect(screenText()).toContain(tr('block.no_blocked'));
  await act(async () => { resolve(result === 'row' ? json([row]) : failure()); });
  await flush();
  expect(screenText()).toContain(tr('block.no_blocked'));
  expect(screenText()).not.toContain(row.full_name);
  expect(queryAllButtons(tr('retry'))).toHaveLength(0);
});
```

## Control tests

Without the appended probes, run the same command adding `blockedUsers`.
All six controls passed. Four independent local mutations to disposable
copies of the screen made the new controls fail as expected.

| Mutation | Failure |
|---|---|
| Apply only nonempty lists | An earlier row survives refresh or recovery. |
| Suppress the optional reason | The new row has no explanation. |
| Disable the retry callback | The third request never starts. |
| Ignore loading in the empty-state condition | An empty state appears before the service replies. |

The test button invokes the existing refresh callback. On a QA phone check
that a pull is possible during the initial load. With a synthetic account,
return after changing the test fixture and verify refresh on focus and
foreground. Also check a slow first read followed by a faster refresh.
No native gesture, account state change or device result is asserted here.
