# App Store Review Notes: TriciGo (rider)

> Checked against the code of `master` on 2026-12-23. The text to paste is written in English for the reviewer.

## 1. Sign-in fields

App Store Connect → TriciGo → the version → **App Review Information**.

- **User name:** `+5355550100`
- **Password:** the value of the `DEMO_OTP_CODE` secret. Type it in the console, never in this repository.

There is no email account for the reviewer.

## 2. Text to paste in **Notes**

App Store Connect accepts up to 4000 bytes. `packages/utils/src/__tests__/reviewNotes.test.ts` fails if this block is longer, or if it quotes a button the app does not have.

```text
SIGN IN
Type 55550100 after +53 and tap "Send code". No SMS is sent to this number: enter the 6-digit code from the password field. The account has balance and past rides.
The app follows the phone's language (English, Spanish or Portuguese).

HOW TO TEST A RIDE
TriciGo works only in Cuba. From another country, set both points by hand:
1. Tap "Search an address or place…" and choose Hotel Nacional as the destination.
2. Change the pickup to El Capitolio. If the pickup stays outside Cuba, the app says "Outside the service area" and gives no price.
3. Choose a vehicle, see the price before ordering, choose cash and tap "Request ride".
4. The app looks for a driver. This demo account never reaches real drivers, so nobody will accept. Tap "Cancel ride". It is free while searching.
Finished rides are in "My rides".

PAYMENTS (3.1.3(e))
TriciCoin is prepaid credit for rides with a driver, a service consumed outside the app. It unlocks no digital content or feature, so it does not use in-app purchase. The top-up screen says: "The balance can only be used for physical rides. It doesn't unlock digital content or premium features in the app."
Top-ups are paid by card on a page of NETOPIA Payments, a payment processor in Romania, opened in the in-app browser.
PAYMENTS ARE LIVE: a card would be charged. Please do not complete one. The account already has balance, and rides can be paid in cash.
The balance cannot be withdrawn or refunded as cash.

GIFTS (3.2.1(vii))
"Gift" sends part of the balance to another TriciGo user. It is optional, the receiver gets 100%, and it can only be spent on the service. It cannot be withdrawn.

LOCATION
Used only while the app is in use: to set the pickup, show nearby vehicles and follow the ride. This app does not use location in the background.

ACCOUNT DELETION (5.1.1(v))
"Profile", "Settings", "Delete account". It is immediate and cannot be undone. The remaining balance is lost and the ride history stays without the person's identity. The app refuses, and says why, while there is a ride in progress or scheduled, an open report or dispute, a debt or an unfinished payment. Without the app: https://tricigo.com/account/delete
Please do not delete this demo account.

USER CONTENT (1.2)
Rider and driver can chat only during their ride, in text. They can rate each other when it ends. There is no public feed.
In the chat, "Report driver" sends the ride to our team and "Block driver" stops the two from being matched again. Blocked people are in "Settings", "Blocked users". Our team can hide a review and block an account.

TRACKING
The app does not track people across other companies' apps or websites, has no advertising SDK and does not read the IDFA, so it shows no tracking prompt. Product analytics (PostHog) and crash reports (Sentry) are for TriciGo only.

SUPPORT
soporte@tricigo.com
```

## 3. Before sending

- [ ] Sign in once with the demo account on a phone set to English.
- [ ] A reviewer outside Cuba cannot see a ride with a driver. Attach a screen recording of a complete ride in **App Review Information → Attachment**.
- [ ] The code of `DEMO_OTP_CODE` in the console is the current one.

## 4. Where each statement comes from

Not to be pasted.

| Statement | Source |
|---|---|
| Fixed code, no SMS | `supabase/functions/_shared/demo-otp.ts` |
| Language of the phone | `apps/client/src/lib/i18nStartup.ts` |
| Only in Cuba | `outOfArea` in `apps/client/app/(tabs)/index.tsx` |
| The demo account never reaches real drivers | `supabase/migrations/00685_*.sql` |
| Card payments are live, 20 to 500 USD | `netopia_*` in `platform_config` (read on 2026-12-23), `supabase/functions/create-netopia-payment-intent/` |
| No refund, also on account closure | `apps/web/src/app/refunds/page.tsx`, `delete_account_desc` in `common.json` |
| Gift | `send_gift`, `apps/client/app/wallet/gift.tsx` |
| Location only in use | `apps/client/app.json` has no `location` in `UIBackgroundModes` |
| Deletion and its refusals | `supabase/functions/delete-account/`, 00657 |
| Report and block | `apps/client/app/chat/[rideId].tsx`, `apps/client/app/profile/blocked-users.tsx` |
| No tracking | `apps/client/PrivacyInfo.xcprivacy`, `autocapture={false}` in `app-providers.tsx`, `sendDefaultPii: false` in `sentry.ts` |

Guidelines: 3.1.3(e) goods and services outside of the app, 3.2.1(vii) gifts between individuals, 5.1.1(v) account deletion, 1.2 user-generated content. The old notes cited 3.1.5 for gifts, which today is about cryptocurrencies.

Technical contact: edua56621636@gmail.com
