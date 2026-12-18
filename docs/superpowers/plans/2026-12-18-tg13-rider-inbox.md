# TG-13 item 12 — Reading the rider notification inbox

## Plan

Start at `f9456756`. The existing [screen tests](../../../apps/client/src/screens/__tests__/notificationsInbox.screen.test.tsx) cover row icons. This pass checks list reads through the [inbox screen](../../../apps/client/app/notifications/index.tsx), its store and the [notification service](../../../packages/api/src/services/notification.service.ts).

1. Verify fictional rows against the selected rider, unread predicate, order and first page. Exercise both filter directions and empty results.
2. Check focus refresh, including recovery after an unavailable list and a changed unread set. Hold an older response while switching filters to test ordering.
3. Use isolated regressions and verify the original with focused tests, the full rider suite, types, lint, translations and the PR gate. For any reproducible defect, provide a correction plan and separate retest before changing application behavior.

The screen, auth store and service classify as access. Only test and documentation changes are in scope. No mark-read actions, push delivery, preferences, badges, ride navigation, live accounts or external requests.

## What the seven controls verify

The [screen tests](../../../apps/client/src/screens/__tests__/riderInboxReads.screen.test.tsx) install a local HTTP handler for the fictional rider. The first page requests 20 rows ordered by descending creation time. Only “No leídas” adds `read=eq.false`. The tests switch in both directions, check the empty state after a successful empty read, and verify when the bulk read action is visible without tapping it.

On focus, both filters replace their previous rows. A first read that failed can recover on focus. A failed refresh leaves the last successful rows visible until the next successful refresh. The tests use no push service, device or real account.

In a disposable copy, setting `unreadOnly` to false failed the two filter cases. Restoring that argument and removing the focus subscription failed the four focus cases. The original screen passed all seven controls.

## Reproducing the three findings

The following probes are separate from the passing suite. In a disposable copy of this branch, append them to `apps/client/src/screens/__tests__/riderInboxReads.screen.test.tsx`. Run `pnpm --filter @tricigo/client exec vitest run --maxWorkers=1 riderInboxReads.screen`. Each case starts from a reset store and fictional local responses.

```tsx
it('does not mistake unavailable data for a confirmed empty inbox', async () => {
  unavailable = true;
  await openInbox();
  expectReads(0, 'all');
  expect(queryAllByText(label('empty'))).toHaveLength(0);
});

it('distinguishes no unread notices from an inbox that has never had any', async () => {
  items = [seen];
  await openInbox();
  expect(getButton(row(seen))).toBeTruthy();
  await select('unread');
  expect.soft(queryAllByText(label('empty'))).toHaveLength(0);
  expect.soft(queryAllByText(label('all_caught_up_title'))).toHaveLength(1);
  expect.soft(queryAllButtons(label('show_all'))).toHaveLength(1);
});

it('ignores an older unread result once the full inbox has returned', async () => {
  await openInbox();
  let release!: (result: Response) => void;
  const late = new Promise<Response>(resolve => { release = resolve; });
  backend.onPath(path, req => {
    const query = new URLSearchParams(req.path.split('?')[1]);
    return query.has('read') ? late : json([fresh, pending, seen]);
  });
  await select('unread');
  await select('all');
  expect(getButton(row(fresh))).toBeTruthy();
  expect(getButton(row(seen))).toBeTruthy();
  await act(async () => release(json([pending])));
  await flush();
  expect.soft(queryAllButtons(row(fresh))).toHaveLength(1);
  expect.soft(queryAllButtons(row(seen))).toHaveLength(1);
});
```

Two runs of the original screen on December 18, 2026 at 15:09 UTC produced the same result. Three probes failed and all seven controls passed in each run.

| Jira | Condition | Observed | Expected |
| --- | --- | --- | --- |
| [TG-219](https://edua56621636.atlassian.net/browse/TG-219) | First read returns HTTP 503 | One “Sin notificaciones” heading | No confirmed empty state on failure |
| [TG-220](https://edua56621636.atlassian.net/browse/TG-220) | “Todas” has one read notice and “No leídas” returns zero rows | “Sin notificaciones”, no “Ver todas” | “Todo al día” and one “Ver todas” action |
| [TG-221](https://edua56621636.atlassian.net/browse/TG-221) | The earlier unread result arrives after a newer all result | The new and read rows both disappear | Each remains visible once |

## Proposed correction pending access review

The proposed implementation is local to the [rider inbox](../../../apps/client/app/notifications/index.tsx). Its service call places the screen under access review. Review this plan before implementation. Keep the service contract, store API, user scoping, badge, write actions and permissions unchanged.

1. **Apply only the current read (TG-221).** The current `fetchNotifications` sets rows, pagination and loading state on every completion. Track a generation for the rider and filter. Start a new generation on each first-page request, including focus refresh. Capture it when requesting later pages. Ignore stale successes, errors and cleanup after a newer reset, filter or rider change, or unmount. Let only the owning request clear its loading flags. Keep the in-flight append guard. Verify the late unread response, a late failure and a delayed page after a filter switch.
2. **Distinguish a failed read (TG-219).** The current catch logs a failure and falls through to the empty branch. Track whether the selected list has loaded successfully. For a first-page failure without usable rows, show a localized error and retry the same filter from offset zero. On refresh failure retain same-filter rows and allow another attempt. Clear the error after success. Verify a first 503, failed retry, successful retry, focus recovery and a genuine empty response.
3. **Remember a confirmed nonempty inbox (TG-220).** The current empty-state branch checks the length of an array just replaced by the filtered result. Retain whether the last successful unfiltered read for this rider had any notices. Clear that fact on rider change and update it on the next successful unfiltered read, including a genuinely empty result. After a successful empty unread read with a previously nonempty inbox, reuse “Todo al día” and “Ver todas”. Verify the action restores the unfiltered list. Keep “Sin notificaciones” for a genuinely empty inbox.
4. **Retest and release.** Promote these probes into the regular suite with the reviewed correction, including the retry and pagination cases above. Require all ten cases here to pass. Run the full client suite, lint, type checks and translation parity. Recheck with slow connectivity on Android and iOS. A failed or stale read must never mark a notice as read. No correction, release or device validation is included in this test PR.

## Validation and handoff

The focused run passed all 22 tests across `riderInboxReads.screen`, `notificationsInbox.screen` and `notificationBadge.screen`. The complete rider suite (`pnpm --filter @tricigo/client exec vitest run --maxWorkers=2`) passed all 1,996 tests in 204 files. Types and translation parity passed. Client lint reported 63 warnings in other files and no errors.

The implementation of TG-219, TG-220 and TG-221 is reserved separately in Jira. This TG-13 handoff contains the controls, reproduction steps and verification plan only.
