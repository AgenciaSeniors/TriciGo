# TG-17 · Airport route index and destinations at large text sizes

## Evidence and scope

The airport index exceeds a 360 px viewport by 117 px at a 32 px root
font. Each destination page exceeds it by 110 px. The title and the
breadcrumb link between two slashes both push beyond the reading width.
Check the booking links near the bottom too, where a card has nested
padding. Only the airport pages are in scope. Keep the service templates,
province and city pages, metadata, guide visibility, copy and URLs unchanged.
The blog slug reader is mocked for these tests. No application service
change or review area applies.

## Steps

1. Add tests that render both server templates with local guide slugs.
   Verify each route, breadcrumb and booking link. Record the initial
   failures and measure layout independently in offline Chromium.
2. Apply bounded page spacing, scalable titles, natural wrapping opportunities
   in the breadcrumbs, a scalable route grid and fluid action padding.
   Preserve the desktop title sizes at the default text setting.
3. Repeat the layout check on the index and all four destinations at 320,
   360 and 1366 CSS px with 16, 24 and 32 px root fonts in light and dark.
   Compare saved and system theme selection. Capture before/after evidence.
   Check text contrast, Lighthouse accessibility, types, tests, lint,
   translations, the local build and the PR gate.
