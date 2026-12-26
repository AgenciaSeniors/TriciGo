# Background Location Declaration Form — TriciGo Conductor (Google Play)

> **Working draft for Android. Do not submit.** The driver app declares
> `ACCESS_BACKGROUND_LOCATION`. The additional behavior that depends on
> this optional permission is still unverified. See the
> [device checks for TG-110](../../../docs/superpowers/plans/2026-12-20-tg110-android-declaration.md#device-checks).

## 1. Policy compliance

Leave the compliance confirmation pending. Verify the release build on
Android, the need for this permission and the supporting evidence before
answering in Play Console.

## 2. App / feature purpose

Drivers go online to receive nearby offers. During an assigned ride,
location updates help the passenger follow the driver's approach and the
progress of the trip. A driver may switch to navigation or turn off the
screen while the shift continues.

## 3. Android foreground service and optional background permission

The app requests foreground location before the driver goes online. While
the app is visible it can start a location foreground service with a
notification. A running service can continue receiving updates when the
driver switches apps, even if the separate background permission was denied.
The installed Android location library checks foreground access for this
path and does not require an “Allow all the time” grant to start it.

A trip continuing with the app minimized demonstrates use of location
outside the visible screen. That observation alone cannot establish a
need for `ACCESS_BACKGROUND_LOCATION`. Test process recovery separately.
Only describe a recovery benefit if a controlled comparison on the
release build demonstrates it. If the comparison is inconclusive, keep
the declaration on hold for a permission review.

---

## 4. Prominent disclosure

> "Provide a screenshot of the prominent disclosure shown inside the app."

When the driver taps **Conectarme**, the app checks foreground location permission first. If background permission is missing and the driver has never answered the disclosure on this installation, an `Alert.alert` explains the background use while the driver is still offline. The Spanish copy comes from `packages/i18n/src/locales/es/driver.json`.

> **Mantenerte en línea en segundo plano**
>
> TriciGo Conductor usa tu ubicación en segundo plano mientras estás en línea, para que sigas recibiendo viajes y el pasajero pueda verte llegar en tiempo real aunque la app esté minimizada o la pantalla apagada. Con la opción «Todo el tiempo», tu conexión también puede restablecerse sola si el sistema cierra la app.
>
> [Más tarde] [Permitir]

**Permitir** opens the Android background permission flow. **Más tarde**
skips that request. The app records the choice for this installation and
can proceed with the online request even if the driver declines background
access. Accepting a ride does not trigger another request.

**Screenshot pending.** On the Android release build, capture the full
disclosure while the driver is still offline. Compare the text shown on
the device with the quote above before using the screenshot.

---

## 5. Video walkthrough

> "Upload a ≤30 second video demonstrating the prominent disclosure, the system prompt, and the feature in action."

**Recording pending.** Use an authorized QA account and a fresh Spanish
installation on a real device. Grant foreground access first and leave
background access unset. Keep personal information out of the recording.

| Time | Scene |
|---|---|
| 0:00 - 0:05 | On the offline home screen, tap Conectarme. |
| 0:05 - 0:12 | Show the disclosure before tapping Permitir. |
| 0:12 - 0:19 | Show the Android permission flow and return to the app. |
| 0:19 - 0:28 | Show the verified feature using a simulated ride. Record only behavior reproduced on this build. |

Keep the control run with background access denied alongside the recording.
A foreground service notification or moving marker alone cannot explain
why the app needs the optional permission.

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

- **Online, waiting for offers.** The location task refreshes the driver's availability with a heartbeat. Without an assigned ride it returns before sending ride points.
- **Assigned ride.** While the app is active, the foreground watcher handles ride updates. When it is in the background, the task sends ride points for the assigned ride and can buffer them if delivery fails.
- **After a ride.** If the driver remains online, the task returns to waiting mode.
- **Off shift or signed out.** The app requests a stop when the driver goes offline. The task also stops when it confirms there is no active session.

## 8. Privacy policy URL

`https://tricigo.com/privacy`

Verify the current published policy and Android data disclosures against
the release build before submission. Record any discrepancy for review.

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
