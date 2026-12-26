# App Store Review Notes: TriciGo Conductor (driver)

> Checked against the code of `master` on 2026-12-23. The text to paste is written in English for the reviewer.

## 1. Sign-in fields

App Store Connect → TriciGo Conductor → the version → **App Review Information**.

- **User name:** `+5355550101`
- **Password:** the value of the `DEMO_OTP_CODE` secret. Type it in the console, never in this repository.

There is no email account for the reviewer.

## 2. Text to paste in **Notes**

App Store Connect accepts up to 4000 bytes. `packages/utils/src/__tests__/reviewNotes.test.ts` fails if this block is longer, or if it quotes a button the app does not have.

```text
SIGN IN
Type 55550101 after +53 and tap "Enviar código". No SMS is sent to this number: enter the 6-digit code from the password field. The account is an approved driver with past trips and balance.
The app starts in Spanish. For English: "Perfil", "Configuración", "Idioma".

HOW TO TEST
1. Allow location while using the app and tap "Conectarme" ("Go online").
2. The app explains why it uses location in the background, before the iOS prompt. The driver goes online with either answer.
3. To stop, tap "Desconectar" ("Go offline").
Trip offers arrive only when the phone is in Cuba, and this demo account only gets them from our test riders, so none will arrive during the review. Past trips are in "Mis viajes" ("My trips").

BACKGROUND LOCATION
Used while the driver is online, and never while offline:
- Waiting for trips: about one update a minute, so the driver stays available for nearby trips with the app minimized or the screen off.
- During a trip: every few seconds, so the rider can see the car arrive and follow the trip.
iOS shows its blue location indicator. When the trip ends it goes back to waiting mode, and it stops when the driver goes offline or signs out. Location is not used for advertising.
The notice says: "TriciGo Driver uses your location in the background while you are online, so you keep receiving rides and the rider can watch you arrive in real time even when the app is minimized or the screen is off. With the “Allow all the time” option, your connection can also come back by itself if the system closes the app."

PAYMENTS (3.1.3(e))
TriciCoin in this app is prepaid balance that pays TriciGo's commission on each trip, a real-world service. It unlocks no digital content or feature, so it does not use in-app purchase. It cannot be withdrawn.
Top-ups are paid by card on a page of NETOPIA Payments, a payment processor in Romania, opened in the in-app browser.
PAYMENTS ARE LIVE: a card would be charged. Please do not complete one. The account already has balance.

GIFTS (3.2.1(vii))
"Regalar" ("Gift") sends part of the balance to another TriciGo user. It is optional, the receiver gets 100%, and it cannot be withdrawn.

ACCOUNT DELETION (5.1.1(v))
"Perfil", "Configuración", "Eliminar cuenta". It is immediate and cannot be undone. Documents are deleted, the balance is lost and trips stay without the person's identity. The app refuses, and says why, while there is a trip in progress, an open report or dispute, a debt or an unfinished payment. Without the app: https://tricigo.com/account/delete
Please do not delete this demo account.

USER CONTENT (1.2)
Chat in text, only during a trip, and ratings when it ends. No public feed. In the chat, "Reportar pasajero" and "Bloquear pasajero". A review can be reported in "Mis reseñas". Our team can hide a review and block an account.

TRACKING
No tracking across other companies' apps or websites, no advertising SDK, no IDFA, so there is no tracking prompt.

SUPPORT
conductores@tricigo.com
```

## 3. Before sending

- [ ] Sign in once with the demo account and check that the driver is offline and approved.
- [ ] A reviewer outside Cuba cannot see a trip. Attach a screen recording of a complete trip in **App Review Information → Attachment**, with the location notice and the app in the background.
- [ ] The code of `DEMO_OTP_CODE` in the console is the current one.

## 4. Where each statement comes from

Not to be pasted.

| Statement | Source |
|---|---|
| Fixed code, no SMS | `supabase/functions/_shared/demo-otp.ts` |
| Starts in Spanish | `apps/driver/src/lib/i18nStartup.ts` |
| Notice when going online | `showBackgroundLocationDisclosure` in `apps/driver/src/hooks/useDriverLocation.ts` |
| Waiting and trip modes, blue indicator | `updateOptionsForMode` in `apps/driver/src/services/locationBackgroundTask.ts` |
| Stops offline and on sign-out | `stopBgLocationTracking`, same file |
| Offers only in Cuba and only from test riders | 00526 and 00685 |
| Card payments are live | `netopia_*` in `platform_config` (read on 2026-12-23), `supabase/functions/create-netopia-payment-intent/` |
| Balance pays the commission, no cash-out | 00273, 00300 |
| Deletion, documents and refusals | `supabase/functions/delete-account/`, `_shared/account-storage-cleanup.ts`, 00657 |
| Report and block | `apps/driver/app/chat/[rideId].tsx`, `apps/driver/app/profile/reviews.tsx` |
| No tracking | `apps/driver/PrivacyInfo.xcprivacy`, `sendDefaultPii: false` in `apps/driver/src/lib/sentry.ts` |

Guidelines: 3.1.3(e) goods and services outside of the app, 3.2.1(vii) gifts between individuals, 5.1.1(v) account deletion, 1.2 user-generated content. The old notes cited 3.1.5 for gifts, which today is about cryptocurrencies.

Technical contact: edua56621636@gmail.com
