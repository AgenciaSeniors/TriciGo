# TG-15, item 9 — Saving a panel announcement over a slow connection

## Scope

Exercise the admin announcement editor after the city-preservation change in #1648.
Hold the response to the first Save, click again and count POSTs and PATCHes
through the real service with a synthetic backend. Use an inactive announcement.
Check that a failed request can be retried without losing the draft, overwriting
a city on edit or notifying anyone. Do not change the editor, targeting, roles or
the notification service. The production route imports a protected service.
No authenticated sessions or live writes.

## Verification commands for the reviewer

```sh
cd apps/admin
pnpm exec vitest run --maxWorkers=1 contentEditors.screen announcementCityEdit.screen massSends.screen
```

## TG-375

A slow Save allows the same intent to run twice. In an isolated copy of
`0fd088a5` at 14:43 UTC on December 19, two clicks before the first response
sent two POSTs to `home_announcements?select=*`. The synthetic server returned
two IDs. The refreshed table shows both inactive rows. Editing an existing
announcement sent two PATCHes to the same ID. Neither case invoked a broadcast.

[Duplicate rows and confirmation messages](../../qa/2026-12-19-tg375-duplicate.png)
shows the resulting jsdom markup rendered offline in Chromium at 1120 × 530 with
the panel styles. This isolated screen uses the real announcement service and
fake HTTP. It does not test a live role, RLS or a physical device.

## Proposed change, pending plan review

- In `apps/admin/src/app/announcements/page.tsx`, acquire an immediate in-flight
  guard after existing validation and before starting either write. Reflect it
  by disabling Save. Release after success or failure, including thrown errors.
  Keep invalid inputs correctable, and do not clear a failed draft.
- Serialize the editor until the save settles so a late response cannot erase
  another draft. Cover Close, Cancel and opening another row during that time.
  Ensure success refreshes the list and offers confirmation only once.
- Recheck city preservation on PATCH, null city and notification timestamp on
  create, and no notifications on a rejected save. Leave the destination rules
  of TG-142 intact. A local guard cannot deduplicate across devices or resolve
  an ambiguous server timeout. Do not replay a write automatically.
- The page imports notification code classified as access. The opposite-model
  runner is unavailable. Obtain plan review before changing product code,
  then request independent review of the implementation.

## Recovery tests

The permanent suite exercises a rejected write followed by an explicit retry.
It checks request count, preservation of the draft and city, corrected content
on retry and the absence of extra writes.

## Reproduce the overlapping requests

In a **disposable checkout** of this branch, from the repository root, run the
normal suite. Then insert a second click just before releasing the response.
The last command should fail twice on the current page. It should pass with
a proper guard, including the ordinary retry after rejection. Discard the
modified copy after running the probe.

```sh
test_path=apps/admin/src/screens/__tests__/announcementSave.screen.test.tsx
(cd apps/admin && pnpm exec vitest run --maxWorkers=1 announcementSave.screen)
sed -i '/^  release();/i\  await press(save);\n  expect(writes()).toHaveLength(1);' "$test_path"
(cd apps/admin && pnpm exec vitest run --maxWorkers=1 announcementSave.screen)
```

In both cases, the count before release was two instead of one. The screenshot
uses a separate run returning success for both requests rather than rejecting
the first one. After the fix also repeat with both successful responses and
check the list on desktop and phone using dedicated test sessions.
