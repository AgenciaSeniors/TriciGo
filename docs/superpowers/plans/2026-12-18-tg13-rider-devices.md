# TG-13 item 12 — Rider device list reads

## Scope and plan

Exercise only the read side of `apps/client/app/profile/devices.tsx` at `f4b976e7` on the QA branch, based on master `97b084b7`. Leave the existing TG-103 action tests and all runtime files unchanged.

1. Render Devices with a synthetic identity returned by the fake client's user lookup. The real device list service should issue only GET requests against the simulated `user_known_devices` endpoint. Check rider filtering, newest-first ordering, device titles, missing metadata and empty state.
2. Deliver updated lists on focus and foreground. Simulate failed list reads and recovery through retry or focus. The only button the new tests may press is Retry.
3. Hold an older request while completing a newer one. Check the impact of late successes and errors in a disposable copy. Record any reproducible defect outside the passing suite.
4. Run deliberate regressions only in a disposable client copy. Verify the original with focused tests, the full client suite, type checks, lint, translation parity and review classification.

The route and device service classify as access. Notification imports lead to dispatch and money dependencies through the ride service. The new plan and screen test classify outside sensitive areas. The probes use the existing in-memory native stubs and fictional rows. No login, credential, live account, device registration, revocation or sign-out is needed. The tests do not establish native behavior, server permissions or session state.

## TG-198 — Overlapping device reads can hide a newer list

The screen starts a list read on mount, focus and foreground. `loadDevices` in `apps/client/app/profile/devices.tsx` lines 61–69 clears the error at request start. Every completion can then replace the list, show an error or finish loading, even after another read has started. A later successful completion cannot clear an error raised after it started.

In a disposable checkout, append the probe below to `apps/client/src/screens/__tests__/devicesListRead.screen.test.tsx` and run `pnpm --filter @tricigo/client exec vitest run --maxWorkers=2 devicesListRead.screen`. It uses the companion file's in-memory identity, fictional devices and simulated HTTP. Each case begins with an empty list and starts two focus reads, A then B. A returns the phone or a 503 response. B represents the latest refresh.

| Response order | Expected display | Observed display |
| --- | --- | --- |
| B tablet, A phone | Tablet | Phone |
| B tablet, A error | Tablet | Error and Retry |
| A error, B tablet | Tablet | Error and Retry |
| B error, A phone | Error and Retry | Error and Retry |

```tsx
it.each(['late list', 'late error', 'early error', 'current error'])('preserves the latest refresh (%s)', async outcome => {
  backend.onPath(path, () => json([]));
  await renderScreen(DevicesScreen);
  await waitFor(() => getByText(tr('devices.empty')));
  await flush();

  const pending: Array<(response: Response) => void> = [];
  backend.onPath(path, () => new Promise<Response>(resolve => { pending.push(resolve); }));
  await focus();
  await focus();
  expect(pending).toHaveLength(2);
  async function complete(index: number, response: Response) {
    await act(async () => { pending[index]!(response); });
    await flush();
  }

  if (outcome === 'current error') {
    await complete(1, failed());
    await complete(0, json([phone]));
    expect(queryAllButtons(tr('retry'))).toHaveLength(1);
    expect(screenText()).not.toContain(phoneTitle);
    return;
  }
  if (outcome === 'early error') {
    await complete(0, failed());
    await complete(1, json([tablet]));
  } else {
    await complete(1, json([tablet]));
    expect(screenText()).toContain(tabletTitle);
    await complete(0, outcome === 'late list' ? json([phone]) : failed());
  }
  expect(screenText()).toContain(tabletTitle);
  expect(screenText()).not.toContain(phoneTitle);
  expect(queryAllButtons(tr('retry'))).toHaveLength(0);
});
```

Two separate runs each produced three failing cases, one passing control and five passing baseline tests. The control checks that an older successful response cannot hide the latest failure. All requests recorded by the new tests and probe were simulated GETs for the same fictional rider. The results describe list rendering only.

### Follow-up for review

Consider tracking the latest read and applying only its list, error and loading updates. Retest both response orders with a newer success and a newer failure before verification on Android and iOS.

## Validation

- In a disposable copy, disabling automatic and manual refresh and replacing the unknown-device fallback made all five new tests fail.
- With the original runtime, `pnpm --filter @tricigo/client exec vitest run --maxWorkers=2 devicesListRead.screen` passed all five tests. The checks include the user filter and descending last-seen order on every recorded GET.
- The full client suite, `pnpm --filter @tricigo/client exec vitest run --maxWorkers=2`, passed 1,929 tests across 195 files. Client type checks and repository translation parity passed. Client lint reported zero errors and 63 warnings outside the new file.
- The automated finding was added to `docs/qa/bugs-rondas.md`. The classifier reported no sensitive changes for the test, plan or QA log.
