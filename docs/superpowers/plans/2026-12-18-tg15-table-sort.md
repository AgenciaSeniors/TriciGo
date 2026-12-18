# TG-15 · Expose the current sort on panel tables

Scope the change to the desktop header of the shared DataTable, using
the Users list as a reference. Its Name and Registered headers sort by
`full_name` and `created_at`. All four roles can open the list. The table
imports presentation components and receives the sort state from the
caller. Leave role checks, services, request order and mobile cards alone.

1. Render synthetic rows with the real header and a controlled sort.
   Check that choosing Name marks that header ascending, a second click
   changes it to descending and switching to Registered clears Name.
   Include a display ID that differs from its sort key.
2. Keep inactive and static headers unmarked. Use the same active key for
   the icon and the table header's accessible sort state. Verify that an
   absent sort still leaves every header unmarked.
3. Capture the failing markup and passing markup locally. Run the panel
   regressions, types, lint, locale checks, area detection and PR gate.
   Record device and screen reader checks separately from DOM evidence.

## TG-300

On 2026-12-18 at 23:01 UTC, `/users` on `1f02fec4` sorted two synthetic
records by name. The request contained `full_name.asc`, the up arrow
was visible and the column header had no `aria-sort`. The same check
failed under super admin, admin, operator and marketing. This was a
local jsdom run with intercepted requests, without a live account.

To reproduce offline, run
`pnpm --filter @tricigo/admin exec vitest run panelDataComponents.screen`
with the regression test and the old DataTable. The first click returns
three null attributes instead of one ascending header. With the fix, the
second click announces descending order in the markup and selecting
Registered moves the attribute to that column. Static headers remain
unmarked. The four local role checks also passed with the new component.

![Before and after sort attributes on the same synthetic Users table](../../qa/tg15/tg300-sort.png)

Chromium 156 rendered the captured operator table with test styles. The
line below each table shows the inspected attribute. This verifies DOM
semantics only. For the next device round, use a desktop screen reader
with a test account. Focus the Name button, activate it twice and switch
to Registered. Check that only the new sorted header exposes a direction.
