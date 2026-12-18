# TG-15 · Announcement and blog editors

Section 9 covers panel content. The existing mass-send suite checks the audience
dialog and its delivery controls. Exercise the editors and row changes with the
real screens and API services behind the screen harness's synthetic HTTP layer.

## Plan

1. Check the title and destination guards before creating an inactive announcement.
   Verify the stored link, priority and Havana times. Change an existing global
   announcement without shifting its schedule. Toggle activity in both directions.
2. Create a bilingual draft and edit an existing post without changing publication
   or authorship metadata. Verify the two publication states and timestamps using
   only simulated table responses.
3. Reject a save and retry it after correcting the input. Check the form contents,
   the refreshed list and every write. No test should request a notification.
4. Compare the same tests against a temporary copy of master with deliberate
   regressions and an untouched copy. Run admin tests, types, lint and i18n.
5. Check city retention on edit separately using a synthetic city-specific row.
   Report any failure with a reproduction and keep runtime fixes outside this PR.

## Scope

The proposed paths are outside sensitive areas. The runtime pages depend on the
notification service and fall under access review. Only this plan and a screen
test change. These checks do not establish live permissions, server persistence,
delivery or rendering on desktop and mobile devices.
