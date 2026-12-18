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

## Separate finding · TG-174

In an isolated archive of `97b084b7`, a title-only change cleared the city
of a synthetic announcement. To reproduce without publishing anything:

1. Render `/announcements` with the screen harness. Return an inactive row
   with `id: 'ad'`, `city_id: 'city-a'`, `title_es: 'Antes'`, no dates and
   `notify_on_publish: false` from the fake GET on `home_announcements`.
2. Choose **Editar**, change only the title to **Después**, and choose **Guardar**.
3. Inspect the fake PATCH to `/rest/v1/home_announcements?id=eq.ad`. Expect
   the city field to be omitted or retained. The request includes the new title
   and `city_id: null`. Applying that patch to the fixture fails the assertion
   that its city is still `city-a`.

The save handler in `apps/admin/src/app/announcements/page.tsx` sets
`city_id: null` for creation and editing. The announcement service forwards it.
Migration 00237 defines null as all cities. If activated, the edited card could
therefore appear outside its intended city. The isolated failing reproduction
is separate from the passing tests below. No runtime change is included.

## Local evidence

Run `pnpm --filter @tricigo/admin exec vitest run contentEditors.screen`.
Eight cases passed on the branch and on an archive of `97b084b7` with the same
test added. Eight failed as expected on a separate archive with these changes
applied together.

| Page | Cases | Deliberate regressions |
| --- | ---: | --- |
| Announcements | 4 | Accept a blank title, discard priority, forget the start time on edit and toggle the wrong row. |
| Blog | 4 | Copy Spanish into the English body on create and edit, clear the form after a rejected save and unpublish the wrong row. |

The tests also check a destination the app does not recognize, both seasonal
Havana offsets and a rejected slug followed by a successful retry. All writes
were captured locally. No real card, blog post or notification was created.

The full admin run (`pnpm --filter @tricigo/admin exec vitest run --maxWorkers=2`)
passed 764 tests in 50 files. Admin type checking and `pnpm check:i18n` passed.
Admin lint reported zero errors and 16 warnings in unchanged files.
