# TG-418 · Driver lost-item report ordering

## Plan

Exercise the real screen and lost-item service against an in-memory HTTP
fixture. Keep normal delayed-write controls for all three actions. Separately,
on a revision that refreshes the report on focus, test the five orders from
TG-418 and TG-202 comment 13136. The first case requires a committed write
whose response arrives after a newer read. Keep commit and delivery separate.

1. Hold a successful reply while support closes the report. Refresh before
   releasing the reply. The closed report must stay closed.
2. Deliver two reads during a save. Release the second stale snapshot last.
3. Begin a read before saving but have the server answer it with a later
   closure. The latest report must win.
4. Refresh the same report and then replace it on the same ride. Keep the
   draft only for the original report. Check the reply and all return fields.
5. After a read of the old state and a confirmed save, fail reconciliation.
   The driver must not be invited to repeat a confirmed action.

Use only synthetic data and isolated exports of the two revisions. Keep
the other PRs and all production code unchanged. These probes do not
constitute independent review, a redesign or physical device evidence.

## Verification commands for the reviewer

```sh
pnpm --filter @tricigo/driver exec vitest run lostItemRead.screen lostItemReportOrder.screen --maxWorkers=1
# In an isolated copy with the focus refresh and the new test file
TG418_REPRO=1 pnpm --filter @tricigo/driver exec vitest run lostItemReportOrder.screen --maxWorkers=1
```

## Results, 2026-12-20

The normal checkout (`f60c0ff7`) only loads on mount. The three controls
check that a delayed “Lo encontré”, “Coordinar devolución” or “Marcar como
devuelto” reply moves the screen to the next state exactly once. The eight
focus probes require `TG418_REPRO=1`. After the redesign, promote them to
ordinary tests on the focus-aware screen.

For each comparison export the indicated commit to a separate directory,
install the project dependencies, then copy only
`apps/driver/src/screens/__tests__/lostItemReportOrder.screen.test.tsx`
to the same path. Run the second command above. Run the reference suites
separately with `lostItemRead.screen lostItemState.screen lostItemContrast.screen`.
The route, service, refresh hook, harness and reference tests were checked
against the commits. Neither branch was edited.

| Probe | #1912, ff1cd150 | Earlier #1593, e12c9cc9 |
| --- | --- | --- |
| 1. Save reply after a support closure | Reopens Arrange | Stays closed |
| 2. Second snapshot during the save | Keeps all three confirmed states | Restores the previous action in all three cases |
| 3. Read started first, closure delivered last | Offers Arrange | Offers Arrange |
| 4. Different report on the same ride | Keeps the old reply and all three return fields | Same leak |
| 5. Confirmed save followed by a failed read | Keeps Arrange on the next focus | Automatic reconciliation restores the response buttons |
| Existing reference tests | 46 passed | 54 passed |
| New controls and probes | 7 passed, 4 failed | 4 passed, 7 failed |

Case 5 uses the next manual focus on #1912 because this screen does not
start a reconciliation read automatically. The two variants test the same
visible outcome after an HTTP 503 through different refresh paths.

The fixture distinguishes when the server applies a write from when its
reply arrives, and when a read samples the row from when its response reaches
the screen. A request's start order alone cannot distinguish cases 2 and 3.
Pair a report ID with an authoritative ordering signal in the design review.
Verify what the backend actually updates before relying on timestamps.

The scope of #1912 deliberately excludes these overlapping operations.
The results concern TG-418, not an approval or rejection of that PR.
Independent plan review for access and dispatch is still needed before
product work. The local opposite-model runner is unavailable. Repeat all
three buttons with a slow connection in an emulator and check the keyboard,
navigation and foreground refresh independently.
