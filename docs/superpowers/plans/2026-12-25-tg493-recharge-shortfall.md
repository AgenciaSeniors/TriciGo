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
| `process_recharge_refund` | also writes `shortfall_cup`, and counts what is missing in the dollars behind the wallet (rules 7 and 8) |
| `process_recharge_payment` | writes how many dollars the recharge puts behind the wallet, credits it whole, then `_recover_recharge_shortfall` takes the agreed part as a second movement. It locks the wallet before reading its balance |
| `create-netopia-payment-intent`, `create-stripe-payment-intent` | read `_recharge_shortfall`. If the app did not send the same numbers in `shortfall` (what is owed, what this recharge covers and what arrives, at the rate the payment is created with), they answer 409 `recharge_shortfall` with them and the rate, and open nothing |
| `process-netopia-webhook`, `process-stripe-webhook` | the notice of the credit says what was deducted; the one of the refund, what is left |
| Rider app and `/wallet` | say, before paying, what comes out of the recharge, what arrives and what stays for the next one |
| History | "Descuento por una recarga devuelta", under Recargas |

## Rules

1. **Nobody gives up a TriciCoin that was not said before paying.** What the screen said travels to the server: all that
   is owed, what comes out of this recharge and what arrives. If the exchange rate changed in between, they are other
   numbers and the payment does not open: the screen says the new ones, with the rate of the server, and asks again.
   Without a rate the screen says only what is owed, sends no numbers, and the answer brings them. An older app does not
   send them either, so it gets the 409 and shows its text: update, or recharge on tricigo.com. If another recharge covered
   it meanwhile, nothing comes out of this one; the payment opens unless less arrives than what the screen said.
2. **The amount is fixed in TriciCoin.** The refund is computed at the rate of that day (00639); what is owed does not
   grow afterwards.
3. **Only what the recharge brought.** Never more than its amount, so a gift or any balance that was there stays. The
   wallet's USD anchor goes down by what this recharge put in, not by the unbacked part (gifts and promotions): that share
   of the dollars its credit wrote down, so the rate can change in between and nothing stays behind a balance of 0.
4. **A failure never holds the credit.** The card was already charged: the recharge is credited whole, the failure stays
   in `rpc_attempt_log`, and it is owed for the next one. That includes running out of time: `query_canceled` is caught
   by its name (`WHEN OTHERS` leaves it out), and it waits 2 s for a lock, not the whole call.
5. **One at a time.** `_recover_recharge_shortfall` locks the wallet before reading what is owed. Two recharges
   credited at once cover it once.
6. **If the covering recharge is returned too,** its own refund takes its whole amount back, so what it had covered is
   owed again, on that one, and not twice. It is the same TriciCoin at any rate, by rule 2; only what the recharge left
   in the wallet is counted in dollars. A promotion of the balance pays it first. The dollars of another recharge do not:
   changed for those pesos at the rate of that day, they were missing at another one when that other recharge was returned
   too, and 30,000 owed became 28,000 or 32,000. So a person can owe and have dollars, as they had before it came.
7. **Somebody who spent nothing owes nothing.** What is owed is counted in the dollars behind the wallet, never in its
   balance, which is revalued once a night: the same spending owes the same before and after the night, whether the
   dollar went up or down. The refund takes the dollars the recharge put in, which its credit writes down. They may not
   be the ones of the card: a recharge asked at 1000 and paid at 1010 brings 40,000 TriciCoin for 40 dollars, which are
   39.60. That difference is not something the person spent. It stays with TriciGo. For one credited before 00860, the
   migration writes them down: its TriciCoin at the rate there was at that moment, from `exchange_rates`. When the rate
   changed within a minute of the credit, nothing says which one it read, and the migration stops until somebody writes
   it (the 5 credits of 2026-12-26 have only one). The balance shows the rate of the last
   night, so the refund first brings the wallet up to date with the rate of now, as the night does and against the same
   `platform_fx_reserve`, and then takes the dollars at that rate. What stays is, to the peso, what is behind the wallet;
   without anything else in it, 0. It is one more movement in the history, the one of the exchange rate. It is the same
   for the wallet of a driver or a company: 00639 took from them the dollars of the card out of the balance of the last
   night, so one that they had not touched left -400, or 400 TriciCoin that nobody had paid. Without a fresh rate the
   night does not revalue anything (00466), and the refund does not either: the dollars that leave take their share of what
   the balance shows, and the rest of it waits for the next night with a fresh one.
8. **The dollars of a recharge that covered another one are not in the wallet any more.** If it is returned and there is a
   promotion in the balance, the refund takes it from there, and `unbacked_cup` goes down with it. Without that, the
   revaluation of the night gave the promotion back and nobody owed anything. The refund writes what is left behind the
   wallet itself: the trigger does not read a movement of 0. It locks the reserve before the wallet, as the night does.
9. **What 00639 wrote before is not a debt.** Its `refund_shortfall_cup` counted the change of the rate as spent. 00860
   does not turn it into one. There were none on 2026-12-26. Before applying it, look again:

   ```sql
   SELECT reference_id, created_by, created_at, metadata ->> 'refund_shortfall_cup' FROM ledger_transactions
   WHERE (metadata ->> 'refund_shortfall_cup')::int > 0;
   ```

   If there is one, work out what that person really spent and write it in `shortfall_cup` of that recharge, or leave it.

## Out

- **What drivers and companies owe.** Their wallets go below zero (00639) and nothing is taken from their next recharge.
  Whatever comes in pays it, and the night does not forgive it: `docs/superpowers/plans/2026-12-25-tg498-wallet-debt.md`,
  in the same migration (TG-498).
- **What the wallet has when the recharge is returned.** 00639 takes it whatever it is, a gift included, and this does
  not change. What arrives afterwards is not touched.
- **A recharge somebody else pays** (tricigo.com/recargar, or an admin). It arrives whole. Taking part of it would mean
  telling the payer about the debt of another person. **Eduardo decides** whether that should change: today it is also
  a way to recharge without covering what is owed.
- The PDF receipt keeps saying what was credited, which is the whole recharge: the deduction is its own movement.
- There is no button to forgive it.

## How someone would try to avoid it

- Sending other numbers, or none: 409, and no payment link.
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
  body (it stops), with the rate changing in another session while a recharge of before was credited (it stops too), with
  the rate of two days ago or none, with a race of two credits and with what is owed held by another session. The cases of the first
  round of Codex are there: another rate between the request and the payment, before and after the night, a refund that
  takes 0 from the balance, and the time of the call running out. And the ones of the second cycle: the rate that changes
  between the credit and what is taken from it, a covering recharge returned at another rate, two recharges at different
  rates with either one returned (48 cases, against a wallet that never had it), and a refund while the night runs. For a
  driver and a company, 36 cases of one that nobody touched: three rates to pay and three to return, with a night in
  between or not, and with a promotion or not; and 27 of a second one that comes back while they still owe the first.
- 3,536 refunds in 2,100 random histories (recharges, rides, gifts, rates up and down, also in the middle of a credit, nights): the wallet and what is
  owed always lose exactly what the recharge had put in, nobody owes while something is left in the wallet (but what the
  returned recharge had covered), and the balance after a refund is what is behind the wallet, to the peso.
- Tests of the four functions, the service, the shared helpers and the two screens. In the app, also with another account
  that signs in while the form is open, while what is owed is being read, while the payment is created, open or being asked
  for, and while its receipt is; on the web, while it is created.
