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
| Closed until all is paid | `business_order_blocks`, a mark on each debt, written only by `_business_block()` |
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

When the business is at the limit, `_business_block()` marks every debt it has in that moment. It is closed while one of them is
unpaid, and the debts that come meanwhile are marked too, so a part or the oldest charge does not open it. It is called after
what adds (a charge, an authorized return, a lower limit) and before what takes away (a payment, a higher limit, a return that is
not made, and the corrections of 00875), because a wait fills the limit with the clock and nobody writes then. When the driver
leaves the shop, `zz_rides_business_wait_over` calls it with the wait that stopped counting.

The mark was of the business first, and somebody had to take it away in time: a shipment canceled while the business paid
everything read the debt of before, and left a mark that nobody removed. On a debt there is nothing to take away. A mark that is
written during the payment is on a debt that is paid, whoever commits first, and the next debt does not have it. That is also why
writing one takes no lock and waits for nobody: a cancellation does not fail, nor take longer, because of it.

Everything else that changes the sum has the available account locked, so those line up and only the driver who leaves the shop
can cross one of them. Each one sees that wait as running while the cancellation is not committed, and the cancellation sees the
debts of before. With a part of the debt, a return that is not made or a higher limit, both mark, and it stays closed. With a charge or
a lower limit, the one that adds marks with the wait still counted. Out of the pilot nobody leaves with a debt, so no mark counts.

With nothing owed there is no mark, so only what is committed at that moment can keep it closed, by reaching the limit itself.
If that wait is canceled, that return is not made or a super admin raises the limit, it opens: there is nothing it could pay.

## How long the trail is kept

A year after the parcel ended, counted from `state_since`. Nothing of the product reads `business_parcel_events` afterwards: the
number of calls the shop sees is in `business_parcels`. It is there for a person who checks a complaint. `ride_disputes` and
the claims of 00875 have no deadline in the code, so a year is long on purpose: the trail is a few rows for each parcel that had
a problem, not for each shipment. Kept longer, on either leg: a dispute nobody closed (`ride_disputes`, and not the status of
the ride, which the app changes in another request), money that is not paid, or a charge that was not made. What is never
deleted answers the questions about money: `business_parcels`, `business_returns`, `admin_actions` and the ledger. A thousand
shipments a day at most, each one whole.

## Which check holds each rule

| Rule | Checks of `tests.sql`, and races |
| --- | --- |
| The business pays the return, with its own price and charge | R1 to R3, R17, R18, R25, R48 to R50 |
| What the balance does not cover is owed, and the driver is paid in full | L6, L9 |
| One limit for waits and returns, of all its shops | L17 to L20, W3, W10, W11, W23, the race of two shops |
| A wait for the recipient costs nothing | D18, W9 |
| A return over the limit is not authorized, until a top-up or a higher limit | L1 to L7, W23 |
| Price, balance and limit are read again when it is authorized | R17, R18, L2, the races of two shops and of the limit |
| At the limit nobody books | L10, L11, W4, W5 |
| A top-up, a part, the oldest charge or a higher limit does not open it | L12 to L14, L16, L21, L22, L28, L29, P11 |
| Whatever took it there: a charge, a return, a lower limit, a wait | L30, L31, L22, W17, W20, W21, L36, the races of the lower limit and of the cancellation |
| The whole charged debt opens it, unless a return fills the limit alone | L15, L23, L24, L34, W18 |
| A debt that comes while it is closed has to be paid too | L37 |
| With nothing owed, only what is committed now closes it | L25 to L27, W19, W24 |
| A payment and a shipment canceled at the same time: all paid is open and a part is closed, in the two orders, also for the next debt | the four races of `meanwhile` and `late_cancel` |
| A parcel on board still comes back | L35 |
| Nothing charges the debt by itself | L33 |
| The trail is kept a year from the end, and whole | K1, K2, K4, K7 |
| And longer with a dispute, unpaid money or a charge not made, on either leg | K5, K6, K9 to K14 |
| Never while the parcel is open | K3, K16 |

What may be missing in those queries has a check with it missing: the arrival (W2, W6, W7), the pickup (W3, W8), the final
price (W3, W15) and the ride of the return (K15, L25). And each state of a shipment: searching W1, going to the shop W2, at the shop W3,
on its way L17, at the recipient's door W9, return authorized W10, on its way back W11, back W12, delivered and not charged W13,
in dispute W14 and W15, canceled W16.

## Checks

`supabase/tests/00873/run.sh`: 176 checks, over what 00870 and 00872 leave, with the `cancel_ride` of before and after 00868; 21 races with real
sessions; 37 broken copies and 2 unknown bodies the migration has to refuse. `packages/api` compares the calls of the
service with the parameters the migration declares.

Before applying: rehearse it in production in a block that is undone, with the QA accounts. The scaffold has a stand-in of
`enforce_ride_transition`, and not every trigger that production has on `rides`.

## After this

- The screens: the shop (S10), the panel, and the texts of the rider app and the web for a shipment that ended without being
  delivered.
