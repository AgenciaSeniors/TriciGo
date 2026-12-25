# TG-493: what a returned recharge left unpaid comes out of the next one

Decision of Eduardo (2026-12-25, TG-493): when NETOPIA returns a recharge that was already spent, what the wallet
could not give back is deducted from that person's next recharge, with a clear message before paying and in the
history. The account is not blocked. A gift they received is not touched. It has never happened: 0 cases on 2026-12-25.

It goes on top of TG-491 (PR 2157), which changes the same function and the same forms.

## Today

`process_recharge_refund` (00639) takes what is left in the rider's wallet, down to 0. The rest is
`refund_shortfall_cup` in the ledger's metadata, an `error_message` and an e-mail. Nothing takes it back.

## What changes

| Where | What |
|---|---|
| `payment_intents` (00860) | `shortfall_cup` and `shortfall_recovered_cup` on the recharge that was returned; `recovers_cup` on the one that covers it |
| `process_recharge_refund` | also writes `shortfall_cup`, and counts what is missing at the rate of now (rules 7 and 8) |
| `process_recharge_payment` | credits the whole recharge, then `_recover_recharge_shortfall` takes the agreed part as a second movement |
| `create-netopia-payment-intent`, `create-stripe-payment-intent` | read `_recharge_shortfall`. If the app did not send that same amount in `shortfall_cup`, they answer 409 `recharge_shortfall` with it and open nothing |
| `process-netopia-webhook`, `process-stripe-webhook` | the notice of the credit says what was deducted; the one of the refund, what is left |
| Rider app and `/wallet` | say, before paying, what comes out of the recharge, what arrives and what stays for the next one |
| History | "Descuento por una recarga devuelta", under Recargas |

## Rules

1. **Nobody gives up a TriciCoin that was not said before paying.** The amount travels from the screen to the server
   and back. An older app does not send it, so it gets the 409 and shows its text: update, or recharge on tricigo.com.
2. **The amount is fixed in TriciCoin.** The refund is computed at the rate of that day (00639); what is owed does not
   grow afterwards.
3. **Only what the recharge brought.** Never more than its amount, so a gift or any balance that was there stays. The
   wallet's USD anchor goes down by what this recharge put in, not by the unbacked part (gifts and promotions).
4. **A failure never holds the credit.** The card was already charged: the recharge is credited whole, the failure stays
   in `rpc_attempt_log`, and it is owed for the next one.
5. **One at a time.** `_recover_recharge_shortfall` locks the wallet before reading what is owed. Two recharges
   credited at once cover it once.
6. **If the covering recharge is returned too,** its own refund takes its whole amount back, so what it had covered is
   owed again, on that one, and not twice.
7. **Somebody who spent nothing owes nothing.** The refund takes dollars at the rate of now, and the balance is revalued
   once a night. On a day the dollar goes up, the wallet has fewer TriciCoin than the refund takes, with the same dollars
   behind them. Until 00860 that difference was only a line in an e-mail; now it would have been charged. What is owed is
   what the wallet is not worth at that rate.
8. **The dollars of a recharge that covered another one are not in the wallet any more.** If it is returned and there is a
   promotion in the balance, the refund takes it from there, and `unbacked_cup` goes down with it. Without that, the
   revaluation of the night gave the promotion back and nobody owed anything.

## Out

- **Drivers and companies.** Their wallets go below zero (00639). Found while doing this, and not changed here: the
  revaluation of the night (`revalue_anchored_wallets`) sets a wallet to what is behind it, so it would put such a
  wallet back at 0 and forgive the debt. It has never happened: there were no refunds and no wallet below zero on
  2026-12-25. It is a task of its own.
- **What the wallet has when the recharge is returned.** 00639 takes it whatever it is, a gift included, and this does
  not change. What arrives afterwards is not touched.
- **A recharge somebody else pays** (tricigo.com/recargar, or an admin). It arrives whole. Taking part of it would mean
  telling the payer about the debt of another person. **Eduardo decides** whether that should change: today it is also
  a way to recharge without covering what is owed.
- The PDF receipt keeps saying what was credited, which is the whole recharge: the deduction is its own movement.
- There is no button to forgive it.

## How someone would try to avoid it

- Sending another amount, or none: 409, and no payment link.
- Calling the RPCs: a client can only run `get_my_recharge_shortfall()`, for itself. `payment_intents` has no writes
  for clients (00639, asserted again in 00860).
- Paying two recharges at once: rule 5.
- Recharging as somebody else on /recargar, or deleting the account: not covered, as said above.

## Order

1. PR 2157 (TG-491).
2. 00860. Before the functions exist it changes nothing: no intent has `recovers_cup`.
3. `create-netopia-payment-intent`, `create-stripe-payment-intent`, `process-netopia-webhook` and `process-stripe-webhook`.
4. Web (the merge) and the OTA of the rider app.

Any other order also works. Functions first: `PGRST202` counts as nothing owed. Apps first: they read 0 and send nothing.

## Proof

- `supabase/tests/00860/run.sh none` fails; with the migration it passes, applied twice, pasted with CRLF, on an unknown
  body (it stops) and with a race of two credits.
- Tests of the four functions, the service, the shared helpers and the two screens.
