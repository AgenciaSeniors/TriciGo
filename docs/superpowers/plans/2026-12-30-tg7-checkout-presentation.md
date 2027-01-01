# TG-7 · Mobile checkout amount and retry contrast

## Scope and risk

Keep the encrypted-connection label, amount and retry action legible in both mobile
apps. The two copies of `src/components/NetopiaCheckout.tsx` are in the money
review area. The product owner explicitly deferred plan review for these two
presentation defects. Independent review of the code is still pending. Only edit
the mirrored styles and their tests. No native, payment, account selection,
WebView, retry logic, permissions, proxy, navigation, hook or translation changes.

The rider wallet and rider corporate screen use the default USD formatter.
Driver recharge supplies `formatUSDWithCode`. Preserve both, including cents,
grouping and currency. The routes import payment and wallet or corporate services.
The checkout imports paymentService and each app's webview-proxy. Leave all of
them untouched. Never open a checkout or submit a payment in a presentation test.

## Procedure

1. Assert both style contracts before changing them. Check contrast of the actual
   retry label and action fill at 4.5:1 or higher. Check the encrypted-connection
   label and amount can move to separate rows. Capture the baseline before edits.
2. Let both groups wrap and bound them to the available width. Keep all digits
   visible, including for the longer driver formatter. Preserve a single row where
   both fit. Never shrink accessibility text or introduce an ellipsis. Use existing
   high-contrast dark ink on Go Orange.
3. Run the actual presentation fragments with synthetic amounts, including
   missing and zero. At 320 and 360 dp, test ES, EN and PT at 100%, 130% and
   200% text. Compare 25 USD and longer amounts with cents. Check text bounds
   within the chip and the header, including currency, in both apps.
4. Verify mirrored files, the two suites, types, lint and the combination with
   #2163. Coordinate with its owner on any overlap. Never replace its changes.
5. Require the money checklist and independent review before integrating. On
   Android and iOS, check the full checkout with larger text, screen readers,
   the amount, close target and room for web content in the smallest supported
   viewport. Verify failure presentation and dismissal. Isolated browser
   measurements cannot establish native behavior.

## Verification commands for the reviewer

Run from the repository root. The existing language tests cover only the loading
overlay. Presentation tests do not exercise the payment provider.

```sh
node scripts/check-netopia-checkout-sync.mjs
node scripts/check-i18n-parity.mjs
for app in client driver; do
  (cd apps/$app && ../../node_modules/.bin/vitest run --maxWorkers=1 checkoutLanguage.screen checkoutPresentation)
done
printf '%s\n' apps/client/src/components/NetopiaCheckout.tsx apps/driver/src/components/NetopiaCheckout.tsx | node scripts/review-areas.mjs --stdin
git diff 21da320ab...92c037bfb -- apps/client/src/components/NetopiaCheckout.tsx
git merge-tree --write-tree --name-only HEAD 92c037bfb
```

The last command exits 1 on the base 21da320ab. The only conflicting path is
`apps/client/app/(tabs)/wallet.tsx` and belongs to the other PR. The checkout
styles are identical between those two revisions. Recheck if either head moves.

## Verification on 21da320ab and the presentation patch

Both new cases failed in both apps before the change. They mount the modal using
a local simulated loading error, with no real proxy, browser or network. The amount
had no wrapping boundary and Retry measured 3.33:1. With the patch, both apps
passed their checkout presentation, language and currency suites (25 tests).
Type checks, focused lint, locale parity and checkout copy parity passed.

An offline Chromium measurement used the trust strip and retry JSX, the actual
styles and both USD formatters, Inter fonts, React Native Web and fixed-size icon
stand-ins. For 25 USD the amount crossed the physical viewport in 10/18 cases
at 320, 8/18 at 360 and 5/18 at 430. With the patch the count was zero at each
width. The wider matrix included both apps, three languages and font sizes, all
three widths, 25, 9,999.75 and 10,000 USD, zero and a missing value. In all 270
cases the connection label and the displayed amount fit within the strip, and
the chip remained absent for zero and missing amounts. Retry measured 5.68:1.
These checks do not cover native layout, the provider page or payment behavior.
