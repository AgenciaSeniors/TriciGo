# TG-116 · Contact copy on short screens

The [copy change](2026-12-18-tg116-trusted-contact-copy.md) adds a line
to the contact sheet at 360 × 720. Keep the layout fix and implementation
plan in [#1607](https://github.com/AgenciaSeniors/TriciGo/pull/1607)
([TG-211](https://edua56621636.atlassian.net/browse/TG-211)).
This check covers the interaction between the two changes.

## Before the layout change

On f2cdfe01 the Save button was already below the viewport at 360 × 720
in React Native Web. With the proposed copy its top moved another 16 CSS
pixels down. At 360 × 900 the whole action fit with either text.

![Simulated driver form after a scroll attempt at 360 × 720](2026-12-18-tg211-contact-sheet.png)

## Combined check on 2026-12-18

Use a temporary copy of 87c81bfd with the common catalogs from 4718ffb9
and the two contact sheets from 2e84fc4c. Mount each AddContactSheet
with its app styles in offline Chromium 156 through React Native Web.
Use a fictional name and number, blur the field and check that Save is
enabled. Try to scroll down inside the form. Measure the button bounds
without activating it. Use both themes, Spanish, English and Portuguese
in each app at 360 CSS pixels wide.

| Height | Top and bottom of Save after scroll attempt | Fully visible |
| ---: | ---: | ---: |
| 640 | 552 to 612 | 12 of 12 |
| 720 | 632 to 692 | 12 of 12 |
| 800 | 712 to 772 | 12 of 12 |
| 900 | 812 to 872 | 12 of 12 |

The inner form scrolled at the three shorter heights. At 900 it fit
without scrolling. No horizontal overflow was observed. All 24 copy
checks, 8 rider and 6 driver contactPhone screen tests passed together.

The web profile uses a separate form. Its help text fit in all 54 checks
at widths 320, 360 and 390 with both themes, three languages and 0, 1 or
5 synthetic contacts. Opening and cancelling worked in all 36 cases
below the limit.

These checks use fixtures and zero safe-area insets. No contact was
saved and no alert was sent. Check both native apps with the keyboard
open, larger text and real bottom insets before release.
