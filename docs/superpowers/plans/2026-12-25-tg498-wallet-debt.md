# A wallet that owes money keeps owing it (TG-498)

## The problem

The wallet of a driver (`tricicoin`) or of a company (`corporate_cash`) can go below zero. The most likely way is a recharge that the bank takes back after it was spent (`process_recharge_refund`). The balance is backed by `anchor_usd_cents` and `unbacked_cup`, neither can be negative, and every night `revalue_anchored_wallets()` sets the balance to what backs it. So:

1. A driver who recharged 50 USD, spent it and had it returned owes 50,000 CUP (at 1,000). The next morning the balance is 0, and `platform_fx_reserve` paid it.
2. A recharge that arrives before that night is backed whole: the debt is gone too.
3. With 60,000 CUP of bonus money, the refund leaves 10,000 and the night puts the balance back at 60,000: the person got the money twice.

It never happened: on 2026-12-25 no wallet of a driver or a company is below zero, and no entry ever left one there. It would with the first chargeback of a driver.

## What was considered

- **"The night skips a wallet below zero with nothing behind it."** One line, and wrong. A refund is taken at the rate of the day and the balance shows the rate of the last night. If the dollar rose that day, a recharge returned whole leaves the balance at −500 and the person owes nothing; today the night corrects it. That rule would turn it into a debt. It does not fix 2 or 3 either.
- **A negative anchor.** It would make the debt grow with the dollar, and break the CHECK and every reader that takes the anchor as what the wallet has.
- **A column with the debt (chosen).** `debt_cup`, in pesos, kept by the trigger that already keeps the other two.

## The rule

- balance = dollars at the rate of the day + `unbacked_cup` − `debt_cup`.
- A movement that takes more than there is writes the rest in `debt_cup`, never above what the balance shows.
- What comes in pays the debt first. The rest is backed in the proportion of dollars and pesos it came with.
- Dollars that the wallet does not have come out of its pesos (3).
- A recharge is backed by no fewer dollars than were paid. Its pesos are fixed when the payment opens; if the dollar rises before the bank confirms it, they buy fewer dollars than the refund takes back, and a recharge nobody spent would leave a debt.
- A bonus taken back above what is left of it stays forgiven, as decided in 00446.
- Riders stay as they are: their wallet stops at zero, and what a refund could not take is in `payment_intents` (00639; #2163 takes it from the next recharge).

## Steps

- [x] Rehearsal with the live functions, red: `supabase/tests/00862`.
- [x] Migration `00862`, green. 3,000 movements chosen by a hash, with the rate still: the night moves nothing.
- [x] A wallet that never owes ends with the same balance, dollars and pesos as with the functions of today.
- [x] Each rule broken on purpose makes a check fail. Two sessions over one wallet.
- [x] With `00860` (#2163) in both orders, the checks of `00860` pass.
- [x] Independent review (another Claude, reading only). It found the recharge confirmed at another rate, and a debit that erased the debt when its caller had read the balance without a lock (`complete_ride_and_pay`, divided rides). Both fixed, with their cases (F5 to F8, S1).
- [ ] Cross-review by Codex.
- [ ] Rehearsal in production inside a reverted block, and apply, with Eduardo's OK. Away from 04:30 UTC, when the night runs. Just before, look again for wallets of drivers and companies below zero: there were none on 2026-12-25.

## For Eduardo

- The debt stays in pesos: it does not grow when the dollar rises.
- A bonus, a gift and the earnings of a ride pay the debt before they give balance.
- A driver who owes cannot accept rides until a recharge covers the debt, because accepting needs balance for the commission. Until now it lasted one night.
