# TG-161: the "Location accuracy" dialog shows at most once per session

Date: 2026-12-14. Ticket: TG-161. App: driver (Android). Plan review: `cross-plan-tricigo`, areas `dispatch`.

## Goal

On Android, with Google's "Location accuracy" (the network provider) off and device location on, the system dialog
"For a better experience, your device will need to use Location Accuracy" shows at most once per app session. If the
driver refuses it, the app keeps going with what it can get (GPS only) and does not ask again by itself. To turn it on
later, the "No vas a recibir viajes" notice offers a button the driver taps.

## Evidence

- Seen on 2026-12-13 on an Android emulator with the network provider off: on app start and on «Conectarme», Android
  shows the dialog; «No, gracias» brings it back at once, again and again. Only «Activar» gets out. The log has
  `[current-position] getCurrentPositionAsync failed` lines back to back.
- `expo-location` 55.1.8 (`node_modules/expo-location`):
  - `android/.../records/LocationArguments.kt:24`: `mayShowUserSettingsDialog: Boolean = true` by default.
  - `LocationModule.kt`: `getCurrentPositionAsync` (~line 400) and `watchPositionImplAsync` (~line 176), when the
    network provider is off and `mayShowUserSettingsDialog` is true, call `resolveUserSettingsForRequest` →
    `startResolutionForResult` (the dialog). Refused, the promise rejects with `LocationSettingsUnsatisfiedException`
    (lines 189, 233, 417), a `CodedException` whose JS `code` is `ERR_LOCATION_SETTINGS_UNSATISFIED`. With
    `false` they go straight to `requestSingleLocation` / `requestContinuousUpdates`, which use GPS.
  - `startLocationUpdatesAsync` (background task) does not go through that dialog.
  - `enableNetworkProviderAsync()` and `getProviderStatusAsync().networkAvailable` exist (`build/Location.d.ts`).
- Driver calls on `origin/master` that leave the default (all four can open the dialog):

| Call | Where | When |
|---|---|---|
| `getCurrentPositionAsync({ accuracy: Low })` | `apps/driver/app/_layout.tsx:198` | app start |
| `getCurrentPositionAsync({ accuracy: Balanced })` | `apps/driver/src/services/currentPosition.ts:116` | `acquirePosition`, 3 attempts; TG-77 calls it again every 20 s while there is no position |
| `watchPositionAsync({ accuracy: BestForNavigation, … })` | `apps/driver/src/hooks/useDriverLocation.ts:789` | going online, and on every `activeRideId` change |
| `getCurrentPositionAsync({ accuracy: Balanced })` | `apps/driver/src/tasks/rideOfferLaunchTask.ts:105` | offer launch task, when there is no last known fix |

## Design

1. **One gate for automatic calls.** New `apps/driver/src/services/locationSettingsDialog.ts` with module state (it
   lives as long as the JS process, that is, the app session):
   - `takeSettingsDialogTurn(): boolean`: true the first time in the session, false after.
   - `settingsDialogRefused(err: unknown): boolean`: true when `err.code === 'ERR_LOCATION_SETTINGS_UNSATISFIED'`.
   - `__resetSettingsDialogForTests()`.
   The four calls pass `mayShowUserSettingsDialog: takeSettingsDialogTurn()`. The first automatic call of the
   session, whichever it is, may show the dialog; every later one passes `false`. iOS ignores the option (Android-only
   in expo-location), so iOS behaviour does not change.
2. **`acquirePosition`**: a call refused by settings (`settingsDialogRefused`) is retried at once in the same attempt
   with `false` (GPS only), instead of burning the attempt and the 2 s pause. TG-77's 20 s cycles never ask (the turn
   is gone after the first call).
3. **Watcher (`useDriverLocation`)**: if `watchPositionAsync` rejects with `settingsDialogRefused`, it is called again
   at once with `mayShowUserSettingsDialog: false` and the same options and callback (the callback is extracted to a
   local `onLocation` so both calls share it). Any other error keeps today's `setError('location_error')`.
   - Race found by Codex when it read this code: `subscriptionRef.current = await Location.watchPositionAsync(...)`
     stores the subscription after the await. If the effect cleanup ran meanwhile (driver went offline, or
     `activeRideId` changed), the cleanup saw `null` and the late subscription is never removed. With a second call
     the window is longer. Fix: after each await, `if (cancelled) { sub.remove(); return; }` before storing it.
4. **On-demand button.** When the «No vas a recibir viajes» notice (`HomeBottomSheet.tsx` ~388, `locationMissing`,
   button «Reintentar» → `onRetryLocation`) is visible, on Android only, the screen reads
   `Location.getProviderStatusAsync()` once per time the notice appears. With `networkAvailable === false`, the notice
   adds «Activar precisión», which calls `Location.enableNetworkProviderAsync()` (the dialog, by the driver's tap; it
   does not use the automatic turn). Accepted, it runs the same retry as «Reintentar». Refused or failed, nothing else
   happens (no toast, no loop). On iOS, or with the network provider available, the notice stays as it is.
5. **Copy**: new keys in `packages/i18n/src/locales/{es,en,pt}/driver.json`, in tú: es «Activar precisión»,
   en «Turn on accuracy», pt «Ativar precisão», plus an a11y hint. `defaultValue` identical to `es`.

## Out of scope

Native config and Expo plugins, `locationBackgroundTask.ts`, what is sent to the server, dispatch, the requested
accuracies and intervals.

## Acceptance

1. Network provider off, one session: the first automatic call (any of the four) passes
   `mayShowUserSettingsDialog: true`; every later call of the four passes `false`.
2. Watcher refused by settings: `watchPositionAsync` is called again with `false`, and positions from that
   subscription are processed as before.
3. A subscription that resolves after the effect was cleaned up is removed and not stored.
4. TG-77's retries never ask for the dialog.
5. «Activar precisión» shows only on Android with `networkAvailable === false`; tapping it calls
   `enableNetworkProviderAsync` once, and on success retries the location like «Reintentar».
6. Driver `tsc` at 0; touched tests green; the new tests fail on `origin/master`.

## Tests

- `locationSettingsDialog.test.ts`: first turn true, then false; reset; `settingsDialogRefused` true only for the code.
- `currentPosition` tests: with the turn used, the three attempts pass `false`; a call refused by settings is retried
  in the same attempt with `false` and its fix is returned; other errors keep today's path.
- `useDriverLocation` (hook or driver home screen test): watcher refused by settings is started again with `false` and
  keeps receiving positions; a late subscription after cleanup is removed; a second TG-77 cycle does not ask.
- `HomeBottomSheet` / home location banner screen test (`homeLocationBanner.screen.test.tsx` exists): button shown
  and calling `enableNetworkProviderAsync` on Android with the network off; absent on iOS and with the network on.
- The `expo-location` stub of `packages/screen-test/src/stubs/expo-location.ts` gets `getProviderStatusAsync` and
  `enableNetworkProviderAsync` if missing.

## Risks

- A driver who refuses keeps GPS only: indoors it may take longer to get a fix. That is the case today too, minus the
  loop; the button lets them turn accuracy on.
- If the first automatic call is the background offer task (`rideOfferLaunchTask`), the dialog could be requested
  while the app is not in front. `startResolutionForResult` needs an activity; expo-location rejects when there is
  none, and the gate has then been used. Mitigation: the task always passes `false` and does not take the turn.
- Moving the callback to a local function must not change what it captures (`cancelled`, refs, `activeRideId`).

## Validation

- Unit and screen tests above; driver `tsc`; eslint on touched files; `pnpm check:i18n`.
- Red check: the new tests against `origin/master` code.
- On device (Eduardo, with the next native-free build or OTA when approved): emulator with Google location accuracy
  off, open the app, refuse once, go online: no second dialog; the notice shows «Activar precisión».

## Verification commands for the reviewer

```bash
grep -n "mayShowUserSettingsDialog" node_modules/expo-location/android/src/main/java/expo/modules/location/records/LocationArguments.kt
grep -n "LocationSettingsUnsatisfiedException\|resolveUserSettingsForRequest" node_modules/expo-location/android/src/main/java/expo/modules/location/LocationModule.kt
grep -n "enableNetworkProviderAsync\|getProviderStatusAsync" node_modules/expo-location/build/Location.d.ts
git grep -n "getCurrentPositionAsync(\|watchPositionAsync(" -- apps/driver ':!**/__tests__/**'
sed -n 780,800p apps/driver/src/hooks/useDriverLocation.ts
sed -n 980,995p apps/driver/src/hooks/useDriverLocation.ts
(cd apps/driver && node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/homeLocationBanner.screen.test.tsx --maxWorkers=1)
```
