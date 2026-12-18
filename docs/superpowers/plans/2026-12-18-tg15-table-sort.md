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
