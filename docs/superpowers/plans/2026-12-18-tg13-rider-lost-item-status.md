# TG-13 item 7 — Lost item status in the rider's ride detail

## Plan

Start at `f2cdfe01` with a completed passenger ride. The existing [form tests](../../../apps/client/src/screens/__tests__/riderReportForms.screen.test.tsx) cover reporting a loss. This pass checks the rider's view of an existing report in history, separate from shipment proof, the driver inbox and panel handling.

1. Drive the [detail screen](../../../apps/client/app/ride/[id].tsx) through the real [read service](../../../packages/api/src/services/lost-item.service.ts) with fictional HTTP responses. Verify the selected ride, newest report, category, status and visibility of the report action.
2. Check disclosure of the return location when confirmed, unfinished or closed reports, a missing record and recovery after reopening. Separately probe a failed read and focus refresh.
3. Run temporary regressions in an isolated copy, then focused tests, the client suite, types, lint, i18n and the PR gate. Document any distinct failures in Jira and the automated findings log.

The route imports access, money and dispatch services. Only tests and documentation are planned. No report submission, driver action, dispute handling, real location, fee, account operation, live service or runtime change is in scope.

## Coverage and controls

The [nine screen tests](../../../apps/client/src/screens/__tests__/riderLostItemStatus.screen.test.tsx) use an in-memory router, a stubbed map and local HTTP responses. Each detail read checks the request method, ride ID, descending creation order and one-row limit. The status names come from the [lost item contract](../../../packages/types/src/lost-item.ts).

| Response | Screen check |
| --- | --- |
| Reported, driver notified, not found or closed | Show the category and status. Hide the report action and any leftover return location without a positive finding. |
| Found without a location | Show the status and omit the return location label. |
| Return arranged or returned with a location | Show the corresponding status and confirmed location. |
| Successful empty read | Show “Objeto perdido” and omit the report card. |
| Simulated 503 followed by a successful reopen | Show the route first. After reopening, display the recovered report and return location. |

In a disposable copy, hiding the report card failed eight tests. The empty lookup still passed. Restoring the card and removing only the `driver_found` condition failed the four unconfirmed location cases. The original screen passed all nine tests.

## Reproducing TG-214 and TG-215

[**TG-214**](https://edua56621636.atlassian.net/browse/TG-214) starts with an HTTP 503 for `lost_items`. The [detail loader](../../../apps/client/app/ride/[id].tsx) catches the failure and leaves the initial null. The report action then appears exactly as it does after a successful empty lookup. A read failure does not establish that there is no report. The probe only counts buttons. It never submits anything.

[**TG-215**](https://edua56621636.atlassian.net/browse/TG-215) starts with a successful read. The next simulated response contains a confirmed return point. When the screen regains focus, its refresh callback checks other details and never reloads the report. The previous status stays visible. This is a separate failure because neither read availability nor an error state is involved.

Use a disposable checkout of this branch. Append this snippet to `apps/client/src/screens/__tests__/riderLostItemStatus.screen.test.tsx` and run `pnpm --filter @tricigo/client exec vitest run --maxWorkers=1 riderLostItemStatus.screen`.

```tsx
import { act } from 'react';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { flush } from '@tricigo/screen-test/dom';

it('does not offer to report after an unreadable response', async () => {
  backend.onPath(reports, () => json({ message: 'Sin conexión' }, { status: 503 }));
  await openDetail();
  expect(queryAllButtons(action)).toHaveLength(0);
});

it('shows a newly arranged return after the detail regains focus', async () => {
  answer('driver_notified', null, null);
  await openDetail();
  expectReport('driver_notified');
  answer('return_arranged', true, location);
  await act(async () => { refocusScreens(); });
  await flush();
  expect.soft(reads()).toHaveLength(2);
  expect.soft(queryAllByText(label('status_driver_notified'))).toHaveLength(0);
  expect.soft(queryAllByText(location)).toHaveLength(1);
});
```

Both isolated runs on December 18 at 13:42 UTC produced these results on the original screen.

```text
TG-214   report buttons after 503          expected 0, received 1
TG-215   reads after refocus               expected 2, received 1
         old status still visible          expected 0, received 1
         confirmed return location         expected 1, received 0
2 failed, 9 passed
```

For a retest, distinguish error, empty and populated results. Verify that returning to the same detail picks up a newly arranged return without requiring a full reopen. Check Android and iOS separately. Real driver responses, permissions and device navigation remain unverified.

## Validation

The focused run (`riderLostItemStatus.screen lostItemReport.screen riderReportForms.screen`) passed 17 tests across three files. The full client run (`pnpm --filter @tricigo/client exec vitest run --maxWorkers=2`) passed 1,998 tests across 204 files. Type checks and i18n passed. Client lint reported 63 warnings in other files and no errors.

## Plan review

Reviewed by Claude Code against `f2cdfe01` while fixing TG-214 and TG-215. The premises hold:

- `lostItemService.getLostItemByRide` throws on any PostgREST error and returns `null` only for a successful empty read. The screen swallowed the error and kept its initial `null`, so a 503 and "no report" rendered the same action. Confirmed.
- `readAgain` (run by `useRefreshOnFocus` and on reconnect) only rechecked the rating and the driver. It never read `lost_items`. Confirmed.
- The card already showed `return_location` when `driver_found` is true, and the status names match `LostItemStatus` in `packages/types/src/lost-item.ts`. TG-215's "location never shown" is a consequence of the missing re-read, not a rendering bug, so the rendering rule was kept as is.

Adapted:

- The screen now keeps one read state: idle, loading, failed, retrying, or loaded (with a report or empty). The report action needs a loaded empty read. A failed read shows `lost_found.read_failed` and the common `retry` button, like the existing rating check. The retry only issues the GET for this ride.
- The focus routine re-reads the report of the same ride once a first read has finished. Every read takes a sequence number and only the newest may change the screen, so a late answer of an older read is dropped. A focus read that fails keeps the report already shown instead of replacing it with an error. Changing ride or leaving the screen invalidates reads in flight.
- The reproduction snippet above became seven tests in the same file. The nine original tests are unchanged.

Not covered: Android and iOS device runs, and real driver responses. No service, RLS, status transition, payment or form change.
