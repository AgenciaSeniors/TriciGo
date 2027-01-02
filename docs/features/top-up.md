# In-app card top-ups

The rider wallet opens a sheet in `apps/client/app/(tabs)/wallet.tsx`.
The driver wallet opens `apps/driver/app/wallet/recharge.tsx`.
Both use the customer range in `packages/utils/src/currency.ts` (20–500 USD).
The provider charge adds 3% with a minimum fee of 0.50 USD. A 20 USD top-up
costs 20.60 USD. The exchange rate applies to the requested 20 USD.

## Availability and credit

- The rider sheet explains the Cuba restriction and links to the separate
  [family payment page](https://tricigo.com/recargar). The provider function
  `create-netopia-payment-intent` enforces region restrictions for both apps.
  Being abroad does not guarantee that the provider will accept a payment.
- Drivers see a non-refundable credit for platform commissions (00300).
  `useRechargeRate` and `rechargeCreditCup` estimate the CUP amount when the
  rate is usable. The server checks freshness again at intent creation
  using `exchange_rate_max_age_hours`. A trip count from
  `useRecentCommission` is an estimate based on recent trips.

## Payment outcome

Both apps call `paymentService.createRechargeIntent` and then
`pollIntentStatus`. Only the server writes intents (00639). A closed sheet
or a redirect cannot confirm a charge. The apps retain unresolved intent
references for later checks. Receipts can arrive after confirmation.
Riders open a receipt on its wallet transaction. Drivers can open one from
the success screen when available.

On the web, `/app/client/wallet` and `/app/driver/wallet` use
`RechargeReturn` and `useRechargeResult` (00736) for the corresponding
app. A pending result requires checking the wallet before another payment.

For a local regression check, run the client wallet and recharge amount
tests, the driver recharge credit and wallet tests, and the web recharge
result tests. Use the currency suite to check the fee example.
