# TG-347 | Returning home from an unmatched mobile route

[Issue](https://edua56621636.atlassian.net/browse/TG-347) from TG-12 and
TG-13. Both apps at 1.8.1 on `513b6b3a`.

1. Mount the actual Expo fallback routes and check each localized link
   target. Require a 44 point minimum touch height and enough contrast
   for the rider link against both existing page backgrounds.
2. Delegate the existing Link to a single Pressable, retain the tabs
   destination and allow larger text to expand. Adjust only the light
   rider link color. Leave route matching and shared controls untouched.
3. Repeat in Spanish, English and Portuguese. Check types, lint, translation
   parity and related screens. Record separate device checks for opening
   a missing route, tapping the hit area and returning home.

## Reproduction

Run `pnpm exec vitest run notFound.screen.test.tsx` from each app. The
screen-test Link normally returns only the children. The local test double
keeps the raw route and forwards the href and link role to the child when
`asChild` is set. It does not supply dimensions or simulate native navigation.

Expo Router's BaseExpoRouterLink uses a Text host without `asChild`.
The old home link supplied no padding or minimum height around its
24 point body line. The height assertion failed for all six localized
links in jsdom. The rider light contrast assertion also failed.
The screen stub omits NativeWind classes, so the color probe uses
Text's primary-500 accent as its baseline and reads the new inline color.

| Surface | Text before | Text after | Background | Contrast before | Contrast after |
| --- | --- | --- | --- | ---: | ---: |
| Rider, light | #FF4D00 | #BF3800 | #FFFFFF | 3.33 | 5.55 |
| Rider, dark | #FF4D00 | #FF4D00 | #171717 | 5.39 | 5.39 |
| Driver, fixed dark | #FF4D00 | #FF4D00 | #111111 | 5.68 | 5.68 |

Ratios use WCAG relative luminance and the existing theme tokens. The
driver colors were checked by calculation. Both apps now place the
44 point minimum on the interactive element. The control can grow with
the label. The raw route remains `/(tabs)`.

## Device retest

On Android and iPhone, open an unmatched local path in a test build.
Check one link with the translated name using TalkBack or VoiceOver.
At normal and large text sizes, tap near the upper and lower edges of the
target, verify that it opens Home and confirm that no text is clipped.
Repeat in light and dark mode and capture the results. Device checks
remain pending.
