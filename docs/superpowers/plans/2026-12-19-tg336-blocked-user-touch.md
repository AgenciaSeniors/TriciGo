# TG-336 · Passenger blocked-list touch targets

[Partial reservation 12837](https://edua56621636.atlassian.net/browse/TG-336?focusedCommentId=12837) · Baseline `29fcd6c8` · Pending independent plan review

## Goal and scope

Give the Unblock action on a confirmed row and the inline Retry action after a failed refresh a minimum 44 dp touch height at 360 dp width. Keep each target inside its own card. Preserve the initial error screen (TG-329), successful refresh and stale response handling (TG-243, TG-244). Leave the driver app, shared header, Help, Settings and ride filters untouched.

## Reproduction plan

1. Render the unmodified passenger screen with one synthetic row, then reject a refresh. Keep the row and expose inline Retry. Capture the two native Pressable props without triggering Unblock. Retry the read and verify recovery. Repeat in Spanish, English and Portuguese.
2. Compile the actual container and label classes with the client Tailwind and NativeWind configuration. Compare the one-line model with the Android observation in the ticket. Test initial touch height independently from the visible line and from movement after pressing.
3. Compare against existing blocked-list suites. No real account, write or device interaction.

## Results and limits

The first failed read uses the shared ErrorState with a medium Button (minimum 48 dp). The issue here is the **inline** Retry shown only after a successful read followed by a failed refresh.

Using the synthetic fixture from `blockedListRefresh.screen.test.tsx`, capture Pressable props while forwarding them unchanged. Both buttons have a single bodySmall label, no inline style, only `ml-2` on the container and numeric `hitSlop` of 8. Their parents use centered rows. The compiled Android classes resolve to 7 dp of left margin and a label line height of 17.5 dp. There is no vertical padding or minimum height on these Pressables.

| Language | Row action | Failed refresh action | Retry restores list |
| --- | --- | --- | --- |
| Spanish | Desbloquear | Reintentar | Yes |
| English | Unblock | Retry | Yes |
| Portuguese | Desbloquear | Tentar novamente | Yes |

At standard scale with one line, the modeled initial touch height is 17.5 + 8 + 8 = **33.5 dp** before rounding or parent clipping. Applying the same insets to the 18 dp Android height reported in the issue gives 34 dp. React Native Android checks initial touches against the view bounds extended by the hit insets. Press retention after the finger lands does not enlarge the initial target.

All six modeled minimum-height assertions failed. All three retries recovered. The fixture allowed only synthetic list reads. The three control suites passed 14/14. jsdom does not measure native layout. This calculation assumes one line and cannot predict wrapping, font scaling or clipping on a device.

## Proposed changes after review

- In `apps/client/app/profile/blocked-users.tsx`, give the two Pressables a minimum height of 44 dp and center their text vertically. Keep the gap to the neighboring text, allow wrapping at larger scales and avoid a fixed height. Check for any overlap before retaining extra hit insets.
- Extend `apps/client/src/screens/__tests__/blockedListRefresh.screen.test.tsx` for the two actions after a failed refresh. Verify the minimum height via native props. Preserve the confirmation dialog and cancellation path. Retry must only reload the list and remove the inline error after success.
- Check Android at 360 × 800 and iPhone at a comparable width, in light and dark modes. Use all three languages, large text and a long synthetic name. Measure native bounds, tap near both vertical edges, cancel Unblock and verify taps on the adjacent text do nothing.
- The route imports blockService. Keep authorization and the unblock RPC unchanged. The independent plan reviewer is unavailable. No product changes or approval are included.

## Verification commands for the reviewer

From the repository root with dependencies installed:

```sh
sed -n '117,171p' apps/client/app/profile/blocked-users.tsx
rg 'bodySmall:' packages/ui/src/Text.tsx
cd apps/client
rg 'withNativeWind' metro.config.js
rg 'inlineRem =' ../../node_modules/nativewind/dist/metro/index.js
NATIVEWIND_OS=android node -e "const t=require('tailwindcss/resolveConfig')(require('./tailwind.config.js')).theme; console.log(t.fontSize.sm,t.spacing[2])"
sed -n '255,266p' ../../node_modules/react-native/ReactAndroid/src/main/java/com/facebook/react/uimanager/TouchTargetHelper.kt
../../node_modules/.bin/vitest run --maxWorkers=1 blockedListRefresh.screen blockedUsers.screen untranslatedText
```
