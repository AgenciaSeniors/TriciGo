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
- The refund of a recharge is the one of 00860: it brings the wallet up to date with the rate of now, as the night does, and takes the dollars that the recharge put in, not the ones of the card. Here it starts from what is already owed, and the trigger writes down what is owed afterwards. What that recharge had paid of a debt comes back in the same pesos (`debt_paid_cup`). Its pesos are fixed when the payment opens; if the dollar rises before the bank confirms it, they buy fewer dollars, and a recharge nobody spent would leave a debt. For one paid before both migrations, they are its pesos at the rate of that moment.
- A gift moves the same dollars out of one wallet and into the other, and never more than there are. They were rounded to a whole cent, and the night paid the difference; and they were counted from the balance, which shows the rate of the last night, so a gift of all of it after the dollar fell made money. It pays of a debt what it brings.
- What a debit leaves is read from the locked wallet and the movements of its transaction, not from `balance_after`, which `complete_ride_and_pay` takes without a lock. The one writer that updates the wallet first is known by its name (`admin_action`), not by the numbers matching.
- A bonus taken back above what is left of it stays forgiven, as decided in 00446.
- Riders stay as they are: their wallet stops at zero, and what a refund could not take is in `payment_intents` (00639; #2163 takes it from the next recharge).

## Steps

- [x] Rehearsal with the live functions, red: `supabase/tests/00862`.
- [x] Migration `00862`, green. 3,000 movements chosen by a hash, with the rate still: the night moves nothing.
- [x] A wallet that never owes ends with the same balance, dollars and pesos as with the functions of today.
- [x] Each rule broken on purpose makes a check fail. Two sessions over one wallet.
- [x] After `00860` (#2163), which it needs: it refuses to run without it. The checks of `00860` pass with both.
- [x] Independent review (another Claude, reading only). It found the recharge confirmed at another rate, and a debit that erased the debt when its caller had read the balance without a lock (`complete_ride_and_pay`, divided rides). Both fixed, with their cases (F5 to F8, S1).
- [x] First round of Codex, 26/12: five errors, all with a case now. A balance read above zero before a refund (S2), a wallet already below zero when the migration arrives (H0), a recharge of before both migrations (L1), a rider with dollars and bonus money (R5) and the cents of a gift (G2 to G5).
- [x] 3,710 movements of drivers and companies chosen at random, and 567 refunds, with the rate moving: a refund leaves in the balance what is behind the wallet, to the peso, and another movement forgives only what the dollar fell since the last night.
- [x] New cycle of Codex, 26/12: seven errors. Four were of 00860 (#2163) or already fixed there; the others have their cases: a balance that matches by chance (S3), a refund at another rate (V1 to V7) and a bonus that had paid for a refund of before (H0 stops there now).
- [x] Second round, 26/12: three confirmed and four not. A gift after the dollar fell (G6 to G10, H8), and a debt of one peso (V8 to V11).
- [x] 634 gifts and 201 taken back, chosen at random with the rate moving: the two wallets together are worth the same before and after each one.
- [x] New cycle, 26/12: four errors. A gift to somebody who owes (G11 to G13), the dollar changing in the middle of a refund (V12, V13), and two about debts from before the migration, which now stops with any of them (H0) instead of asking for a number.
- [ ] Second round of Codex.
- [ ] Rehearsal in production inside a reverted block, and apply, with Eduardo's OK. Away from 04:30 UTC, when the night runs. Right after 00860, in the same session: between the two, the night still forgives a debt. If a driver or a company was ever below zero, or had a recharge returned (none on 2026-12-26), the migration stops. Then somebody looks at its movements, decides what it owes, and that is written in the file.

## For Eduardo

- The debt stays in pesos: it does not grow when the dollar rises.
- A bonus, a gift and the earnings of a ride pay the debt before they give balance.
- A driver who owes cannot accept rides until a recharge covers the debt, because accepting needs balance for the commission. Until now it lasted one night.
