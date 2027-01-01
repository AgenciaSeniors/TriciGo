# TG-447 · S14: corrections, disputes and claims of a pilot business

Eduardo's answers are in TG-5: 13971 (only TriciGo's staff corrects, with a trace), 15303 and 15444 (5,000 CUP pending,
closed until all is paid, no automatic charge). This is how 00875 keeps them, on top of 00872 and 00873.

| Rule | Where |
| --- | --- |
| Only staff corrects, tied to the charge | `admin_correct_business_charge`, `business_corrections.corrects_transaction_id` |
| The same correction once | `request_key` is the primary key; a dispute is its own key |
| Never more than it cost | `_business_cost()`, read with the accounts of the business locked |
| What was not paid is forgiven before any money moves | `_business_correct` |
| The refund of a dispute goes to the shop (P2-1) | `process_dispute_refund`, for a ride with a reserve |
| An extra is charged only when an admin of the shop pays it | `pay_business_pending` (00873) |
| Nothing unpaid counts as earned | the three reports of the panel |
| A claim outlives who wrote it | `business_claims` hangs from the shipment; who reads it is asked to `_business_access()` (00872) |
| A claim never pays by itself | `ops_answer_business_claim` moves no money |

## How somebody would try to get money

- **An employee who opens a dispute to be refunded.** The money goes to the business.
- **An admin of TriciGo with their own company, or who rode or drove.** `self_action`, in a correction, a dispute and a claim.
- **A correction and a dispute about the same shipment.** Both read what it costs with the ride locked: together they never
  pass it. Two people with the same screen: the second reads that the cost changed.
- **The business pays a wait while it is being corrected.** Whoever gets the account first wins; what was paid goes back.
- **Forgiving the line that closed the orders, to open them with a debt.** `_business_block()` (00873) remembers it, before and after the line is forgiven.

## Left out, because nobody has decided it

- Paying for what was inside a lost parcel. A correction stops at what the shipment cost.
- Charging more than what was charged. A correction only goes down.
- How many days a business has to claim. Today there is no limit.
- Taking money out of a business account (a wrong credit, a business that leaves), and the monthly close.
- Companies outside the pilot: their disputes still pay the person who rode.

## Checks

`supabase/tests/00875/run.sh`: the checks of `tests.sql` over the real booking, charge, payment and dispute; 8 races with real
sessions; 16 broken copies and 3 unknown bodies the migration has to refuse. `packages/api` compares the calls of the service with
the parameters the migration declares.

Before applying: rehearse it in production in a block that is undone, with the QA accounts.
