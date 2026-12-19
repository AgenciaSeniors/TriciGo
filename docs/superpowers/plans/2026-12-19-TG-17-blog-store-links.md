# TG-17, part 3. Use the passenger store listings on blog articles

The two download links on `/blog/[slug]` embed the same URLs that
`lib/storeLinks.ts` exports. The public store buttons and structured data
already read that module. Changing either passenger listing there would leave
the blog sending readers to the old listing.

1. Substitute two distinct passenger listings in the article rendering test.
   Assert that the Android and iPhone links in the booking section use those
   destinations and preserve their labels, new tabs and link isolation.
   Check the failure with the original page.
2. Read both URLs from the existing module. Keep the inline links and all
   visible text, styles, booking, sharing and article processing unchanged.
   Leave the driver listings and other routes alone.
3. Render a synthetic article offline with the actual store module before
   and after the change. Compare the section at phone and desktop widths
   with light and dark themes, both saved and system selected. Run the
   article regression, translation checks, web types, lint and PR checks.

The route, imported modules and test match no sensitive review area.
This slice leaves the larger TG-17 migration open.

## Verification on 0fd088a5 and the patch

With synthetic Android and iPhone destinations the existing article returned
both production URLs. After importing the passenger constants, the new test
passed with the other 104 cases across the blog, translation key and untranslated
text suites. No literal store URLs remain under `apps/web/src/app/blog`.

For an independent check, render the plain-text guide in
`blogPostBody.test.tsx` without the store mock. Load that HTML, local Montserrat
and the global and article styles in offline Chromium. Compare the three links
in the booking section and capture that section. With a saved theme, set the
system to the opposite theme. The markup was identical and the panel fit in
all eight cases. Each screenshot below is shared by the baseline and patch
because their PNG bytes were identical in both preference modes.

| Viewport in CSS pixels | Light | Dark |
| --- | --- | --- |
| 360 × 925 | [Phone](../../qa/tg17/blog-store-links/360-light.png) | [Phone](../../qa/tg17/blog-store-links/360-dark.png) |
| 1280 × 925 | [Desktop](../../qa/tg17/blog-store-links/1280-light.png) | [Desktop](../../qa/tg17/blog-store-links/1280-dark.png) |

These checks use server-rendered markup with a synthetic article. They do not
cover hydration, live store listings, integrated site navigation or devices.
