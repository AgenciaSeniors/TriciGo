# TG-447 · S13a: the server half of an undelivered parcel

The rules are in `docs/superpowers/specs/2026-12-25-tg5-undelivered-parcel-contract.md`, with Eduardo's answers of 28
December. This is how 00873 keeps them.

| Rule | Where |
| --- | --- |
| Where the parcel is, and who did what | `business_parcels`, `business_parcel_events` |
| 300 seconds and two calls | `driver_report_parcel`, by the server's clock |
| Nobody cancels after pickup | `cancel_ride`, `admin_cancel_ride`, `trg_rides_business_on_board` |
| One end wins | every end locks the ride and looks again; `validate_delivery_otp` too |
| One return | `business_returns_live_key` (one live row per shipment) |
| The driver is paid once per leg | `corporate_ride_payment:<ride>` of 00849, one per ride |
| 5,000 CUP, waits and returns together | `_business_pending()`, with the business's account locked |
| Closed until all is paid | `business_order_blocks`, one row per business, written only by `_business_block()` |
| The trail does not grow for ever | `prune_business_parcel_events()`, every day |

## Why two steps for a return

With an admin of the shop signed in, the triggers of `rides` turn a new ride into a search, and refuse to complete the first
one. So the yes only reserves the money, and a job without a session makes the move: one transaction that ends the first ride,
charges it and creates the second. If anything refuses, all of it is undone, the reserve goes back once and support is told.
A row somebody else holds is tried again for 15 minutes.

## How somebody would try to get money

- **A driver who says that nobody is there, to be paid for a second trip.** The wait, the position and the two calls are only
  the door to ask. The shop or a person of the team says yes, and sees the distance and the calls.
- **A driver who works in the shop.** Nobody authorizes a return they will be paid for (`self_action`).
- **Somebody of the team with their own company.** `_parcel_staff_ride` refuses a shipment of a business they belong to.
- **Asking many times for credit.** What is authorized counts before it is charged, and two shops line up at the account.

## Closed until all is paid

The mark is of the business and not of a charge: a return that is only authorized and a lower limit also take it to the
limit. `_business_block()` writes it with the available account locked: after what adds (a charge, an authorized return, a lower limit)
and before what takes away (a payment, a higher limit, a return that is not made, and the corrections of 00875), because a wait
fills the limit with the clock and nobody writes then. It goes away when the charged debt is paid whole, or when nothing is owed
nor committed. It has its own table because the row of the pilot is locked before the accounts, and a charge has them already.

## How long the trail is kept

A year after the parcel ended, counted from `state_since`. Nothing of the product reads `business_parcel_events` afterwards: the
number of calls the shop sees is in `business_parcels`. It is there for a person who checks a complaint. `ride_disputes` and
the claims of 00875 have no deadline in the code, so a year is long on purpose: the trail is a few rows for each parcel that had
a problem, not for each shipment. Kept longer, on either leg: a dispute that is open, or money that is not paid. What is never
deleted answers the questions about money: `business_parcels`, `business_returns`, `admin_actions` and the ledger. A thousand
shipments a day at most, each one whole.

## Checks

`supabase/tests/00873/run.sh`: 139 checks, over what 00870 and 00872 leave, with the `cancel_ride` of before and after 00868; 16 races with real
sessions; 30 broken copies and 2 unknown bodies the migration has to refuse. `packages/api` compares the calls of the
service with the parameters the migration declares.

Before applying: rehearse it in production in a block that is undone, with the QA accounts. The scaffold has a stand-in of
`enforce_ride_transition`, and not every trigger that production has on `rides`.

## After this

- The screens: the shop (S10), the panel, and the texts of the rider app and the web for a shipment that ended without being
  delivered.
