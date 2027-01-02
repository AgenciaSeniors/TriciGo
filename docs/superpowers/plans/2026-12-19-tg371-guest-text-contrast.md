# TG-371 Guest booking contrast

## Plan

1. Use the shared guest booking form with synthetic input and the existing rider translations. Check the selected rider before and after switching to a guest and back. Check the empty name and phone fields against their actual backgrounds. Require 4.5:1 for normal text in each theme.
2. Reproduce the light selection and dark placeholder failures on 82b4c71f. Keep the existing passing color pairs. Apply local text colors using existing theme values without editing the store, eligibility checks, event handlers, booking route or shared palette.
3. Run the same checks against the fix, including required guest mode and a typed field. Run adjacent native and web guest tests, type checking, lint and locale checks. Device validation remains separate.

## Scope

GuestRideForm renders both the native and web inputs. The changed files resolve to no review areas. The parent booking route uses sensitive services and remains untouched. TG-100 and TG-103 have separate active work in #1578 and #1520.

## Measurements and controls

| Surface | Before | After |
| --- | ---: | ---: |
| Selected rider on #FFFFFF | 3.33:1 | 5.55:1 |
| Selected rider on #11172A | 5.35:1 | 5.35:1 |
| Name and phone examples on #FFFFFF | 5.51:1 | 5.51:1 |
| Name and phone examples on #11172A | 4.29:1 | 10.01:1 |

The original Text accent uses text-primary-500 (#FF4D00 in the app's Tailwind preset). The screen harness stubs NativeWind. Its inherited foreground cannot establish the original selection contrast. In a disposable test copy, applying that original color inline reproduced the 3.33:1 failure on white, with all five other cases green. The two dark field tests failed directly on the base with both input placeholders at 4.29:1. The tests read the CSS variable react-native-web sends to the placeholder.

Use colors.link.onLight (#BF3800) for selected text on white, retain orange on dark cards and use ink.secondary (#B7C4CF) for the dark examples only. The selected option keeps the same accessible state.

## Device follow-up

At 360 dp in both themes, open an eligible immediate ride, switch between rider and guest, inspect both empty fields and enter synthetic text without booking. Verify the selected option with the screen reader. Repeat on the web. No live trip is needed.
