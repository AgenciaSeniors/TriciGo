# A wallet that owes money keeps owing it (TG-498)

It goes in migration 00860, with TG-493 (PR 2163). It was a migration of its own (00862, PR 2165) until 26/12: without the
debt, the refund of 00860 had to guess what a driver owed from the times of the movements, and Codex found two ways to make
it wrong.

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
- A movement that takes more than there is writes the rest in `debt_cup`, not above what the balance shows: who spends the balance they see owes nothing for what the dollar fell. That is forgiven up to the part of the movement that this balance paid. No movement lowers what was owed.
- **Nobody owes and has dollars at the same time.** With both, the dollar moved what they owed, and each cycle of the review found one more case of it. When a debt comes back and there are dollars left, the refund pays it with them at once, at the rate that every movement uses (also without a fresh one: they were dropped), and writes which recharges brought them (`debt_paid_with`: recharge, pesos, cents of a dollar; the newest first, and what was earned pays the rest). When one of those is returned too, what it paid is owed again in the same pesos, and those dollars are not in it any more. Nothing is changed in the movements of before: it is written in the one of the refund.
- What comes in pays the debt first, with the pesos of a promotion and then with dollars. The rest is backed.
- Dollars that the wallet does not have come out of its pesos (3).
- The refund of a recharge brings the wallet up to date with the rate of now, as the night does, and takes the dollars that the recharge put in, not the ones of the card. It starts from what is already owed and writes down what is owed afterwards. Without a fresh rate it does not revalue, as the night does not. What that recharge had paid of a debt comes back in the same pesos (`debt_paid_cup`). Its pesos are fixed when the payment opens; if the dollar rises before the bank confirms it, they buy fewer dollars, and a recharge nobody spent would leave a debt. For one paid before, the migration writes them down.
- A gift moves the same dollars out of one wallet and into the other, and never more than there are. They were rounded to a whole cent, and the night paid the difference; and they were counted from the balance, which shows the rate of the last night, so a gift of all of it after the dollar fell made money. So a gift stops at what the wallet is worth now, and says so. What arrives is always worth what it says: no rule is needed for a gift that pays a debt.
- Taking a gift back gives back the same dollars and the same pesos that it moved, at the rate of now and with the two wallets up to date first. It moves the two wallets that the gift moved, not the ones that go with the role of each person today. Without a rate of today it waits.
  - If the other person spent some of one of the two, the rest comes out of the other.
  - What each of them did in between is not worked out again: who spent pesos of a promotion before has the dollars now, or the other way round.
  - **With a debt in between it is not taken back.** That is when the gift paid one (`debt_paid_cup`, written by `send_gift`), or when either of the two wallets owes something by then (`debt_cup`, or a returned recharge that a rider has not covered). A debt is in pesos since its day and what paid it was worth something else, so there is no number that leaves the two as they were. The panel says why, and an administrator adjusts the two wallets by hand. No gift was ever taken back in production.
  - A gift of before that was rounded to no dollars at all (up to 5 pesos) moves its number back.
  - Two administrators that take back the same one at once: the second one is told that it is done.
- With the pesos of that day, the other person paid what the dollar had fallen with dollars of their own, and owed it when a recharge they never touched was returned.
- The rate is read once, and with everything the operation needs already locked: the reserve of the exchange rate if it revalues, the wallets, and then the rate. An operation that waited for another one ends as if it had begun after it. A gift, and one taken back, write that rate in their movement (`usd_cup_rate`), and the trigger works out the debt with it.
- A gift, and one taken back, never have one wallet while they wait for the other (`_lock_two_wallets`). The rest does not have one order: a tip and a ride begin with the rider and the night with the lower id, so any fixed order locked with one of them.
- A peso of rounding between the balance and what is behind it stays, as before, unless it is the one that makes a wallet owe or not: a wallet at -1 without a debt could not be deleted.
- What a debit leaves is read from the locked wallet and the movements of its transaction, not from `balance_after`, which `complete_ride_and_pay` takes without a lock. The one writer that updates the wallet first is known by its name (`admin_action`), not by the numbers matching.
- A bonus taken back above what is left of it stays forgiven, as decided in 00446.
- Riders stay as they are: their wallet stops at zero, and what a refund could not take is in `payment_intents`, for their next recharge.

## Steps

- [x] Rehearsal with the live functions, red: `supabase/tests/00860/debt`.
- [x] Migration `00860`, green. 3,000 movements chosen by a hash, with the rate still: the night moves nothing.
- [x] A wallet that never owes ends with the same balance, dollars and pesos as with the functions of today.
- [x] Each rule broken on purpose makes a check fail. Two sessions over one wallet.
- [x] Independent review (another Claude, reading only). It found the recharge confirmed at another rate, and a debit that erased the debt when its caller had read the balance without a lock (`complete_ride_and_pay`, divided rides). Both fixed, with their cases (F5 to F8, S1).
- [x] First round of Codex, 26/12: five errors, all with a case now. A balance read above zero before a refund (S2), a wallet already below zero when the migration arrives (H0), a recharge of before both migrations (L1), a rider with dollars and bonus money (R5) and the cents of a gift (G2 to G5).
- [x] 3,710 movements of drivers and companies chosen at random, and 567 refunds, with the rate moving: a refund leaves in the balance what is behind the wallet, to the peso, and another movement forgives only what the dollar fell since the last night.
- [x] New cycle of Codex, 26/12: seven errors. Four were of 00860 (#2163) or already fixed there; the others have their cases: a balance that matches by chance (S3), a refund at another rate (V1 to V7) and a bonus that had paid for a refund of before (H0 stops there now).
- [x] Second round, 26/12: three confirmed and four not. A gift after the dollar fell (G6 to G10, H8), and a debt of one peso (V8 to V11).
- [x] 634 gifts and 201 taken back, chosen at random with the rate moving: the two wallets together are worth the same before and after each one.
- [x] New cycle, 26/12: four errors. A gift to somebody who owes (G11 to G13), the dollar changing in the middle of a refund (V12, V13), and two about debts from before the migration, which now stops with any of them (H0) instead of asking for a number.
- [x] New cycle, 26/12, of this one and of #2163: four and seven errors, and the two became one migration. A gift that left a balance in favor with a debt (G11, G17, G18), a subsidy of the same moment that hid a debt of before (H0), a peso left at -1 (V15, V16), a refund that crossed zero after the dollar rose (V14), one that began before the night and ended after it (W4, W5), and the ones of the plan of TG-493.
- [x] New cycle, 26/12, on both together: three errors of the gifts and one of the payment window. The three came from letting a gift say more than it is worth and putting it right afterwards; that is gone. G6 to G13, G17 to G23, W6 to W8, and 1,121 gifts and 511 taken back at random.
- [x] New cycle, 26/12: five errors, four of them of a gift taken back. It counted on what the other person had by then, so who sent it could get pesos of a promotion instead of their dollars, a debt could come back at another rate, and the wallets were the ones of the roles of today. Now the gift writes what it paid and each of the two gets back exactly theirs. G24 to G31, L5, and 1,152 gifts and 549 taken back at random. The fifth was the payment window: the page of an account could open for the next one if the server was still preparing it.
- [x] Independent review of the gift taken back (another Claude, reading only), 26/12: two recharges returned at two rates changed a fixed debt (G32, and G14 of the recharges), who spent the balance they saw with a debt beside dollars owed the fall of the dollar (G33), a gift of a recharge that was returned could be spent while it was still owed, one that had only paid a debt could not be taken back (both are refused now), and two at once ended in a database error (W9). 1,440 random histories of three wallets, with 895 refunds and 437 gifts taken back, found one more: below zero, a commission lowered the debt (G33).
- [x] New cycle, 26/12: three errors, all of a gift taken back with a debt in between, for the third cycle in a row. Working it out is gone: with a debt it says no (G25, G26, W10, W11). And the wallet of who sent it is brought up to date too (G20, G24). Two smaller ones: the driver's wallet said that a balance beside a debt has a protected value, and the receipt of a payment stayed on the screen for the next account.
- [x] New cycle, 26/12: five errors. Four were one: the rate was read before the locks, or twice, and the dollar could change while an operation waited (G27b, V20 to V24, with two sessions). The fifth was the payment window: what an earlier payment was still cleaning up closed the one of the next account. A gift and the night could also lock each other.
- [x] New cycle, 26/12: two errors. Locking the two wallets of a gift by id, which fixed the night, locked with a tip or a ride (V25: now with none, whoever begins). The rate of a recharge of before was taken from the times of the changes, and one can stay open for longer than any margin (H5, H6). And two smaller ones: movements of a moment that only follow each other (H0), and a payment whose screen is gone. The rehearsal used a stand-in for `ensure_wallet_account` that waited where the live one does not, and hid the first one; it runs the live one now.
- [x] New cycle, 26/12: two errors, both of extremes. The file did not run twice in one session (H7), and what is behind a wallet was rounded to a whole number before taking its debt away, so one near the largest balance there can be stopped the night of everybody (M1 to M4). And two smaller ones: the wallet that somebody looked at was not checked for what came after, and one that began below zero passed (H0).
- [x] New cycle, 26/12: three errors. The night read one rate for all the wallets, and one that it had to wait for went back to it (V27, V28). With a debt beside dollars, what was forgiven of the fall was taken from the debt and from the dollars, and once the other recharge was returned the debt depended on the rate again (G36). And a refund went on as if the wallet had been brought up to date when it could not be (M6 to M8). The random histories had been run with amounts of one TriciCoin in the last rounds; with real ones, and beginning with a debt beside dollars, the version before breaks the rule and this one does not. A first try left less than half a peso in the dollars of who owes nothing, and K1, which compares with the functions of today, said it.
- [x] 27/12: a completed recharge of before that lost its movement, has another type or has no dollars written passed the check of the file (H8). Production has none.
- [x] New cycle, 27/12: three errors. The trigger read the rate again in each movement: a mixed ride writes two, and with the dollar changing in between a debt went down, or 909 TriciCoin appeared beside 50 dollars (G37). A payment or a refund that was waiting for the migration went on with the function of before (C5); it is undone now, and so is a gift (L9). And the check of the old recharges looked at whether there were dollars, not at whose they were (H8, eleven cases). The five of production point to their own credit, in their own wallet.
- [x] New cycle, 27/12: three errors and a peso of rounding. A mixed ride that leaves nothing turned a debt in pesos into one in dollars, when the wallet owed and had dollars. That state is gone (G38, 48 cases): it was behind most of what the last cycles found, and the rule of what a movement forgives is short again. The night that waits for the migration is undone too (L11). An old recharge whose dollars are written for another wallet, or twice, stops the file (H8). A gift that pays a debt pays with its pesos first, so nothing is rounded twice (G39).
- [ ] New cycle of Codex over the whole.
- [ ] Rehearsal in production inside a reverted block, and apply, with Eduardo's OK. Away from 04:30 UTC, when the night runs. If a driver or a company was ever below zero, had a recharge returned or has movements that do not follow one another (on 2026-12-26 only the driver of the store screenshots, already looked at), the migration stops. Then somebody looks at its movements, decides what it owes, and that is written in the file.

## For Eduardo

- The debt stays in pesos: it does not grow when the dollar rises.
- A bonus, a gift and the earnings of a ride pay the debt before they give balance.
- A driver who owes cannot accept the ride of a person until something covers the debt, because accepting needs balance for the commission. Until now it lasted one night. They can still accept the ride of a company that pays the commission itself: `accept_ride_v2` does not look at the wallet there, and this does not change it.
