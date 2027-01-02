# TG-335 · Rating a passenger with a screen reader

[Issue and scope](https://edua56621636.atlassian.net/browse/TG-335?focusedCommentId=12740) · Rechecked at `a42a5461` after `d18ddd4e` · Pending independent plan review.

## Goal and acceptance

A driver can identify each of the five options in the current language and tell which single score is active. Keep the rating group named, all five tap targets at least 44 × 44, and the cumulative orange fill separate from the exclusive radio state. Leave ticket details, corporate options and settings to their respective owners.

## Reproduction on the unmodified driver app

Render the real sheet with synthetic IDs and empty REST responses. Switch language before each mount. Read the group name and each radio name. Wrap React Native Pressable to capture the props while forwarding them unchanged, following `vehiclePhotoStatus.screen.test.tsx`. A DOM-only check missed both state fields. Compare the five values before a tap and after each tap, without submitting.

| Language | Group observed | Options observed | Expected first and last |
| --- | --- | --- | --- |
| es | Califica al pasajero | 1 star … 5 stars | 1 estrella … 5 estrellas |
| en | Rate the passenger | 1 star … 5 stars | 1 star … 5 stars |
| pt | Avalie o passageiro | 1 star … 5 stars | 1 estrela … 5 estrelas |

All three temporary cases failed. Ten of fifteen names were wrong. Across twelve group observations (three languages × four states), the selected score followed empty → 2 → 5 → 1. All sixty radio props omitted `checked`. The control suites passed 9/9. These checks describe props and simulated presses only.

## Files and proposed steps after approval

1. Extend `apps/driver/src/screens/__tests__/tripCompleteRating.screen.test.tsx`. Its `star(count)` helper requires English even on the Spanish screen. Find options by role within the named group and independently check the exact singular and plural names. Check initial state, select 2, then 5, then 1. At each step assert all five checked values, including the previously selected option.
2. Reuse `rider:ride.rate_stars` with the numeric count. The mobile resources in `packages/i18n/src/config.ts` already include this namespace. A separate lookup in the driver screen test matched all 15 expected names, including the singular and plural in Spanish and Portuguese. No catalogue edit is needed.
3. In `apps/driver/src/components/RiderRatingSheet.tsx` pass the rider namespace explicitly for each radio name and keep the driver namespace for the group. Supply the checked state for the exact rating. Never derive it from the number of filled stars. Preserve selection, haptics, feedback tags, skip and submit behavior.
4. Run the new checks and all existing trip completion tests. With synthetic trips, listen on Android with TalkBack and iOS with VoiceOver in each language. Check focus order, group and option names, no duplicate glyph announcements, an initially empty choice and exactly one checked score after each tap. Record device, OS and speech results separately.

## Risks and boundaries

The driver home route reaches `DriverTripView`, `TripCompleteView` and the sheet. The sheet uses review and block services. The enclosing route handles ride state and payment. Preserve existing RPC calls and identity checks. Selecting or changing stars must never submit a review, block a passenger, reopen a ride or adjust a fare. Recheck access, dispatch and money before implementation. The opposite-model runner is unavailable. No approval or device result is implied.

## Verification commands for the reviewer

Run from the repository root with dependencies installed.

```sh
sed -n '175,198p' apps/driver/src/components/RiderRatingSheet.tsx
grep -n rate_stars packages/i18n/src/locales/{es,en,pt}/rider.json
sed -n '105,111p' apps/driver/src/screens/__tests__/tripCompleteRating.screen.test.tsx
(cd apps/driver && ../../node_modules/.bin/vitest run --maxWorkers=1 tripCompleteRating.screen untranslatedText)
```
