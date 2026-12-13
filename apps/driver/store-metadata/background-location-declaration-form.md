# Background Location Declaration Form — TriciGo Conductor (Google Play)

> Draft pre-rellenado para pegar en **Play Console → App content → Sensitive app permissions → Location permissions → Background location**. Required for every AAB submission that requests `ACCESS_BACKGROUND_LOCATION` (declared in `apps/driver/app.json` Android permissions).
>
> Without this declaration approved, Google Play blocks the production rollout regardless of the build's technical quality. Approval typically takes 24-72h after a complete submission.

---

## 1. Policy compliance

> "Do you confirm your app complies with Google Play's Location permissions policy?"

**Yes.** TriciGo Conductor requests `ACCESS_BACKGROUND_LOCATION` for nearby ride offers while the driver is online and for tracking assigned rides, with prominent in-app disclosure shown before the system prompt, foreground permission requested first, and background usage scoped to the period the driver is online, including waiting for offers and tracking an active ride.

---

## 2. App / feature purpose

> "Describe the feature for which your app uses background location."

**Nearby ride offers while online and live tracking for assigned ride passengers.**

TriciGo Conductor is the driver-side app of the TriciGo ride-hailing platform (Cuba). While online without an assigned ride, the app maintains location tracking so the driver can receive nearby ride offers. When a ride ends, tracking returns to this waiting mode; it stops when the driver goes offline. When a driver accepts a ride request and is en route to the passenger pickup point (or driving with the passenger to their destination), the passenger's app shows the driver's marker moving in real time on the map. This feature is essential to:

1. **Passenger safety:** passengers see their assigned driver approaching and can confirm vehicle/identity match before getting in.
2. **ETA accuracy:** the app recomputes ETA in real time as the driver moves, reducing pickup mismatches.
3. **Trip integrity:** if a driver deviates from the route, both the passenger and TriciGo support can detect it. Used in dispute resolution.

Without background location access, the marker stops updating the moment the driver minimizes the TriciGo Conductor app to take a phone call, check WhatsApp, switch to a navigation app, or turn the screen off — which is the realistic usage pattern of a Cuban professional driver.

---

## 3. Why foreground-only (when-in-use) is not enough

We considered using only `ACCESS_FINE_LOCATION` with foreground permission, which would avoid this declaration entirely. We rejected that approach because:

- Drivers in Cuba routinely answer phone calls, switch apps for navigation (Google Maps / Maps.me), respond to passenger WhatsApp messages, and operate the app with the screen off (battery saving while waiting at lights or in queues).
- While waiting online, foreground-only access would interrupt location tracking when the driver switches apps or turns the screen off, affecting nearby ride offers.
- During an assigned ride, every such app switch would freeze the passenger's view of the driver marker, eroding the trust that ride-hailing requires.
- Equivalent ride-hailing apps approved by Google Play (Uber Driver, Lyft Driver, DiDi Driver, Cabify Driver) all use background location for the same reason.

---

## 4. Prominent disclosure

> "Provide a screenshot of the prominent disclosure shown inside the app."

When the driver taps **Conectarme**, the app checks foreground location permission first. If background permission is missing and the driver has never answered the disclosure on this installation, an `Alert.alert` explains the background use while the driver is still offline. The Spanish copy comes from `packages/i18n/src/locales/es/driver.json`.

> **Mantenerte en línea en segundo plano**
>
> TriciGo Conductor usa tu ubicación en segundo plano mientras estás en línea, para que sigas recibiendo viajes y el pasajero pueda verte llegar en tiempo real aunque la app esté minimizada o la pantalla apagada. Con la opción «Todo el tiempo», tu conexión también puede restablecerse sola si el sistema cierra la app.
>
> [Más tarde] [Permitir]

Tapping **Permitir** opens the Android permission flow through `Location.requestBackgroundPermissionsAsync()`. The driver goes online after the system responds, whether permission was granted or denied. Tapping **Más tarde** goes online without opening the system flow. Both choices save the disclosure decision for this installation. Accepting a ride does not trigger another request.

**Screenshot pending.** Capture the disclosure in the Android dev client while the driver is still offline and save it to `apps/driver/store-metadata/screenshots/06-bg-location-disclosure.png` before submission.

---

## 5. Video walkthrough

> "Upload a ≤30 second video demonstrating the prominent disclosure, the system prompt, and the feature in action."

**Recording pending.** Use a fresh installation in Spanish with foreground permission granted and background permission unset.

| Time | Scene |
|---|---|
| 0:00 - 0:05 | On the offline home screen, tap Conectarme. |
| 0:05 - 0:12 | Show the full disclosure before the driver goes online. Tap Permitir. |
| 0:12 - 0:19 | Show the Android permission screen and grant Todo el tiempo. Return to the app and show that the driver is now online. |
| 0:19 - 0:30 | Accept a test ride, put the driver app in the background, and show the marker continuing to update on the passenger device. |

**Production notes:**

- Record in Spanish locale (system + app set to es).
- Use a real Android device (preferably Redmi 9A or equivalent Cuba-typical hardware) to keep the demo realistic.
- Screen recorder: built-in Android 11+ or `scrcpy` desktop.
- Trim with `ffmpeg -ss start -to end -c copy out.mp4`.
- Format: 1080p MP4 H.264, < 100 MB.
- Hosting: YouTube **unlisted** (paste link into the Play Console form). Apple App Store doesn't need a video — only Google requires this.

---

## 6. Test account for reviewer

The Play Console reviewer needs to verify the disclosure flow themselves. Provide the same demo credentials documented in `apps/driver/store-metadata/app-store-review-notes.md`:

- Phone: `+5355550101`
- OTP code: the value of the `DEMO_OTP_CODE` secret, typed in the console (demo number — no real SMS sent; never write it in this repo)

The reviewer account is pre-onboarded as an approved driver, currently offline, with one example completed ride in earnings history. On a fresh installation the reviewer can see the disclosure by tapping Conectarme, as described in section 4.

---

## 7. Background usage scope

> "When does your app use background location?"

- **While the driver is online without a ride:** location tracking stays in waiting mode to support nearby ride offers (`mode: 'online'`, `rideId: null`).
- **During an assigned ride:** location tracking supports passenger tracking (`mode: 'ride'`).
- **When the ride completes:** tracking returns to waiting mode while the driver remains online.
- **When the driver toggles offline:** background location tracking stops (the `isOnline` flag in the effect dependency).
- **Not used** for ads, analytics, profile building, geofencing, behavioral targeting, advertising IDs, or purposes unrelated to driver availability and assigned rides. Validated in `apps/driver/PrivacyInfo.xcprivacy`: location is collected for `AppFunctionality` and `Analytics` purposes only, `NSPrivacyTracking = false`, no `NSPrivacyTrackingDomains`.

---

## 8. Privacy policy URL

`https://tricigo.com/privacy` — includes a dedicated section on driver-side location usage, retention, and the rider's complementary visibility.

---

## 9. Pre-submit checklist

- [ ] Record the 25-28s video per the storyboard in §5.
- [ ] Upload to YouTube unlisted; paste link into the Play Console form.
- [ ] Capture the disclosure screenshot and save as `apps/driver/store-metadata/screenshots/06-bg-location-disclosure.png`.
- [ ] Verify the demo phone `+5355550101` has OTP override active in the backend (`send-sms-otp` DEV bypass) before submission.
- [ ] Submit the form. Google email response typically arrives within 24-72h.
- [ ] If rejected, the email lists the specific issue. Most common reasons:
   - Video shows the system prompt **before** the disclosure (we explicitly avoid this — but record carefully).
   - Disclosure missing one of the required keywords (location / background / feature name).
   - Privacy policy URL does not specifically mention background location.
   - Disclosure shown only after the user navigates into Settings instead of in the main flow.

---

## 10. References

- [Google Play User Data Policy — Location](https://support.google.com/googleplay/android-developer/answer/9799150) — original policy.
- [Background Location best practices](https://developer.android.com/training/location/permissions) — Android dev docs.
- `apps/driver/src/hooks/useDriverLocation.ts` (search "BUG-Store-Readiness-Driver" / "W8") — implementation source of truth.
- `docs/STORE_READINESS_DRIVER.md` §2 (BD4) and §5 (W8) — audit references.
