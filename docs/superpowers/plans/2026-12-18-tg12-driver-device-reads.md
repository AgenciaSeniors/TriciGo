# TG-12 item 13 · Driver devices, list reads

1. Exercise the driver screen and real list service with synthetic HTTP.
   Supply an in-memory user lookup and local install ID. Adapt the rider
   list fixtures from #1562. Only GET requests are expected.
2. Check successful, empty and failed responses, then remount after an
   error. Check whether returning to the mounted screen or foreground
   refreshes the rows. Test response ordering only if a new request starts.
3. Verify the passing tests against deliberate regressions in disposable
   files. Keep reproducible failures as separate probes for the issue owner.
4. Run focused driver tests, lint and type checks. Do not touch runtime code,
   credentials, real devices, registration, revocation or sign-out.

## TG-241 · Returning to a mounted screen keeps the old rows

Driver 1.8.1, baseline `373eda8d`, 2026-12-18 16:30 UTC.
The screen calls `load()` on mount, with no focus or foreground listener.
In each case the first GET returns one phone. The next GET would return
an empty list. Neither event triggered that second read. The previous
phone remained visible. Unlike the rider case in TG-198, there are no
overlapping focus reads to compare on this version.

![Selected Vitest output for the probes and the separate focused run](2026-12-18-tg12-driver-device-reads.png)

### Reproduce locally

In a disposable checkout with the new test, append the block below to
`apps/driver/src/screens/__tests__/driverDeviceReads.screen.test.tsx`.
Run `pnpm --filter @tricigo/driver exec vitest run --project screens driverDeviceReads --maxWorkers=1`.
Both appended cases fail on the baseline, with one read and a stale row.
The other three pass. The probes stay here until the screen is fixed.

```tsx
import { act } from 'react';
import { AppState } from 'react-native';
import { flush } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';

it.each(['focus', 'foreground'])('refreshes the mounted device list on %s', async event => {
  const events = vi.spyOn(AppState, 'addEventListener');
  backend.onPath(path, () => json([phone]));
  await renderScreen(DevicesScreen);
  await waitFor(() => getByText(phoneTitle));
  backend.onPath(path, () => json([]));
  await act(async () => {
    if (event === 'focus') refocusScreens();
    else for (const [name, listener] of events.mock.calls) {
      if (name === 'change') listener('active');
    }
  });
  await flush();
  expect({ reads: backend.requests.length, stale: screenText().includes(phoneTitle) })
    .toEqual({ reads: 2, stale: false });
  expect(getByText(tr('devices.empty_title'))).toBeTruthy();
});
```

### Checked separately

The three committed cases verify the visible device order, missing
metadata, empty state and recovery after a failed read followed by
unmounting and reopening the screen. They check the outgoing query on
every request. In a disposable screen copy, suppressing the missing
title, disabling the empty state and swallowing the error caused all
three to fail. The unchanged screen passed all three.

The driver route calls the auth service. Changes there require access
review. Only tests and documentation change here. Check response ordering
once the screen refreshes on return. Before closing TG-241, repeat on
a QA phone with an updated test list while the screen is mounted.
The synthetic checks do not establish session state or native behavior.

### Fix (2026-12-18)

The screen now uses `useRefreshOnFocus(load)` in place of the mount-only
effect. Each read takes a number and only the newest one changes the
screen. A failed refresh keeps the rows already shown and shows
`devices.error_title` above them; with no rows it keeps the error state.
The two probes above, plus a failed-refresh case and a late-answer case,
are now regular tests in `driverDeviceReads.screen.test.tsx`. Ships with
driver 2.0.0 (no OTA).
