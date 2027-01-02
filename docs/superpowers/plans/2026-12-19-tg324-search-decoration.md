# TG-324 — One clear control for each table search

## Reproduce

In the panel data preview, type Playa. Chromium paints a native cancel icon
under the clear button. The existing 0.75rem right padding also leaves less
room than the 1.25rem button and its 0.375rem inset when a browser supplies
no native icon. The keyboard fix in TG-319 makes the original overlap visible
again as soon as the user enters a second query.

## Plan

1. Test the search type, scoped cancel decoration rule, space for the button
   and accessible clear action in a controlled FilterBar.
2. Hide only the native search cancel decoration on this input and reserve
   enough end padding for the panel button. Keep the search type and the
   browser's normal Escape handling.
3. Inspect the native control in Chromium and compare with a separate plain
   search field. Test Escape, keyboard and pointer activation, retyping and a
   long query at phone and desktop widths. Recheck the TG-319 focus tests.

## Browser results

On 2026-12-19 at 03:21 UTC, compare `e53af15b` and the scoped CSS change in
offline Linux Chromium 156. Render the synthetic `/preview/data` page component
with compiled panel CSS, a plain anchor for Next Link and the Spanish, English
and Portuguese catalogs. Test 390 and 1366 px widths, light and dark themes
and clearing via Enter, Space and click. Type Playa after each clear, then
enter a long query and press Escape.

Inspect the computed display of each cancel decoration in Chromium's built-in
shadow tree. Compare the panel input with a plain search field on the same
page. Measure the horizontal distance from the input content edge (excluding
its border and padding) to the left of the panel's clear button. A negative
value means the reserved padding alone cannot keep the text clear of the button.

| Check | Focus fix alone | With scoped CSS |
| --- | --- | --- |
| Panel native cancel decoration displayed | 36 / 36 | 0 / 36 |
| Plain search cancel decoration displayed | 36 / 36 | 36 / 36 |
| Horizontal distance at 16 px root size | −13 px | 7 px |
| Clear, retype and Escape retain search focus | 36 / 36 | 36 / 36 |

![Before, native and panel icons overlap](tg319/after.png)
![After, the panel button has its own space](tg324/after.png)

The screen regression checks the scoped CSS classes and the labeled action.
The browser run checks the compiled rules and native behavior. Safari, Firefox
and a signed-in phone still need a manual pass.
