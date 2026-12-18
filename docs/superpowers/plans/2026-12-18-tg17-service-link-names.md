# TG-17 · Accessible names for related service links

1. Render all four service pages on fe8bd99d, mocking the blog lookup
   locally. Capture the accessible names of the related links in Chromium.
   Check that the image has empty alternative text and that each visible
   name still links to the correct service. Reproduce the failure first.
2. Make only the repeated card icon decorative. Preserve the main image,
   text, URLs, grid layout, metadata and other links.
3. Repeat the tests and browser observations. Check Lighthouse, types,
   lint and translations. Verify that the separate layout changes in
   #1610 compose with this change without modifying that branch.

## Observations

All four regression tests failed on the original component. The accessible
tree of the isolated server-rendered main content in Chromium exposed two
copies of each related link's name, for example “Triciclo Triciclo” from
`/moto`. After setting the icon's `alt` to an empty string, all twelve
names matched the adjacent visible text once. Every destination and label
remained the same. No change was made to the main illustration.

| Isolated page | Repeated related link names before | After |
| --- | --- | --- |
| /moto | 3 | 0 |
| /auto | 3 | 0 |
| /triciclo | 3 | 0 |
| /mensajeria | 3 | 0 |

To repeat the inspection, run `vitest run serviceLinkNames` from
`apps/web`. For each route, inspect the accessible names of links
matching `main a:has(img)` in Chromium. Compare each to its visible
text. Inspect both the route href and the empty alt attribute.

Lighthouse accessibility on the isolated /mensajeria content improved
from 99 to 100 in light and dark themes on both mobile and desktop.
The only failing audit in these four runs was `image-redundant-alt`.
The four new assertions and eight reflow cases from #1610 passed
together in a disposable copy. Confirm with VoiceOver or TalkBack on
a device separately. The browser tree alone cannot establish the
exact words spoken by assistive software.
