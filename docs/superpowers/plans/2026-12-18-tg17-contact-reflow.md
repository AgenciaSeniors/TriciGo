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

## Results

[Compare the captures](../../qa/tg17/contact/README.md). At 32px root
size the unbroken address extended to x=383 on 320 and 360px screens.
The heading also overflowed at 320. The links had about 1.07 to 1
contrast against the adjacent prose. They now have a permanent underline
and the existing text colors. The minimum contrast against the background
was 5.25 to 1 across both themes.

The page limits horizontal padding on narrow screens and sizes the
heading between 1.5 and 2rem. Long identifiers can wrap. A first pass
wrapped the very last letter of the email onto a line by itself at 360px.
A word break opportunity after the at sign now keeps the domain together
when it fits. The address copied from the link and the mailto destination
still match the shared constant.

### Repeat locally

1. Render ContactPage to static markup with react-dom/server. Include
   globals.css, the local Montserrat font and THEME_SCRIPT. For each
   theme use both a matching system setting and a saved override of the
   opposite system setting. Compare 320, 360 and 1366px at root sizes
   16, 24 and 32px. Check the rectangles of the text nodes, document
   width, Tab order and visible outlines without activating either link.
   Eight of 36 views overflowed before. All 36 fit after the change.
   Both links retained visible keyboard focus in order. Lighthouse 12.8.2
   accessibility scored 100 on mobile and desktop in each theme both
   before and after, despite the original enlarged-text failure.
2. In apps/web run the focused tests below. The two initial assertions
   for wrapping and underlines failed with the old component. The break
   position failed before adding the word break. All four now pass.
3. Build the web app with synthetic responses and inspect /contact
   signed out. Repeat for all three stored languages with both system
   themes. Wait for fonts, two animation frames and finite transitions
   before measuring. An early pass during transitions undercounted the
   header failures. The main content fits all 54 combinations, with the
   original heading, canonical URL and link destinations. The shared
   header still widens 16 documents (eight per theme, TG-212). No
   deployed or device checks were run.

```sh
pnpm --filter @tricigo/web exec vitest run contactPage.test supportPage.test seoTitles shareMetadata.test
pnpm --filter @tricigo/web exec vitest run --maxWorkers=2
pnpm --filter @tricigo/web check-types
pnpm --filter @tricigo/web lint
pnpm check:i18n
```
