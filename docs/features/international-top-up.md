# International rider wallet top-ups

The public web route `/recargar` uses `diaspora_recharge_enabled` (00463).
While the flag loads, the page waits. If unavailable, it hides the form.
An enabled form does not guarantee card availability in the payer’s country.
The account receiving the top-up belongs to the rider identified by the
Cuban phone number. The receipt goes to the payer’s email.

## Before payment

- The page queries `resolve-recharge-recipient`. A failed lookup and a
  successful lookup with no match have different messages. The payer
  checks the displayed name before proceeding.
- The customer limits in `packages/utils/src/currency.ts` are 20–500 USD.
  The fee is 3%, with a minimum of 0.50 USD. It increases the charge. The
  estimated TriciCoin credit uses the requested amount and the displayed
  exchange rate. A 50 USD request costs 51.50 USD at these settings.
- The configured provider determines which recharge intent function runs.
  NETOPIA or Stripe hosts card entry. Only the server writes payment
  intents (00639).

## Returning from the provider

`useRechargeResult` reads the result for the intent through `paymentService`
(00736). A redirect alone never establishes a credit. A preliminary decline
can be followed by a successful payment. Keep the pending guidance distinct
from a final decline. `RechargePending` supplies a support link with a short
reference. Do not share the full result URL.

When changing the guide, compare the page and those components with
`apps/web/src/screens/__tests__/rechargeResult.screen.test.tsx` and
`packages/utils/src/__tests__/currency.test.ts`. Verify the fee example
and all localized labels with synthetic data. No real payment is needed.
