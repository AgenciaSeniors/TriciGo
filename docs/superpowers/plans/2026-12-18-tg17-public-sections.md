# TG-17 — Shared sections for contact and business pages

Contact and business repeat the same section markup at slightly different
sizes. A contact link explicitly drops its underline. Users must be able
to tell an inline link apart from nearby text without relying on hue.

1. Capture both routes on the local production build at 360 and 1366 px in
   light and dark, with system settings and opposite saved overrides. Check
   link decoration, contrast, headings, reading order and overflow.
2. Add rendering tests for the sections, their links and their two sizes.
   Confirm a failing check before extracting a server-compatible Section.
3. Keep the spacing and heading scale of each page. Preserve the business CTAs,
   schema data, Spanish public text and destinations. Leave TG-128's legal pages
   and TG-158's language choice alone. No service or configuration changes.
4. Repeat the captures, measure text contrast and run mobile and desktop
   Lighthouse, the web suite, type check, lint, locale checks, build and local
   browser smoke. Document any limitations of the offline backend.

## Results

Contact failed the link test with a computed decoration of `none` before
the change. The business page and two heading controls passed. After the
extraction all four passed. [Section captures and measurements](../../qa/tg17/sections/README.md)
cover both widths, both themes and both preference sources.

All 1,334 web tests in 119 files passed. Type checking, translations and
the production build (105 pages) passed. Lint found 19 existing warnings and
no errors. The local browser smoke passed seven routes. Synthetic API
responses cannot populate the server's blog, so the two blog checks and
post-deployment navigation remain outstanding.
