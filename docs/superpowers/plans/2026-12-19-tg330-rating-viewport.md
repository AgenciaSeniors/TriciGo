# TG-330 — Keep the rider's rating visible when the footer grows

## Investigation boundary

The completed passenger trip renders RideCompleteView inside the padded
home tab. The component reads rides, delivery details and reviews, sends
notifications and includes tipping. The route and its dependencies require
access, dispatch and money review. This document proposes a measurement
and verification protocol. No product code or public test fixture changes.
The opposite-model plan runner is unavailable, so plan review is pending.

1. Render RideCompleteView with a synthetic completed cash trip. Keep the
   keyboard closed and the category flag local to the test. Compare the
   view before a selection and after selecting one through five stars.
2. Use the same scroll position on both sides of the tap. Measure the scroll
   viewport, star group, question, checked category and comment box against
   the fixed footer. Distinguish visible, clipped and out-of-view controls.
3. Verify the boundaries of #1645 (TG-177) and #1474 (TG-109) before any
   implementation. Do not change defaults, submissions or the active branches.

## Reproduction on 29fcd6c8

Use the completed cash ride and the fake backend from
`apps/client/src/screens/__tests__/rideCompleteRating.screen.test.tsx`.
Choose a fresh first ride per run. Keep the fallback tag catalogue, Spanish
locale, empty comment and keyboard closed. Do not submit, tip or skip.

- Render the real component in the passenger screen harness. Stub
  `categorized_ratings_enabled` locally, first off and then on. For each
  setting press each of the five radios on a fresh mount. Record the native
  checked props, not just the visible star color. Keep snapshots before and
  after each press, preserving the rendered styles and NativeWind class names.
- In the ten temporary cases the selected radio matched the tap. With the
  flag off there were no category controls. With it on the first of three
  checkboxes was checked, `dirty_vehicle` for 1–3 and `clean_vehicle` for
  4–5. No review insert and no scroll request were observed.
- Replay the rendered trees in offline Chromium with React Native Web styles
  and the passenger Tailwind configuration. Restore the class names on the
  elements, use 14 px per rem and disable browser scroll anchoring. Model
  the screen's horizontal padding as 14 px per side. Reserve a synthetic
  24 px top inset and zero bottom inset. The completed flow keeps its
  60 px tab bar (`src/lib/tabBar.ts` and `app/(tabs)/_layout.tsx`).
- Start at offset zero. If needed, scroll just enough to put the bottom of
  the five-star group four pixels above the footer. Reuse that offset after
  the press. Compare each bounding rectangle to the scroll viewport, from
  y = 24 to the top of `ride-complete-actions`. Require the entire control
  inside. A mounted control can still be below the visible area.

## Results

The fixed action area grew from 68 to 112 px. The primary action stayed
56 px high. The new skip button took 44 px from the list. The star row
kept its old coordinates. In the table y values are CSS pixels from the
top, rounded. Each row covers five ratings with categories off and five on.

| Window | Initial scroll | Footer top before → after | Stars before and after | Question after | Checked tag if enabled | Comment top off / on |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 320 × 640 | 154 | 488 → 444 | 440–484 | 491–505 | 550–580 | 537 / 643 |
| 360 × 800 | 0 | 648 → 604 | 594–638 | 645–659 | 704–734 | 691 / 797 |
| 390 × 844 | 0 | 692 → 648 | 594–638 | 645–659 | 704–734 | 691 / 797 |

All 30 initial star rows fit. After the tap the row was clipped in 20/30,
the question was clipped or hidden in 30/30, and the comment was outside
in 30/30. The checked chip was outside in all 15 enabled cases. At 360 ×
800 about ten pixels of the star row remained visible. A manual scroll
toward the stars, clamped to the list end, brought all four elements fully
inside in every case. This is a recovery control, not a product fix.

As a separate sensitivity check, giving the component the entire 360 ×
800 window with no tab bar or top inset kept the stars visible. The checked
tag and comment were still below the viewport. Device fonts, system insets,
receipt length and the live tab bar can shift these coordinates. Do not use
the table as fixed scroll offsets. No phone or emulator ran in this pass.

## Proposed implementation after review

1. Reconcile the screen with [#1645](https://github.com/AgenciaSeniors/TriciGo/pull/1645)
   and [#1474](https://github.com/AgenciaSeniors/TriciGo/pull/1474).
   The first filters the submission to rendered options, which still may
   be outside the viewport. The second changes trip payment content. This
   experiment used master alone. Repeat the measurements on the agreed base.
2. Ask the opposite-model reviewer to review a visibility-only fix. Keep
   the TG-107 actions fixed. On the first selection, measure the star group
   and the newly available content relative to the list after both the
   footer and content have laid out. Use the existing list ref to reveal
   the smallest necessary area. Ignore stale measurements after unmount,
   a ride change or a newer selection. Avoid scrolling again over a manual
   adjustment or fighting keyboard focus. Preserve the rating, tag and
   submission rules until the separate default-selection decision is made.
3. Write a failing regression for the visibility invariant before editing
   the screen. Exercise both layout event orders, a repeated star press,
   a category change across 3/4, late category data and a manually
   deselected default. Verify skip confirmation, submit and keyboard
   dismissal still work. Recheck on a non-cash trip with the tip section,
   long addresses, large text and Spanish, English and Portuguese copy.
4. On Android at 360 × 800 and on a compact iPhone, record the viewport
   and control bounds before and after each tap. If the whole group cannot
   fit, verify the selected stars and any preselected choice are discoverable
   before submission. Confirm the expected behavior with the owner for
   short viewports and for whether any tag should be preselected. Keep
   feature-flag rollout and production writes out of this test.
