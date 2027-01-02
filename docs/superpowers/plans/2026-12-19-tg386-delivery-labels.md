# TG-386 Delivery detail label contrast

## Plan

1. Render a synthetic delivery during an active trip with and without an accompanying customer. Check the small description label and the optional chip against their own backgrounds, including the blue tint over the dark card. Verify both cases using the existing WCAG color utilities and record a 360 px baseline.
2. Apply the existing secondary map text token only to the two labels. Preserve the dark surface, chip tint, category, phone action, icons and delivery flow.
3. Repeat the checks and capture each surrounding theme. Run adjacent driver tests, scoped lint, types and the locale parity check.

## Scope

The component renders during an active cargo trip. It imports only a type from the API. The parent route and trip view use protected services and remain unchanged. A synthetic component render exercises no ride, phone call or external service.

## Results

| Small label | Base 5f505512 | Secondary map text |
| --- | ---: | ---: |
| Description | 3.87:1 | 9.04:1 |
| Customer accompanies | 3.69:1 | 7.64:1 |

React Native Web serializes the chip tint with alpha 0.13 over the solid map card. These figures use the rendered alpha and unrounded channel values. The initial estimate of 3.73:1 used the source alpha (32/255) and rounded the composite to bytes. Both measurements fail the 4.5:1 requirement before this change.

Both contrast tests failed on the base and passed after the change. They check the description and its value in both states and check that the chip is absent without an accompanying customer. The focused driver run passed 30 cases across five files, including phone display and delivery recovery.

## Synthetic captures

The card uses the same opaque map surface in both themes. These isolated React Native Web renders use a 360 CSS px viewport, 2× pixel density, Spanish test data, Ionicons and the standard variant text sizes. Only the surrounding canvas changes. Both labels fit in the captures. The surrounding canvas and browser fonts approximate the device.

| Canvas | Before | After |
| --- | --- | --- |
| Light | ![Light before](../../qa/tg386/before-light.png) | ![Light after](../../qa/tg386/after-light.png) |
| Dark | ![Dark before](../../qa/tg386/before-dark.png) | ![Dark after](../../qa/tg386/after-dark.png) |

## Pending device checks

On a small Android device and iPhone test build, use a synthetic active delivery. Verify both labels in light and dark mode at 360 dp or the closest available width. Repeat without an accompanying customer. Confirm that the chip disappears and that the description and content remain legible without clipping.
