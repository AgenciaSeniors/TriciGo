# Wallet balances, movements and receipts

The signed-in rider app and web wallet use the default `customer_cash`
account. The driver app requests `tricicoin` explicitly for the consolidated
driver wallet (00300). A person using both apps can see different balances.
No dedicated feature flag controls these views. Card provider availability
is separate from reading a balance or a receipt.

## Reading activity

- `walletService.getBalance` separates available and held amounts. A hold is
  reserved. A failed read does not establish that the balance is zero.
- Both apps and the web request paged activity by account. The service calls
  `get_my_wallet_transactions` (00729). Rider category tabs filter the loaded
  transactions. A ride link depends on a matching ride. The passenger's share
  can differ from the fare, and a cash ride can still debit driver commission.
- A gift opened from its notice (`/wallet?gift=<transfer id>`) is read on its
  own (`OpenedGift.tsx`), above the history of the rider app and of its web
  version. When it cannot be read the tab says so and offers a retry, and
  asks again on return and when the connection comes back. A link whose id is not
  a uuid asks for nothing, and another account that signs in opened no gift.
  `/wallet` of tricigo.com does not say when it could not read it.
- The driver app calls `getSummary` for the driver account. The list and the
  CSV read the net movement per account (`driverMovements.ts`, TG-122). The
  CSV has up to 1,000 of the latest movements.
  The export is a snapshot. The system share sheet determines save options.

## Debt of a driver or a company

The wallets of drivers and companies can go below zero, for example when a bank
takes back a recharge that was already spent. `wallet_accounts.debt_cup` (00860)
keeps what the wallet owes, in pesos. It does not change with the exchange rate,
and what comes in afterwards pays it first. A balance below zero with no debt is
the exchange rate of that day: the revaluation of the night corrects it. The
wallet of a passenger stops at zero.

When a recharge that paid part of a debt is taken back, that part is owed again.
If the wallet still has dollars of another recharge, they pay it at once, at the
rate that every movement uses, and the refund writes which recharge brought them
(`debt_paid_with`): when that one is taken back too, what it paid is owed again in
the same pesos. So a wallet never owes and has dollars at the same time.

A gift is not taken back when it paid a debt or when one of the two people owes
something: the panel says so and an administrator adjusts the two wallets. How
much of a debt a gift paid is in `gift_debt_payments`, which only the server
reads: who sends a gift sees its whole transaction, and must not learn what the
other person owed.

## The text of a movement

Under its title, a movement shows the text stored with it (00820): the
reference of a ride, the note the team wrote in an adjustment or the code of a
bonus. A gift shows the note of who sent it, also when it was the team. The
person reads a note of the team exactly as it was written, so it must not have
anything internal: the panel says so next to the field.

The server decides which texts are shown, by where the movement comes from: the
first part of its idempotency key (`admin_adjust:…`), which each function that
moves money sets with its own name. `_wallet_movement_text` (00820) has
the list. The technical ones (the cargo bonus, a recharge, what a migration
moved) and any origin that is not in the list keep their title and their amount
and show no text. A new function that writes for the person must add its origin
to that list in its own migration, starting from the body that is running;
without it, its text never shows. A gift between two people never shows it: its
note is `gift_note`.

Among the notes of the team, in an adjustment or in a gift from the panel, it
hides the ones that start with «Reset bono» or «Refund ride», and the ones with
a name of the code (`driver_cash`, `admin_adjust:…`) or a whole id inside: the
team wrote them for itself. The person reads every other note, also of an
adjustment made by SQL with `admin_adjust_wallet`, where no panel warns: write
the reason for the person.

The apps, the web and the exported file only format what arrives, with
`movementNote` (`packages/utils/src/ledger.ts`): plain text, and nothing when it
only repeats the title.

## Receipts

Receipt records (00235) belong to a user. The apps match recharge references
to receipts. The web list at `/wallet/receipts` requests up to 100 records
for the current user. `getReceiptSignedUrl` opens a PDF when it is ready.
A receipt can appear after the credit. A missing PDF does not determine the
payment outcome. Never include a private receipt URL in public help.

Check `walletTab.screen`, `riderOfflineWallet.screen`, the driver
`wallet.screen` and web `walletRideLinks.screen` with synthetic data.
