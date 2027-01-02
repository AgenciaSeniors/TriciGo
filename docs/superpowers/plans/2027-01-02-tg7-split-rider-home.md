# TG-7 · Split the rider home into its own files

Second and last pull request of TG-7. `apps/client/app/(tabs)/index.tsx` has 6,918 lines: four screens of the
phone and a whole web version that nobody publishes. This moves the three big views to their own files and removes the
web version. **Nothing a rider sees or does changes.**

It starts after #2238 is merged: that pull request changes `NativeHomeScreen`, `SelectingView`'s `key` and
`rideChoicesOf` in this file. All line numbers below are from `502cbc0da3` and have to be read again then.
It replaces the draft plan of #1966, which kept the web version.

## What is in the file today

| Piece | Lines | Goes to |
| --- | --- | --- |
| `WebSearchingState`, `WebHomeScreen` and their constants | 146 to 2588 (about 2,430) | removed |
| `NativeHomeScreen` | 2590 to 2809 | stays |
| `IdleView` | 2813 to 3762 (950) | `src/screens/home/IdleView.tsx` |
| `SelectingView`, `AddressRows`, `SERVICE_META`, `VEHICLE_ICONS` and its sizes | 3908 to 6100 (about 2,200) | `src/screens/home/SelectingView.tsx` |
| `RadarPulseAnimation`, `SearchingView`, `isSameSearch` and its sizes | 6105 to 6815, 6906 to 6912 | `src/screens/home/SearchingView.tsx` |
| `PickerState`, `PickerTarget`, `PricedSelection`, `useTopEdgeFree`, `rideChoicesOf`, `vehicleRouteNote` | small | `src/screens/home/shared.ts` |
| `RideChoices`, `HomeScreen` | 6848 to 6918 | stays |
| `idleStyles`, `formatCurrency`, `tricoinSmall` and eight imports | | removed: nobody uses them |

The route keeps about 400 lines: which view is on screen, the map picker, the tour and the sheets.

## Is the web version published or used?

The repository says no:

- `eas-update.yml` and `build.yml` export the app with `--platform android --platform ios` and nothing else.
- `eas.json` has only Android and iOS builds, and `app.json` has no `web` section.
- Only `deploy-web.yml` and `deploy-admin.yml` publish web pages, from `apps/web` and `apps/admin`. The addresses under
  `tricigo.com/app/client` are pages of `apps/web` (`apps/web/src/app/app/client`), not this app.
- `useReportAppOpen` skips the web, so `app_opens` cannot show a use of it. Its silence proves nothing.

What the repository cannot say, and somebody with access looks at before the removal:

1. The VPS: PM2 and the nginx sites serve the web and the panel, and no export of this app.
2. expo.dev, project of the rider: no deployment under Hosting.
3. Sentry `tricigo-mobile` and PostHog, last 90 days: no event of the rider app from a browser on a public address.

If one of them finds a use, the removal is left out and the rest of the plan stands.
**Eduardo decides the removal.** `expo start --web` stops showing a home; every other screen keeps its web branch.

## Order

One commit per step, and each one passes its tests alone.

1. **The review areas first.** `docs/review/areas.json` names `app/(tabs)/index.tsx` for dispatch and money, and
   `mustClassify` does not look at `src/screens`. Moved as it is, the booking would leave both areas with no warning.
   Add `^apps/client/src/screens/home/` to dispatch and money, and to `mustClassify`, with its case in
   `scripts/review-areas.test.mjs`. The home also counts as access because it calls `customerService`: check which new
   file keeps that.
2. **`shared.ts`**, then **`SearchingView`**, **`IdleView`** and **`SelectingView`**, from the smallest to the one with
   the money. Functions stay at module level and keep their names, so React mounts and keeps them as today. The
   `require` of an image changes its relative path.
3. **The web version.** Remove the two components, `Platform.OS === 'web'` in `HomeScreen`, the 33 imports only they
   use, and the two files only they import: `WebActiveRideView` and `WebAddressInput`. `GuestRideForm` stays (the phone
   draws it through `NativeGuestRideForm`), and so do `WebMapView`, `webMap.ts` and `useWebMapStyle`: `RideMapView` and
   the saved places use them.

## Tests that name this file

68 files of `apps/client/src` name it. 58 are screen tests that draw `HomeScreen` from the route, and keep working
as they are: they are the proof that nothing changed.

**They read its text**, and would pass looking at a file where the code no longer is. Each one is pointed at the new
file in the commit that moves the code:

- `a11yLabels`, `lowContrastGreysGuard`, `mutedSubtleBySize`, `qaRound6Ui`, `qaRound9`, `sharedHeader`,
  `textTokenContrast`, `tg100SubtleGreys`, `untranslatedText`, `appFonts`, `fixedColours.json` (`src/__tests__`);
- `qaRound2Copy` (`src/components/__tests__`), which cuts the file between two function names;
- `firstTapGuard`, `lightRedText`, `motionGuard` (`packages/utils/src/__tests__`).

**They only test the web version** and leave with it: `webHomeCards`, `webHomeAddressEdit`, `webHomeRouteEstimates`,
`webGuestSearch`, `scheduleRideExpoWeb`, `scheduleRideWebBuild`, `scheduleRideWebBuildCaller`, `vehicleRouteExpoWeb`,
`zoneMinimumExpoWeb`, `webCategorySearch`. `webRideMap` and `confirmedRate` also test other things: only their
cases of the web home leave. Before removing one, read what it protects (late answers, double requests, the promotion
without a price) and name the test of the phone that protects the same. If there is none, write it first.

## What proves that nothing changed

- **The moved code is the same code.** A script takes each function from the old file and from the new one with the
  TypeScript parser and compares the text. The only difference allowed is the path of an image. Its output goes in the
  pull request, next to `git diff --color-moved`.
- The screen tests of the home pass without a change of their own, and so do the searching, booking and delivery ones.
- The export for Android and iOS of `build.yml` passes, and its size goes down.
- `pnpm review:areas` names dispatch and money for each new file.
- On an Android and an iPhone, in both themes: ask for a ride with a stop, open and close the map picker in the middle
  of it, search, cancel, ask for a delivery, and come back to the app with a search going on.

## Risks

- **A view that is mounted again** loses what the person typed or closes the map. It happens if a component is created
  inside another one or its `key` changes. `promoFieldTransitions`, `bookingLateAnswers` and `scheduleRideStaleDraft`
  look at it.
- **Conflicts.** Almost every change of the booking touches this file. Say in Jira and to the other sessions when it
  starts, do it in one day, and merge it before anything else that touches the home.
- **Going back** is one revert: no data, no function of the server and no native code changes, so it can go by OTA.

Not in this pull request: changing the look of the home, replacing its fixed colours, its font names, or the web
branches of the other screens.
