# TG-100 — readable light greys and a disabled button that says what is missing

Branch `claude/tg100-light-contrast-disabled-button`. Jira TG-100 ("Grises legibles en claro y un botón
apagado que dice qué falta"). Scope: the shared theme (`packages/theme`) and shared components
(`packages/ui`) of the rider and driver apps. The December 12 follow-up covers the form and component changes listed in section 7.

## 1. What was wrong (measured)

WCAG 2.x AA asks 4.5:1 for normal text.

| Token | Where it paints | Old | Worst old ratio |
|---|---|---|---|
| `cubanLight.ink.secondary` / preset `cuban.ink-2` | rider and driver cream screens (86 uses) | `#6B7F8F` | 3.59 on `elev2`, 4.03 on paper, 4.15 on white |
| `cubanLight.ink.subtle` / preset `cuban.ink-3` | meta, captions, chevrons (62 uses) | `#A9B4BC` | 1.83 on `elev2`, 2.05 on paper, 2.11 on white |
| `midnightEmberScreen.text.tertiary` | driver earnings/profile screens (37 uses) | `#94A3B8` | 2.34 on `sunken` |
| `<Text color="tertiary">` light (`packages/ui/src/Text.tsx`) | 98 uses | `neutral-400` `#A3A3A3` | 2.18 on `elev2`, 2.52 on white |
| `<Input>` light placeholder | every `Input` | `#A3A3A3` | 2.52 on white |
| `colors.text.tertiary`, `driverLightColors.text.tertiary` | no direct callers | `#737373` | 4.16 on `#F0F0F0`, 3.98 on `#EBEBEB` |
| `driverStandardLightColors.text` secondary / tertiary | legacy, no callers | `#64748B` / `#94A3B8` | 4.34 / 2.34 on `#F1F5F9` |
| Disabled `<Button>` | every disabled button | white on primary at 50 % (`#FFA680`) | 1.91 |

Light surfaces measured: white, cream paper `#FFFBF5` and `elev2` `#F4EEE2` (chips with 10–11 px
secondary text sit on `elev2`, e.g. `apps/driver/app/profile/reviews.tsx:170`,
`apps/client/app/(tabs)/rides.tsx:805`), plus each palette's own backgrounds.

## 2. What changed

| Token | Old | New | New worst ratio |
|---|---|---|---|
| `cubanLight.ink.secondary` / `cuban.ink-2` | `#6B7F8F` | `#5C534D` (warm grey) | 6.49 on `elev2` · 7.28 paper · 7.50 white |
| `cubanLight.ink.subtle` / `cuban.ink-3` | `#A9B4BC` | `#716760` (warm grey) | 4.77 on `elev2` · 5.34 paper · 5.51 white |
| `midnightEmberScreen.text.tertiary` | `#94A3B8` | `#5E6D82` (slate) | 4.81 on `sunken` · 5.27 white |
| `<Text color="tertiary">` light | `#A3A3A3` | `#666666` | 4.97 on `elev2` · 5.74 white |
| `<Input>` light placeholder | `#A3A3A3` | `colors.text.tertiary` `#666666` | 5.74 on the white field |
| `colors.text.tertiary`, `driverLightColors.text.tertiary` | `#737373` | `#666666` | 4.82 on `#EBEBEB` |
| `driverStandardLightColors.text.secondary` / `.tertiary` | `#64748B` / `#94A3B8` | `#475569` / `#5E6D82` | 6.92 / 4.81 on `#F1F5F9` |
| Disabled `<Button>` label, light | white on `#FFA680` | `neutral-600` on `neutral-200` | 6.15 |
| Disabled `<Button>` label, dark | white on faded fill | `neutral-400` on `neutral-800` | 6.00 |

Hierarchy is kept: primary ≈ 17:1, secondary ≈ 7.5:1, subtle ≈ 5.5:1 on white (≥ 1.3× between the two
lower levels, checked by the test).

**Dividers do not get darker.** `ink.secondary` and `accent.dusk` were already separate fields with the
same value; only the ink changed. `accent.dusk` / `cuban.dusk` stay `#6B7F8F` (dividers in
`CapitolioDivider`, completed stops in `StopMarker`, the wallet gradient). The lookup also found
`ink.secondary` used for decorative icon tiles at 10% alpha in rider safety, settings and about,
and in the driver profile menu. Those tiles follow their icons' warm tint and remain light. The
rider home uses `ink.subtle` as a sheet handle in dark mode only, with the same dark value.

**Dark theme values are not changed (TG-101).** The test pins the ones below AA today so they cannot
get worse: `cubanDark.ink.subtle` / `cuban-dark.ink-3` and `midnightEmberMap.text.tertiary` (`#6B7F8F`,
3.87 on `elev2`), `darkColors.text.tertiary` and `<Text color="tertiary">` dark (`#8a8a8a`, 4.29 on
`#252540`), `driverDarkColors.text.tertiary` (`#666666`, 2.90), `driverMapDarkColors.text.tertiary`
(`#5A5E66`, 2.60). The dark `Input` placeholder `#737373` on `#141418` is 3.87:1, also for TG-101.

## 3. Disabled button

- `disabled && !loading`: grey fill and readable label, as inline style (wins over variant classes and
  a caller's `className`/`style`; NativeWind resolves classes alphabetically, not by order). Outline
  keeps no fill and gets a `neutral-300`/`neutral-700` border; ghost only greys its label. No more
  `opacity-50`.
- `loading`: keeps the variant colours and the spinner, still not pressable, `accessibilityState.busy`.
- New optional `disabledReason`: a line under the disabled button, the button's `accessibilityHint`
  while it shows, inside an `aria-live="polite"` `View` (Android announces changes). Callers that do not
  pass it get the same tree as before (no wrapper, no hint). Callers that pass it should pass a string on
  every render (empty when nothing is missing) so the wrapper stays mounted.
- Examples: `apps/client/app/ride/lost-item/[rideId].tsx` (category and/or description),
  `apps/driver/app/trip/dispute-respond/[disputeId].tsx` (response) and
  `apps/driver/app/onboarding/documents.tsx` (the required documents still missing, by name; "checking"
  while the server copy loads; "wait" while the last ones upload). That screen is always dark, so its
  button passes `forceDark`: without it a phone in light mode would draw the reason in `neutral-600` on
  `#0d0d1a` (2.47:1). With it: reason `#A3A3A3` on `#0d0d1a` 7.64:1, label on the fill 6.00:1.
  PR #1348 (TG-53) also edits this file, in the tiles above the button; the two diffs do not touch
  the same lines.

### Other candidates for `disabledReason`

Original audit candidates that remain pending (`file:line` from the audit):

- Rider: `apps/client/src/components/CancelRideSheet.tsx:212`,
  `apps/client/src/components/RideCompleteView.tsx:865`, `apps/client/src/components/CorporateRequestForm.tsx:236`,
  `apps/client/src/components/AddContactSheet.tsx:152`,
  `apps/client/app/profile/help.tsx:401`, `apps/client/app/profile/emergency-contact.tsx:167`,
  `apps/client/app/profile/corporate.tsx:969`,
  `apps/client/app/profile/corporate.tsx:1202`, `apps/client/app/wallet/gift.tsx:257`,
  `apps/client/app/wallet/gift.tsx:317`, `apps/client/app/(tabs)/index.tsx:4523` and `:5229` (promo code),
  `apps/client/app/ride/dispute/[rideId].tsx:251` (also edited by PR #1348, so left out here).
- Driver: `apps/driver/src/components/ExcessDistanceSheet.tsx:153`,
  `apps/driver/app/profile/help.tsx:299`,
  `apps/driver/app/wallet/gift.tsx:262` and `:324`, `apps/driver/app/wallet/recharge.tsx:571`,
  `apps/driver/app/onboarding/review.tsx:433` (documents and terms).
- Login, sign-up and code screens are TG-115's: `apps/client/app/(auth)/verify-phone.tsx:277` and `:321`,
  `apps/client/app/(auth)/verify-otp.tsx:272`, `apps/client/app/(auth)/complete-profile.tsx:354`,
  `apps/driver/app/(auth)/login.tsx:295`, `apps/driver/app/(auth)/email-login.tsx:135`,
  `apps/driver/app/(auth)/verify-otp.tsx:227`, `apps/driver/app/onboarding/personal-info.tsx:849`.

### Disabled buttons on always-dark screens without `forceDark`

The driver app keeps NativeWind light when the phone is light and draws many screens on a fixed dark
background (`Screen bg="dark"`). A button there that does not pass `forceDark` takes the light disabled
colours: a light grey pill (`neutral-200`, label `neutral-600`, 6.15:1) on the dark screen. It reads
and looks disabled, but it is a light shape on a dark page; before this change it was the orange at
50 % opacity.

- Fixed here (they pass `forceDark` now): `apps/driver/app/onboarding/review.tsx` (Submit) and
  `apps/driver/app/onboarding/personal-info.tsx` (Next, and Verify in the code sheet). Next is only
  disabled while it sends the code, which shows the spinner and keeps the orange, so it looks the same
  as before; Verify is the one that changes. Screen test: `onboardingDarkButtons.screen.test.tsx`.
- Also fixed: `apps/driver/app/wallet/recharge.tsx` (Pay with card) and the excess-distance sheet's
  Submit (`apps/driver/src/components/ExcessDistanceSheet.tsx`, disabled until a reason is picked).
- Still to do (`file:line` of `<Button`): TG-115's `apps/driver/app/(auth)/login.tsx:291`,
  `apps/driver/app/(auth)/email-login.tsx:131`, `apps/driver/app/(auth)/verify-otp.tsx:223`.

### `<Text color="tertiary">` on always-dark driver pages

The same split hits the text: in light mode `<Text color="tertiary">` is now `#666666`, which is right
on the rider's light surfaces (87 uses, all on white, cream or the light sheets) but 2.6–3.4:1 on a dark
driver page. Before TG-100 it was `#A3A3A3`, 6.4–7.6:1 there. A scan of the 9 driver uses with no colour
of their own found 5 on a dark page, and they now pin `colors.neutral[400]`, the grey they had:
`apps/driver/app/wallet/recharge.tsx` (success hint, receipt progress, in-app hint) and
`apps/driver/src/components/ExcessDistanceSheet.tsx` (the explanation on its dark card, and the skip
link). The other 4 follow the phone's theme (chat on `lightPrimary`, blog sheet, privacy, terms).
Screen test: `darkPageTertiary.screen.test.tsx`. A new `<Text color="tertiary">` on a forced-dark
driver page needs its own colour too.


## 4. Web and admin

- `apps/web` does not depend on `@tricigo/theme` or `@tricigo/ui` and has no Tailwind preset from this
  package: nothing here reaches it. PR #1368 (TG-57) and branch `fix/web-contrast-grays` only touch
  `apps/web`, so there is no overlap.
- `apps/admin` uses `@tricigo/theme/tailwind-preset`, but its greys come from its own CSS variables
  (`--ink-subtle` etc. in `apps/admin/src/app/globals.css`) and the `neutral` scale, which did not change.
  The only preset keys that changed are `cuban.ink-2` and `cuban.ink-3`, used by no class in any app
  (`bg-cuban-paper` is the only `cuban-*` class in use). Admin does not import `@tricigo/ui`. No contrast
  changes in admin.

## 5. Hardcoded greys left in screens (out of scope)

Light-theme greys below 4.5:1 on white painted as text, icons or placeholders, found by a scan of the
source (`color`, `placeholderTextColor`, light branch of `isDark ? … : …`, `colors.neutral[300|400]`,
`text-neutral-300|400` without `dark:`). Each needs a look at its real surface before changing it; icons
need 3:1, not 4.5:1.

Shared components (`packages/ui`): `ServiceTypeCard.tsx:80` (icons `#9CA3AF`). `Avatar.tsx` is TG-104's and `StatusBadge.tsx` TG-88's.

### Driver app

| Where | Value | Ratio on white | Kind |
|---|---|---|---|
| `apps/driver/app/(tabs)/index.tsx:1894` | #9CA3AF | 2.54 | text |
| `apps/driver/app/(tabs)/index.tsx:2109` | #9CA3AF | 2.54 | text |
| `apps/driver/app/(tabs)/profile.tsx:50` | #9AA3AD | 2.56 | text |
| `apps/driver/app/chat/[rideId].tsx:115` | #9CA3AF | 2.54 | text |
| `apps/driver/src/components/NavigationOverlay.tsx:100` | text-neutral-300 #D1D1D1 | 1.53 | text |
| `apps/driver/src/components/NavigationOverlay.tsx:120` | colors.neutral[400] #A3A3A3 | 2.52 | text |
| `apps/driver/src/components/NavigationOverlay.tsx:122` | text-neutral-400 #A3A3A3 | 2.52 | text |
| `apps/driver/src/components/chat/ChatBubble.tsx:114` | #9CA3AF | 2.54 | text |
| `apps/driver/src/components/chat/ChatInput.tsx:77` | #9CA3AF | 2.54 | icon |
| `apps/driver/src/components/chat/ChatInput.tsx:88` | #9CA3AF | 2.54 | placeholder |
| `apps/driver/src/components/chat/ChatInput.tsx:158` | #D1D5DB | 1.47 | text |
| `apps/driver/src/components/chat/TypingIndicator.tsx:49` | #9CA3AF | 2.54 | text |

### Rider app

| Where | Value | Ratio on white | Kind |
|---|---|---|---|
| `apps/client/app/(auth)/complete-profile.tsx:295` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/app/(auth)/complete-profile.tsx:314` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/app/(auth)/complete-profile.tsx:335` | colors.neutral[400] #A3A3A3 | 2.52 | text |
| `apps/client/app/(auth)/login.tsx:248` | #6B7F8F | 4.15 | icon |
| `apps/client/app/(auth)/verify-otp.tsx:214` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/app/(auth)/verify-otp.tsx:258` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/app/(auth)/verify-phone.tsx:258` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/app/(auth)/verify-phone.tsx:309` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/app/(tabs)/index.tsx:221` | #B7C4CF | 1.78 | text |
| `apps/client/app/(tabs)/index.tsx:221` | #6B7F8F | 4.15 | text |
| `apps/client/app/(tabs)/index.tsx:226` | #9CA3AF | 2.54 | text |
| `apps/client/app/(tabs)/index.tsx:631` | #B7C4CF | 1.78 | text |
| `apps/client/app/(tabs)/index.tsx:631` | #6B7F8F | 4.15 | text |
| `apps/client/app/(tabs)/index.tsx:637` | #9CA3AF | 2.54 | text |
| `apps/client/app/(tabs)/index.tsx:1808` | #9CA3AF | 2.54 | text |
| `apps/client/app/(tabs)/index.tsx:1814` | #9CA3AF | 2.54 | text |
| `apps/client/app/(tabs)/index.tsx:3924` | colors.neutral[400] #A3A3A3 | 2.52 | text |
| `apps/client/app/(tabs)/index.tsx:3941` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/app/(tabs)/index.tsx:3960` | colors.neutral[400] #A3A3A3 | 2.52 | text |
| `apps/client/app/(tabs)/index.tsx:3977` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/app/(tabs)/index.tsx:4124` | colors.neutral[300] #D1D1D1 | 1.53 | text |
| `apps/client/app/(tabs)/index.tsx:4186` | colors.neutral[300] #D1D1D1 | 1.53 | text |
| `apps/client/app/(tabs)/index.tsx:4250` | colors.neutral[400] #A3A3A3 | 2.52 | placeholder |
| `apps/client/app/(tabs)/index.tsx:4254` | colors.neutral[400] #A3A3A3 | 2.52 | placeholder |
| `apps/client/app/(tabs)/index.tsx:4307` | colors.neutral[400] #A3A3A3 | 2.52 | placeholder |
| `apps/client/app/(tabs)/index.tsx:4318` | colors.neutral[400] #A3A3A3 | 2.52 | placeholder |
| `apps/client/app/(tabs)/index.tsx:4339` | colors.neutral[400] #A3A3A3 | 2.52 | placeholder |
| `apps/client/app/(tabs)/index.tsx:4351` | colors.neutral[400] #A3A3A3 | 2.52 | placeholder |
| `apps/client/app/(tabs)/index.tsx:4354` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/app/(tabs)/index.tsx:4437` | colors.neutral[400] #A3A3A3 | 2.52 | text |
| `apps/client/app/(tabs)/index.tsx:4507` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/app/(tabs)/index.tsx:4517` | colors.neutral[400] #A3A3A3 | 2.52 | placeholder |
| `apps/client/app/(tabs)/index.tsx:4566` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/app/(tabs)/index.tsx:5306` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/app/(tabs)/rides.tsx:108` | #B7C4CF | 1.78 | text |
| `apps/client/app/(tabs)/rides.tsx:109` | #6B7F8F | 4.15 | text |
| `apps/client/app/(tabs)/rides.tsx:118` | #999999 | 2.85 | text |
| `apps/client/app/(tabs)/rides.tsx:242` | #CCCCCC | 1.61 | text |
| `apps/client/app/chat/[rideId].tsx:160` | colors.neutral[400] #A3A3A3 | 2.52 | text |
| `apps/client/app/chat/[rideId].tsx:412` | colors.neutral[400] #A3A3A3 | 2.52 | placeholder |
| `apps/client/app/profile/corporate.tsx:540` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/app/profile/corporate.tsx:701` | colors.neutral[400] #A3A3A3 | 2.52 | text |
| `apps/client/app/profile/corporate.tsx:781` | colors.neutral[400] #A3A3A3 | 2.52 | text |
| `apps/client/app/profile/corporate.tsx:898` | colors.neutral[400] #A3A3A3 | 2.52 | text |
| `apps/client/app/profile/corporate.tsx:1000` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/app/profile/corporate.tsx:1007` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/app/profile/corporate.tsx:1076` | colors.neutral[400] #A3A3A3 | 2.52 | text |
| `apps/client/app/profile/recurring-rides.tsx:137` | colors.neutral[300] #D1D1D1 | 1.53 | icon |
| `apps/client/app/profile/recurring-rides.tsx:138` | text-neutral-400 #A3A3A3 | 2.52 | text |
| `apps/client/app/profile/recurring-rides.tsx:162` | colors.neutral[300] #D1D1D1 | 1.53 | icon |
| `apps/client/app/profile/recurring-rides.tsx:164` | text-neutral-400 #A3A3A3 | 2.52 | text |
| `apps/client/app/profile/recurring-rides.tsx:211` | text-neutral-400 #A3A3A3 | 2.52 | text |
| `apps/client/app/profile/recurring-rides.tsx:225` | text-neutral-400 #A3A3A3 | 2.52 | text |
| `apps/client/app/profile/ride-preferences.tsx:204` | colors.neutral[400] #A3A3A3 | 2.52 | text |
| `apps/client/app/profile/ride-preferences.tsx:295` | colors.neutral[400] #A3A3A3 | 2.52 | text |
| `apps/client/app/profile/ride-preferences.tsx:312` | colors.neutral[300] #D1D1D1 | 1.53 | text |
| `apps/client/app/profile/trusted-contacts.tsx:163` | colors.neutral[300] #D1D1D1 | 1.53 | text |
| `apps/client/app/profile/trusted-contacts.tsx:176` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/app/ride/[id].tsx:238` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/app/ride/[id].tsx:554` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/app/ride/[id].tsx:566` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/app/ride/dispute/[rideId].tsx:190` | #999999 | 2.85 | placeholder |
| `apps/client/app/ride/dispute/[rideId].tsx:235` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/app/ride/lost-item/[rideId].tsx:141` | colors.neutral[400] #A3A3A3 | 2.52 | text |
| `apps/client/app/ride/lost-item/[rideId].tsx:159` | #999999 | 2.85 | placeholder |
| `apps/client/app/support.tsx:81` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/app/support.tsx:107` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/app/support.tsx:128` | colors.neutral[400] #A3A3A3 | 2.52 | text |
| `apps/client/src/components/AcceptedDriverCard.tsx:161` | colors.neutral[400] #A3A3A3 | 2.52 | text |
| `apps/client/src/components/AcceptedDriverCard.tsx:212` | colors.neutral[300] #D1D1D1 | 1.53 | text |
| `apps/client/src/components/AcceptedDriverCard.tsx:217` | colors.neutral[400] #A3A3A3 | 2.52 | text |
| `apps/client/src/components/AddContactSheet.tsx:127` | colors.neutral[300] #D1D1D1 | 1.53 | text |
| `apps/client/src/components/AddContactSheet.tsx:142` | colors.neutral[300] #D1D1D1 | 1.53 | text |
| `apps/client/src/components/AddressSearchInput.tsx:47` | #E5E5E5 | 1.26 | text |
| `apps/client/src/components/AddressSearchInput.tsx:49` | #E5E5E5 | 1.26 | text |
| `apps/client/src/components/AddressSearchInput.tsx:993` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/src/components/AddressSearchInput.tsx:1002` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/src/components/AddressSearchInput.tsx:1007` | colors.neutral[400] #A3A3A3 | 2.52 | placeholder |
| `apps/client/src/components/AddressSearchInput.tsx:1023` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/src/components/AddressSearchInput.tsx:1129` | colors.neutral[300] #D1D1D1 | 1.53 | text |
| `apps/client/src/components/AddressSearchInput.tsx:1187` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/src/components/CancelRideSheet.tsx:136` | colors.neutral[400] #A3A3A3 | 2.52 | text |
| `apps/client/src/components/CancelRideSheet.tsx:196` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/src/components/DriverProfileScreen.tsx:190` | #9CA3AF | 2.54 | icon |
| `apps/client/src/components/DriverProfileScreen.tsx:248` | #9CA3AF | 2.54 | icon |
| `apps/client/src/components/FareSplitSheet.tsx:171` | #888888 | 3.54 | icon |
| `apps/client/src/components/NetopiaCheckout.tsx:723` | #9A9A9A | 2.81 | text |
| `apps/client/src/components/OnboardingOverlay.tsx:178` | #9CA3AF | 2.54 | text |
| `apps/client/src/components/OnboardingOverlay.tsx:214` | #D4D4D8 | 1.48 | text |
| `apps/client/src/components/OnboardingOverlay.tsx:261` | #9CA3AF | 2.54 | text |
| `apps/client/src/components/RideActiveView.tsx:1722` | colors.neutral[400] #A3A3A3 | 2.52 | text |
| `apps/client/src/components/RideCompleteView.tsx:549` | #888888 | 3.54 | icon |
| `apps/client/src/components/RideCompleteView.tsx:662` | #888888 | 3.54 | text |
| `apps/client/src/components/RideCompleteView.tsx:827` | #888888 | 3.54 | icon |
| `apps/client/src/components/RideMapView.tsx:1097` | #DCDCDC | 1.37 | text |
| `apps/client/src/components/RidePaymentPending.tsx:51` | colors.neutral[400] #A3A3A3 | 2.52 | text |
| `apps/client/src/components/SafetySheet.tsx:221` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/src/components/SafetySheet.tsx:241` | colors.neutral[400] #A3A3A3 | 2.52 | icon |
| `apps/client/src/components/TripActionBar.tsx:150` | colors.neutral[400] #A3A3A3 | 2.52 | text |
| `apps/client/src/components/WebActiveRideView.tsx:143` | #B7C4CF | 1.78 | text |
| `apps/client/src/components/WebActiveRideView.tsx:144` | #6B7F8F | 4.15 | text |
| `apps/client/src/components/WebActiveRideView.tsx:153` | #9CA3AF | 2.54 | text |
| `apps/client/src/components/WebAddressInput.tsx:199` | #6B7F8F | 4.15 | text |
| `apps/client/src/components/WebAddressInput.tsx:210` | #9CA3AF | 2.54 | text |
| `apps/client/src/components/WebAddressInput.tsx:211` | #D1D5DB | 1.47 | text |
| `apps/client/src/components/WebMapView.tsx:371` | #E5E5E5 | 1.26 | text |

## 6. Not verified without a phone

The tests run react-native-web in jsdom: they check colours, roles and the live-region markup, not how
TalkBack or VoiceOver read the hint or announce the change, nor how the warm greys look on a real
screen in sunlight.


## 7. December 12 follow-up

- Profile Save requires a name of at least two characters after trimming and a change to the name
  or email. The email comparison uses the same save plan as submission so clearing an address
  counts, while case and surrounding whitespace alone do not.
- Add Fleet Driver asks for the name and phone. Vehicle Next lists the empty required fields,
  including cargo weight and categories when cargo is enabled. Existing validation handles
  populated values after a press. The vehicle screen forces the dark button palette.
- Added reasons for recurring ride creation and editing, fare split invitations, applying a
  referral code in both apps, saving a place, validating a delivery code and adding a driver-side
  contact. Loading shows the existing busy state. Sharing a code waits for the app to provide
  it. Missing session or record data has no field for the person to fill in.
- The earlier dispute response example uses the fixed light `Screen` background. Its reason
  previously took the dark palette on a dark phone (2.41:1 on `#F8FAFC`). It now forces the
  light disabled palette, as does Apply on the driver referral's fixed white card. Contrast
  coverage now includes the existing dark Input placeholder, on the Input's own `#141418` field.
- Flat trends use the tertiary text token in light mode (4.97:1 or more on the tested light
  surfaces). Menu chevrons use neutral 600, including when pressed at 70% opacity. The two
  fare-detail icons use neutral 500 on the white elevated Card and neutral 400 on the dark
  Card. The driver NETOPIA footer uses neutral 400 on its fixed `#0A0A0A` chrome in either theme
  (7.85:1, previously 7.04:1 there). The audit table's white reference was not its surface.
- Small orange text uses Go Orange 700 light: 5.55:1 on the white search results panel,
  5.28:1 on the idle map picker row, 4.78:1 on the tinted prediction chip over Cuban paper,
  4.90:1 for that chip over white on the recurring ride sheet, and 5.39:1 for Change Photo on
  Cuban paper. Those texts keep Go Orange 500 in dark mode.
- Pending: the individual greys in section 5 are outside this pass. The amber dollar label
  belongs to Wallet, the outgoing bubble belongs to Chat, and Send Code belongs to TG-115.
  Visual rendering and screen-reader behaviour still need a phone.


## 8. December 18 follow-up: loose greys and the amber dollar

- New theme tokens: `subtleText` (`light` `#666666`, `dark` `#8A9AAA`) for small secondary text on
  screens that hard-code their own surfaces, and `accent.warmText` (`#8A5200` light, `#FFB547` dark)
  for warm-coloured text. `accent.warm` stays for fills, dots and borders.
- The wallet heroes (rider and driver) and the home `BalanceHeroCard` draw the USD line in
  `accent.warmText`: 4.97:1 or more in light with the full orange glow (was 1.37–1.76:1).
- The Expo-web panels (`(tabs)/index.tsx` web branches, `(tabs)/rides.tsx`, `WebActiveRideView`,
  `WebAddressInput`) take `textSubtle`/`textFaint` from `subtleText` in both themes and `textMuted`
  light from `colors.text.secondary`. Placeholders of the rider chat, rating, dispute, lost item,
  address search, delivery and promo fields and the onboarding Skip link use `#666666` in light.
- Driver: `midnightEmberMap.text.tertiary` `#6B7F8F` → `#8A9AAA` (5.57:1 or more on every map
  surface); the drop-off dot and past trip steps keep `#6B7F8F` through the new `line.muted`. The tab
  bar's inactive labels use `neutral-400` on the fixed `#141418` bar (7.28:1, was 3.87:1).
- Guard: `apps/client/src/__tests__/lowContrastGreysGuard.test.ts` fails on `#A3A3A3`, `#9CA3AF`,
  `#999`, `#888`, `#94A3B8`, `#6B7F8F` or `#737373` as a text colour, or `neutral-300/400` as the light
  colour of a placeholder, in `apps/client`, `apps/driver` and `packages/ui`, with an allowlist of dark
  branches, fixed dark surfaces and icons.
- Still open: icons below 3:1 (`neutral-400` chevrons and similar in the rider app), `cubanDark.ink.subtle`
  (dark only, TG-101), the warm "SUGERENCIA" label in the driver home sheet and the trips count on
  Earnings (same `accent.warm`-as-text problem, files busy with open PRs), and the driver's own orange
  chat bubble (Eduardo's decision).


## 9. December 18: Eduardo's answers to the questions of #1578

1. The white text on the driver's own orange chat bubble changes: 3.33:1. It takes the navy that
   #1516 gave the light time and ticks (`midnightEmberScreen.text.primary`, 5.37:1). The bubble is
   the same orange in both themes, so the text, the time and the ticks are navy in both
   (`chatOwnBubble.screen.test.tsx`).
2. The dark amber dollar `#8A5200` in light stays.
3. «muted» (`#525252`) and «subtle» (`#666666`) in the Expo-web panels stay the only two greys and are
   told apart by size: «subtle» only for text of 12 px or less, «muted» for the rest, no bold. Ten uses
   above 12 px moved to «muted», and the light «muted» of `rides.tsx` (`#666`) became
   `colors.text.secondary` (`mutedSubtleBySize.test.ts`).
4. A web home service card that cannot be chosen shows «No disponible» next to its name, ignores a
   click and has no link cursor (`webHomeCards.screen.test.tsx`).
5. The neutral `StatusBadge` and the recurring-rides texts wait.

