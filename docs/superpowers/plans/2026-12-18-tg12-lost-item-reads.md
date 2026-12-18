# TG-12 · Driver lost-item detail reads

## Scope

Section 9, driver app only. Open the trip's lost-item detail using the same ride
ID supplied by trip history. The real screen calls lostItemService. Its file
maps to access and dispatch. Review those checklists along with the general
one before exercising a simulated GET. No product change or approval is
implied. Exclude admin photo handling (TG-201), customer reports and the
implementation of response, return or payment operations.

## Plan

1. Exercise the real screen and service against synthetic HTTP. Check the
   ride filter, newest-first ordering and one-row limit. Check a successful
   empty response, pending response and report, found, not found, arranged
   and terminal states. Assert which actions are present without pressing
   any of them. Check the amount and location only as displayed values.
2. In a disposable copy, break the read contract and state rendering and
   demonstrate that each new assertion catches the regression. Restore the
   baseline in a separate run. Probe a failed read separately so a false
   empty state is never codified as expected behavior.
3. Run the driver suite, type checks, lint, translation checks and PR gate.
   Document failures and hand off sensitive fixes for separate plan review.
   Verify network loss and recovery on Android and iOS in an authorized
   test environment later. A simulated screen is not a device round.

## Results on 90262412

Driver 1.8.1, 2026-12-18, Vitest and jsdom on Linux. The eight new tests
failed in an isolated copy with the limit changed to two, the response
predicate inverted and the location replaced. All eight passed on unchanged
application code. The full driver suite passed 1,480 tests across 164 files.
TypeScript and translation checks passed. ESLint reported 31 warnings and
zero errors. Each synthetic case observed one GET. No button was pressed.

## Reproduce the two failures

[Captured test output](2026-12-18-tg12-lost-item-reads.png) shows raw text
and matched action labels from the second run. The helper concatenates text
nodes. It does not capture layout or verify connectivity on a real device.

In a disposable checkout with the new tests, append the following to
`apps/driver/src/screens/__tests__/lostItemRead.screen.test.tsx`. Run
`pnpm --filter @tricigo/driver exec vitest run lostItemRead.screen`.
The two independent runs used a separate file with these five scenarios
and the same fixtures. Both had 11 passes and two failures.

```tsx
import { json } from '@tricigo/screen-test/fakeSupabase';
import { flush } from '@tricigo/screen-test/dom';

it.each(['empty', 'failure', 'reported', 'closed-unanswered', 'closed-answered'])(
  'investigate %s', async state => {
    const closed = state.startsWith('closed');
    const row = {
      ...report, status: closed ? 'closed' : 'reported',
      driver_found: state === 'closed-answered' ? false : null,
    };
    backend.onPath(path, req => state === 'failure'
      ? json({ message: 'Test connection unavailable' }, { status: 503 })
      : restRowsResponse(req, state === 'empty' ? [] : [row]));
    await renderScreen(DriverLostItemScreen);
    await waitFor(() => expect(screenText().length).toBeGreaterThan(0));
    await flush();
    expect(backend.requests.map(req => req.method)).toEqual(['GET']);
    if (state === 'failure') expect(screenText()).not.toContain(label('no_items'));
    else if (state === 'empty') expect(screenText()).toContain(label('no_items'));
    else {
      expect(screenText()).toContain(label('status_' + row.status));
      expectActions(closed ? [] : ['found_item', 'not_found_item']);
    }
  },
);
```

- [TG-202](https://edua56621636.atlassian.net/browse/TG-202). A 503 and a
  successful empty list both display “No hay objetos reportados”. Reserve the
  empty state for a successful read. Retest with a failed read followed by
  recovery on the same trip and confirm that retrying only reads.
- [TG-203](https://edua56621636.atlassian.net/browse/TG-203). A closed
  report with `driver_found: null` still offers both responses. The same
  status with `false` offers neither. Migration 00653 initially leaves the
  field null and 00673 allows support to close a report without changing
  that field. Only a pending report should offer these actions. This
  observation says nothing about whether a write would be accepted.

Changes to the screen and imported service need separate access and dispatch
review. Repeat both cases with approved fixtures on Android and iOS. Record
the transition from trip history and the response to network recovery.
