# TG-17 · Legal page reflow

## Page bodies

On 2026-12-18 we compared cc2c5d23 with the layout change in local
Chromium 156. We rendered the four static pages to HTML and passed
synthetic plain text and HTML to CmsLegalPage. Both examples include a
long unbroken reference. The plain text also skips clause 2. We loaded
the web app's global CSS, local Montserrat and startup theme script.
No live CMS, account or production data was used.

For each page we tried 320, 360 and 1366 CSS pixels, root text of 16 and
32 pixels, and light and dark themes. We tried the system preference,
then a saved choice overriding the opposite system preference. Compare
document scroll width with viewport width. Check each descendant for
internal overflow and every index link against its section heading.

| Page body | Width before at 360 px and 32 px text | Width after |
| --- | ---: | ---: |
| /refunds | 542 | 360 |
| /delivery-policy | 413 | 360 |
| /aml | 434 | 360 |
| /cookies | 383 | 360 |
| Plain CMS example | 1061 | 360 |
| HTML CMS example | 1061 | 360 |

Out of 144 measurements per version, document overflow fell from 64 to
zero. Internal overflow fell from 72 to zero. The two measurements
overlap. All six bodies retained the same text, tags and attributes
apart from inline styles. All index links still target their own
headings. Long words can break across lines at large text sizes.

## Screenshots of /refunds

The images show the legal content in isolation. The two theme sources
gave identical images for these cases. The 1366 px captures were also
identical across versions.

| Viewport and text | Light | Dark |
| --- | --- | --- |
| 360 × 820, 200% | [Before](before-refunds-360-32-light-system.png) · [After](after-refunds-360-32-light-system.png) | [Before](before-refunds-360-32-dark-system.png) · [After](after-refunds-360-32-dark-system.png) |
| 1366 × 900, 100% | [Before](before-refunds-1366-16-light-system.png) · [After](after-refunds-1366-16-light-system.png) | [Before](before-refunds-1366-16-dark-system.png) · [After](after-refunds-1366-16-dark-system.png) |

## Built site

With a local Next.js build and local CMS fixtures, the six routes also
passed the same 144 width, text and theme combinations in the full page.
No document or legal body overflow was detected. Each navigation target
matched its heading. We focused the first index link and pressed Enter
on each page with an index in all four theme combinations. In all 20
checks the URL fragment changed to the expected value.

Mobile Lighthouse accessibility was 96/100 on each route at 360 px.
The color contrast audit passed. A separate axe color contrast scan
of the legal bodies at 360 px in both system themes found no violations.
Lighthouse flagged two store links in the shared footer for relying on
color. The footer is outside this change.

These are local browser results. Real device testing and a visit after
deployment remain pending.
