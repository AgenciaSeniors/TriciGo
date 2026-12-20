# Keyboard and enlarged text in ride reports

[TG-14, item 6](https://edua56621636.atlassian.net/browse/TG-14) · 2026-12-20 · baseline `f563086c` · Chromium 156.0.8078.79

The description fields receive keyboard focus without a visible indicator. Enlarged text also pushes lost item categories outside a narrow viewport. The two failures reproduce independently.

## Reproduction setup

1. Mount the [dispute](../../../../apps/web/src/app/rides/%5Bid%5D/dispute/page.tsx) and [lost item](../../../../apps/web/src/app/rides/%5Bid%5D/lost-item/page.tsx) React pages separately. The local fixture loaded the repository's global CSS, Montserrat font and rider dictionaries, with adapters for translation, navigation, session and services. Outgoing requests were blocked.
2. Provide a synthetic signed-in rider, a completed ride with a driver and no prior report. Enable the corresponding feature. Select the first category or reason, enter `Prueba 12345` and leave the form unsubmitted.
3. Test Spanish, English and Portuguese at 360 and 1280 CSS pixels wide, height 800. Set the root font size to 16 and 32 px. Switch between light, dark and forced colors. The larger setting tests text scaling. Browser zoom requires separate coverage.

## [TG-372](https://edua56621636.atlassian.net/browse/TG-372) — Description focus

Press Tab from the last category or reason and Shift+Tab from the next enabled button. On entry, inspect the active element, `:focus-visible`, associated label, value, computed outline and box shadow. Repeat after removing only the textarea's inline outline declaration in developer tools. This control is temporary and leaves the source unchanged.

| Condition | Keyboard focus with label and text retained | Visible outline |
| --- | ---: | ---: |
| Baseline | 144/144 | 0/144 |
| In-memory control | 144/144 | 144/144 |

Each row covers two forms, three languages, two widths, two text sizes, three color modes and two directions. At baseline, both the outline style and shadow were `none`. The control exposed a solid 2 px outline in all three modes. The light theme used `#ff4d00` against a white page and the dark theme used `#ff6d38` against `#0d0d1a`. The outline disappeared on leaving the field. No submit handler ran. With the feature disabled, all six form and language combinations hid the textarea.

## [TG-392](https://edua56621636.atlassian.net/browse/TG-392) — Lost item categories

At 360 px compare `document.documentElement.scrollWidth` with the viewport. The four-column category grid keeps its tracks when the labels need more room. At 32 px its container measures 296 px, yet the right edge of the last button reaches the full document width. Removing the field outline declaration has no effect on the overflow.

| Root font size | Spanish document width | English | Portuguese |
| --- | ---: | ---: | ---: |
| 16 px | 360 px | 360 px | 360 px |
| 32 px | 600 px | 633 px | 603 px |

Spanish category grid at [16 px](R4-lost-item-16px.png) and [32 px](R4-lost-item-32px.png), cropped to the viewport. A fix should keep all categories visible without lateral scrolling and preserve keyboard order and selection.

These checks cover isolated components. Full Next.js navigation, browser zoom, assistive technology, Firefox, Safari and physical devices remain unverified. Neither defect has been fixed in this report.
