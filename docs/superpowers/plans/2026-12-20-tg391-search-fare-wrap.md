# TG-391 · Keep the search summary fare readable at large text sizes

## Reproduction and scope

The passenger search card in `apps/client/src/components/DriverInfoMiniCard.tsx`
receives formatted strings. Its footer gives the duration its intrinsic width,
then fits the fare in the remaining space through `flex: 1`. At 360 dp the
card's margins, border and padding leave 294 dp for both groups. With the
Spanish labels at 200% the remaining width splits the fare label mid-word
and moves CUP to another line. The footer does not wrap.

Make the two groups wrap as units using their measured widths. Keep the
original and discounted prices together when both fit and allow a break
between them otherwise. Keep font scaling, the trip duration label, the
existing translations and the values supplied by the caller. Leave
SearchingView, the fare and duration calculations, trip state and other
cards unchanged.

## Acceptance and risks

- At 360 dp and double text size, show the complete estimated fare label
  without a mid-word split. Keep `2,500 CUP` together. Move the duration to
  its own line when needed. Keep a single row when both groups fit.
- Preserve the crossed-out amount and the discounted amount. Check missing
  fare or duration and the delivery version. Do not reserve a blank column.
- Check Spanish, English and Portuguese at 100%, 130% and 200%, including
  narrow and tablet widths. Keep each group inside the card. The parent
  already scrolls above the cancel action. Verify scrolling, native fonts
  and the fixed action on a device before closing the ticket.

## Verification commands for the reviewer

Run from the repository root.

```sh
(cd apps/client && ../../node_modules/.bin/vitest run --maxWorkers=1 driverInfoMiniCard avatarInitials searching.screen)
(cd apps/client && ../../node_modules/.bin/tsc --noEmit --incremental false)
node_modules/.bin/eslint --config tools/lint-rules.config.mjs apps/client/src/components/DriverInfoMiniCard.tsx apps/client/src/components/__tests__/driverInfoMiniCard.test.tsx
node scripts/check-i18n-parity.mjs
```

The screen tests check layout rules. For an independent visual check use
a synthetic searching ride, no assigned driver, a 2,500 CUP estimate and
a 16 minute duration. Repeat with a 3,000 CUP original fare and with no
duration. Compare the 360 × 800 dp Android case at normal and double text
size. Check that moving the duration below the fare never covers Cancel.

## Synthetic results

The component tests failed in all three languages before the change and
passed after it. A separate local Yoga check used the footer styles,
translated strings and Inter text widths measured in Chromium. It covered
320, 360, 390 and 768 dp, three text scales, three languages, both themes
and five cases (cash, discounted cash, TriciCoin, fare only, duration only).
It checked for overlap, overflow, wrapping text that would fit on its own
line and stacking the ordinary 360 dp case at 100%. Failures went from
50 of 360 cases to zero.

At 360 dp and 200% the Spanish fare group grew from 106 to 162 dp.
The amount needs 148 dp. The synthetic render reproduces the broken price
and the narrow label, though its exact label break differs from Android.
These are reconstructed footer crops. Android font shaping, scrolling and
the cancel action still need a device check.

| Before at 200% | After at 200% | After at 100% |
| --- | --- | --- |
| ![CUP on a separate line](../../qa/tg391/before-360.png) | ![Duration below the fare](../../qa/tg391/after-360.png) | ![Fare and duration side by side](../../qa/tg391/after-360-normal.png) |
