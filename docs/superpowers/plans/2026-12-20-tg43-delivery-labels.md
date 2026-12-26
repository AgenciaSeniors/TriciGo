# TG-43 · R9-06 native delivery form labels

## Goal and scope

Extend the existing passenger delivery category suite in #1852 to check
English and Portuguese on the rendered delivery form. Update the automated
preflight table. Leave the application, catalogs, device log and backend
unchanged. This is independent of the device round.

## Acceptance

- Four standard vehicles and five package categories expose the same
  translated names as the text they show. Read the actual rider resources
  for each language without falling back to another language. Some Portuguese
  labels legitimately match Spanish.
- The recipient name field has the translated placeholder. Typing in it
  changes the recipient name in the local draft. Do not request a delivery.
- Retain all selection checks for R9-07 and the disabled report checks for
  R9-08. Validate the test against three disposable regressions. Replace
  only visible car or small-package text with Spanish while leaving accessible
  names translated, then replace the name placeholder separately.
- Real layout, screen reader output and devices still require manual checks.

## Verification commands for the reviewer

Run from the repository root with synthetic fixtures only.

```sh
(cd apps/client && ../../node_modules/.bin/vitest run --maxWorkers=1 deliveryCategory.screen bookDelivery.screen rideReportFallback.screen qaRound2Copy qaRound9)
(cd apps/client && ../../node_modules/.bin/tsc --noEmit --incremental false)
node_modules/.bin/eslint --config tools/lint-rules.config.mjs apps/client/src/screens/__tests__/deliveryCategory.screen.test.tsx
node scripts/check-i18n-parity.mjs
```
