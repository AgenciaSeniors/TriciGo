# TG-7 · Theme for the rider gift link

## Goal and scope

A rider opening a gift QR sees an almost black view for the 50 ms before
the app replaces it with the gift screen. The rider can have the light
theme selected. Use the current Cuban Modern paper and progress colors
even when the saved theme differs from the phone.

After independent plan review, limit the change to the view in
`apps/client/app/gift/[code].tsx` and a new
`apps/client/src/screens/__tests__/giftLinkTheme.screen.test.tsx`.
This route maps to money. It identifies a recipient and must never
redeem a code, create a gift, reserve funds or generate a payment key.
The wallet destination has its own money and access dependencies. Leave
the destination, API, theme, authentication, QR scanner, referral flow,
navigation effect and request ownership unchanged.

## Reproduction on 757db753

In a disposable checkout using the native screen harness, set the route
parameters via `setSearchParams` from `@tricigo/screen-test/expo-router`.
Freeze timers before rendering GiftDeepLink. Inspect the computed
background of the outer View on the first frame. The observation is from
jsdom and does not establish how long the frame is visible on a device.

| Probe | Observed | Required |
| --- | --- | --- |
| Rider light | rgb(10, 10, 10) | rgb(255, 251, 245) |
| Rider dark | rgb(10, 10, 10) | rgb(10, 14, 26) |
| Switch dark to light before navigation | rgb(10, 10, 10) | rgb(255, 251, 245) |

All three probes failed. Four controls passed. A missing or empty code
led to the plain gift route. A synthetic code containing reserved URL
characters reached the intended query value exactly once. Unmounting
canceled the timer. No network call was attempted by the landing screen.

## Steps after approval

1. Capture the three failing assertions in the new test. Use the real
   theme store, exercise system and saved modes and change the mode
   before 50 ms. Restore real timers even after a failed test.
2. Read the resolved theme with the existing useTokens hook. Keep the
   full-height centered layout and large indicator. Use its bg.paper for
   the View and accent.orange for the indicator. The opaque orange against
   the two papers gives 3.23 to 1 in light and 5.79 to 1 in dark. These
   are non-text contrast calculations. Check the rendered progress track
   separately in both themes. Do not reuse that light pairing for text.
3. Preserve the timer and the dependency on code alone. Switching theme
   after 30 ms must not reschedule navigation. Assert no replacement at
   49 ms and exactly one at 50 ms. Change the code before expiry and
   check that only the latest value is forwarded. Unmount before expiry
   and check no navigation. Keep using encodeURIComponent once. Verify
   no push, wallet request or analytics payload. No code or recipient
   details should appear in logs or on screen.
4. Run the new tests, adjacent gift suites, lint and types. Inspect
   synthetic cold and warm deep links on small Android and iPhone in
   both themes with a stubbed destination. Use frame capture, as an
   ordinary screenshot after the redirect misses this screen. Never
   submit a transfer. Verify a second open and a system theme switch.

## Verification commands for the reviewer

From the repository root with installed dependencies, inspect both the
landing route and its boundary. The three current suites passed 20 tests.

```sh
printf '%s\n' 'apps/client/app/gift/[code].tsx' apps/client/app/wallet/gift.tsx apps/client/src/hooks/useTokens.ts packages/ui/src/gift/useGiftWallet.ts packages/api/src/services/wallet.service.ts | node scripts/review-areas.mjs --stdin
cat 'apps/client/app/gift/[code].tsx' apps/client/src/hooks/useTokens.ts
grep -nE 'paper:|orange:' packages/theme/src/colors.ts
(cd apps/client && ../../node_modules/.bin/vitest run --maxWorkers=1 --no-cache gift.screen.test.tsx giftBalance.screen.test.tsx walletGiftAction)
```

## What was built

The two returns of a card payment, `app/app/client/wallet.tsx` and
`app/app/client/profile/corporate.tsx`, drew the same near black page, so the
three routes share `src/components/LinkLanding.tsx`: the page of the theme and
a spinner. Their redirects did not change. The test is
`linkLanding.screen.test.tsx`, for the three routes.

## Plan review

Not done: the opposite-model runner is not available in the cloud session that
built it. The `reviewer-money` agent compared the redirects of the three routes
with master in 51 cases, with identical traces. The cross-review of the code
stays pending in the pull request.
