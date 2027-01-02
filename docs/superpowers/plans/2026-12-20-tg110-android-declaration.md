# TG-110 · D04 · Android location declaration

## Scope

Correct the local Google Play declaration draft after #1499. Document
what the current build requests, what the running Android service does
and which claims still require device evidence. Keep the app, Android
manifest, disclosure strings, reviewer account, store listings, permissions
and external submission unchanged.

## Verification plan

Compare the Spanish disclosure with the shipped locale. Inspect the two
service modes and the installed Android implementation. Check foreground
access, accepting or declining the separate permission, deactivation and
session loss. Recheck that the draft makes no unconditional claim about
losing access when the UI is minimized. Leave the incremental need for
background permission unresolved until a supported device can show it.

## Evidence on 757db753

- `apps/driver/src/hooks/useDriverLocation.ts` offers the separate Android
  permission on manual connect. Once the app is active and the driver is
  online, `canStartFgs` checks visibility and current state. The hook can
  request tracking after the additional permission is declined.
- `apps/driver/src/services/locationBackgroundTask.ts` configures a location
  foreground service with a notification for both waiting and ride modes.
  The task refreshes availability while waiting and returns before recording
  any ride points when it has no ride ID. During an assigned ride, the
  active watcher and background task handle different app states.
- In `expo-location` 55.1.8, Android's `startLocationUpdatesAsync` checks
  foreground access and rejects a foreground service start from a hidden
  app. It checks the background grant only for starts without the foreground
  service option. This distinction between starting and continuing a
  service matters when interpreting an app switch.
- Local checks cannot establish whether an Android release recovers
  automatically after process loss. The disclosure quoted in the draft
  comes verbatim from the Spanish locale. Its recovery claim needs separate
  verification. Hold submission if the comparison does not support it.

## Verification commands

```sh
node -p 'require("expo-location/package.json").version'
rg -n 'recordBackgroundLocationChoice|setDriverAvailability|canStartFgs' apps/driver/src/hooks/useDriverLocation.ts
rg -n 'foregroundService|if \(!ctx.rideId\)|sendHeartbeat|recordRideLocation' apps/driver/src/services/locationBackgroundTask.ts
rg 'shouldUseForegroundService|AppForegroundedSingleton.isForegrounded' node_modules/expo-location/android/src/main/java/expo/modules/location/LocationModule.kt
(cd apps/driver && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 locationOnConnect.test locationUnmount.test locationBackgroundTask.test)
```

The existing three suites passed 60 tests before and after the draft edit.
They cover simulated grant and denial, deferral, dismissal, interruption,
session loss and stopping a shift. Six of seven temporary copy checks failed
before the change. All seven passed afterward. They checked the optional
grant, removal of automatic interruption claims, visible service startup,
the waiting and ride distinction, evidence before submission, exact Spanish
disclosure text and removal of an unsupported compliance confirmation.

## Device checks

Pending on a real Android phone with a release build and authorized QA
accounts. Keep all observations and recordings free of personal data.

1. Record the build, Android version, model, power settings and permission
   state. On fresh installs compare background permission denied and
   granted. Keep foreground location enabled, the network and route fixed.
   Check disclosure order, dismissing the alert and leaving the Activity
   while it is open. Confirm the next connect attempt remains usable.
2. In each arm go online with the app visible. Observe the notification
   and waiting state. Switch apps, lock the screen, return and record
   availability. Repeat on a simulated assigned ride with observable
   movement. Record the observed passenger marker and timestamps.
3. Compare process loss separately from minimizing, screen lock, removal
   from recents and a manual force stop. Record whether recovery happens
   without reopening the app. Avoid attributing recovery to the permission
   unless the two runs distinguish it reliably.
4. Finish the ride, check waiting mode, then go offline. Verify tracking
   stops. Repeat after signing out. Review the observed behavior against
   the disclosure and declaration before recording any submission video.
   If evidence is insufficient, leave the permission question open for
   product and Android review. No store submission is part of this task.
