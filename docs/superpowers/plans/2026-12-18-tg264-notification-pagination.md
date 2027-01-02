# TG-264 · Keep an inbox reload ahead of end-of-list signals

## Goal and scope

When a rider refreshes Notifications or returns to it, a trailing list
callback from the previous render must not supersede the first page.
Keep the current ability to start a new reload while an old request is
pending. Keep existing behaviour for pagination errors, first-page errors,
unread counts, filters, transfers between tabs and item actions.

1. Exercise both callback orders on the actual screen with synthetic
   responses. Hold the new page, then return two notices with distinct
   labels. Check both the HTTP offsets and the final list.
2. Add controls for pagination before reload and for a focus recovery
   after an error. Verify them against the parent of #1614 and master.
3. For the failing order, record the exact probe and a diagnostic capture.
   Do not merge a failing test into the regular suite. The screen calls
   notificationService and requires access review before implementation.

## Proposed change for separate review

In `apps/client/app/notifications/index.tsx`, synchronously mark a reset
as the owner of the current list read before any await. Make the end
handler check that ownership as well as the existing pagination lock.
Allow a newer reset to supersede the old one. A stale completion must
never release a newer lock. Clear the current lock on success and on
error, so the next scroll can retry after a failed refresh. Avoid changing
the notification endpoint, session, user filter or store API.

Risks include starving the next scroll after an error and accepting old
rows when the active filter changes. Keep the existing R1 and R2 checks,
test both response orders and confirm that an actual short last page
ends pagination. Run on both mobile platforms with a QA profile before
closing the issue. The screen test substitutes callbacks for gestures.

## Verification commands for the reviewer

```sh
pnpm --filter @tricigo/client exec vitest run --project screens --maxWorkers=1 notificationsInbox
pnpm --filter @tricigo/client check-types
printf '%s\\0' apps/client/app/notifications/index.tsx | node scripts/review-areas.mjs --stdin
```

## Reproduce the open issue

In a disposable checkout with this PR, append the following block to
`apps/client/src/screens/__tests__/notificationsInboxPaging.screen.test.tsx`
and run the first verification command. This uses the existing
`refocusScreens` helper imported by the controls.

```tsx
it.each(['pull', 'focus'])('X219 a %s reload wins over rapid end events within the same turn', async mode => {
  await openWithFirstPage();
  const slow = deferred();
  const start = inboxReads().length;
  answer = req => offsetOf(req) ? restRowsResponse(req, page(20)) : slow.promise;
  await act(async () => {
    if (mode === 'pull') list.onRefresh?.();
    else refocusScreens();
    list.onEndReached?.();
    list.onEndReached?.();
  });
  await flush();
  const offsets = inboxReads().slice(start).map(offsetOf);
  await act(async () => { slow.release(json(page(100, 2))); });
  await flush();
  expect({offsets, rows: rowCount()}).toEqual({offsets:[0], rows:2});
  expect(getButton('Aviso 100: Detalle')).toBeTruthy();
});

```

In two runs on `fa0d993e`, both pull and focus lost the refresh. The
handler for the previous render still sees loading as false. The page
read therefore acquires a newer request number, and the reload result
is dropped. The backend sees offsets 0 and 20. The row count rises
from 20 to 40 instead of replacing the list with notices 100 and 101.
This reproduces without switching filters.

![Vitest output from the two probes and the control suite](2026-12-18-tg264-notification-pagination.png)

## Controls and limits

Two of the three added controls failed with the screen from `b9d49b04`
before #1614. A late page increased two rows to 22, and a failed pull
left no warning before focus recovery. The old screen never reported
pagination errors. The third control failed separately when the stale
error guard was removed in a disposable copy of `fa0d993e`. A late 503
then produced a toast after the list had recovered.

All 19 inbox controls passed with the unchanged master screen. The two
failing probes above are separate. The test backend and FlatList callbacks
are simulated. Whether a real device coalesces the events this way is
still unknown. No push notification was sent.
