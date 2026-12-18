# TG-17 · Reading the public contact page

## Scope

Check the content of /contact on f2cdfe01. The page is rendered on
the server and imports site metadata and public support constants.
Neither these dependencies nor the route match a sensitive area.
Keep the Spanish wording pending TG-158, the existing contact targets,
the optional phone, the published operator information and SEO metadata.
Leave the shared header and footer to TG-212 and TG-213.

## Steps

1. Measure the original server markup in Chromium with the web font,
   global CSS and theme bootstrap. Check text, link identification
   without color, keyboard focus and horizontal bounds. Include widths
   of 320, 360 and 1366 CSS pixels and 16, 24 and 32 px root sizes.
2. Add regression tests for observed failures. Limit fixes to the
   page. Preserve text enlargement, allow long words to wrap and
   verify both link targets without calling or emailing anyone.
3. Repeat in light and dark with system and saved preferences. Compare
   captures, contrast and Lighthouse accessibility. Run web checks,
   a production build and a local browser smoke with synthetic data.
   Check the compiled route separately from isolated markup.
   Post-deployment and physical device checks remain pending.
