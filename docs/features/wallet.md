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
takes back a recharge that was already spent. `wallet_accounts.debt_cup` (00862)
keeps what the wallet owes, in pesos. It does not change with the exchange rate,
and what comes in afterwards pays it first. A balance below zero with no debt is
the exchange rate of that day: the revaluation of the night corrects it. The
wallet of a passenger stops at zero.

## Receipts

Receipt records (00235) belong to a user. The apps match recharge references
to receipts. The web list at `/wallet/receipts` requests up to 100 records
for the current user. `getReceiptSignedUrl` opens a PDF when it is ready.
A receipt can appear after the credit. A missing PDF does not determine the
payment outcome. Never include a private receipt URL in public help.

Check `walletTab.screen`, `riderOfflineWallet.screen`, the driver
`wallet.screen` and web `walletRideLinks.screen` with synthetic data.
