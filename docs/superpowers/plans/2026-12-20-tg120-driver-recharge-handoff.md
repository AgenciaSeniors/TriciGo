# TG-120 · Opening the driver recharge form

[D25](https://edua56621636.atlassian.net/browse/TG-120?focusedCommentId=13327)
allows an offer to open driver recharge when a rider wants to clear a
driver balance restriction. Navigation alone must never move money.
This change tests the existing destination. The offer and native handoff
remain proposals pending independent plan review.

## Which route opens the form?

Run this from `apps/driver` with the workspace dependencies installed.

```sh
node <<'JS'
const { extractExpoPathFromURL } = require('expo-router/build/fork/extractPathFromURL');
const { existsSync } = require('node:fs');
const { scheme } = require('./app.json').expo;
for (const url of [
  scheme + '://wallet/recharge',
  'https://tricigo.com/app/driver/wallet',
  'https://tricigo.com/app/driver/wallet/recharge',
]) {
  const path = extractExpoPathFromURL([], url);
  console.log(url, path, existsSync('app/' + path + '.tsx'));
}
JS
```

At f563086c the installed Expo Router extracts these paths.

| Path | File found | Effect of that route |
| --- | --- | --- |
| `wallet/recharge` | Yes | The form also opened by the driver wallet button. |
| `app/driver/wallet` | Yes | Payment return bridge. Replaces the stack with the wallet tab and forwards an optional intent. |
| `app/driver/wallet/recharge` | No | No dedicated route file even though the HTTPS prefix matches the Android filter. |

The check covers path extraction and files. OS dispatch, route guards,
cold starts and back navigation still need device tests.

## Destination regression

Add `driverRechargeEntry.screen.test.tsx` to the driver screen suite.
Mount the form for an approved driver with financial eligibility set to
false. Use a fake backend and substitute the hosted checkout. Verify the
amount starts empty and payment is disabled. With no pending marker,
expect no payment lookup. With a recent driver marker, expect a single
read for that ID. A pending result keeps the marker and a completed
result clears it. No entry may start a checkout or create an intent.
Prove the tests catch accidental checkout preparation and a missing
lookup in separate disposable copies. Run both the new cases and the
existing recharge, currency and wallet suites.

## Proposed implementation after review

1. At the rider recharge decision point, explain that topping up here
   will not clear a driver restriction. Offer the driver option explicitly
   to a person who wants to resolve that restriction. Do not infer a
   suspension from the rider's balance. Preserve rider recharge and cancel.
2. On that choice alone, open the fixed `tricigo-driver://wallet/recharge`
   once. Pass no identity, amount, return address or intent. If opening
   fails, show how to reach recharge manually in the driver app. Never
   fall through to payment in the rider app. Keep cancellation inert.
3. Leave driver sign-in, active trip and profile guards authoritative.
   An approved driver with a financial restriction differs from a
   suspended profile. The latter normally routes to onboarding pending.
   A sign-in can land at the tabs. Offer manual instructions rather than
   promising automatic continuation. Keep each app's session separate.
4. Test both platforms installed and missing, warm and cold starts,
   canceled open, repeated taps, different signed-in users, active trip
   and blocked profile. Verify back navigation with no preceding route,
   since the form currently calls `router.back()`. Check all three
   languages. Confirm no payment, transfer or eligibility change on open.

Review the rider wallet, driver form, payment and wallet services for
money rules, the driver root layout and driver service for access and
dispatch, and scheme handling for native compatibility. Recheck other
wallet reservations before editing. No changes to #1575 wording, #1609
layout, commissions, limits or the pending D34 policy.
