# When a person leaves a company, its rides without a driver are canceled (TG-492)

## The rule (Eduardo, 2026-12-25)

| The ride, when the person is removed | What happens |
| --- | --- |
| Has a driver assigned, or is under way | It goes on and the company pays it, as today |
| Searching or scheduled, without a driver | It is canceled, the money it held is free, and the person is told they can ask for it on their own |

It never becomes a ride the person pays. Whoever removes them sees both numbers first, in the app and on
the web. The same happens when the company is suspended.

## What production does today (read-only, 2026-12-25)

- Nothing looks at the rides of an employee after the ride is created: `tg_rides_validate_corporate` runs on
  INSERT, on a change of company or payment, and when the estimate changes.
- A ride scheduled for next month kept its money held, went out to drivers and was charged to the company.
- No company is approved yet and there is no company ride, so 00855 changes no row when it is applied.

## Where the rule lives

In the database, where the row changes. App 1.8.1 removes a person with a plain UPDATE of `is_active`, and
the panel suspends a company with another, so a function the new screens call would not be enough.

1. Triggers on `corporate_employees` and `corporate_accounts` cancel the rides that have no driver, in the same
   transaction. Deleting the row counts too.
2. `_cancel_unpaid_company_ride` locks the ride and looks again. `accept_ride_v2` locks the same row: if the
   driver gets there first the ride has a driver and goes on; if not, the driver reads `canceled`.
3. A ride that loses its driver later is handled where it would go out again: `dispatch_ride` cancels it instead of
   offering it, in the same transaction in which the driver leaves it. `accept_ride_v2` does the same with one that was
   being booked at the instant of the removal, and the driver reads that the ride is gone.
4. If its driver only lost signal (00686), the ride waits for them the same 15 minutes any other ride does. They had
   it when the person was removed, and most come back within minutes. Meanwhile it is offered to nobody.
5. Two nets: `rides_company_still_pays` refuses a driver to a ride nobody pays, whoever writes it (support, or a function
   that does not exist yet), and `cancel_unpaid_company_rides()` runs every minute.
6. `corporate_open_rides` gives the two numbers, and `remove_corporate_employee` removes the person only if they are
   still the ones the question showed.

Not `cancel_ride` nor `admin_cancel_ride`: both decide by the role of who calls, and the caller here is an
admin of a company, or nobody (an account that is deleted). The result is the one support gets from
`admin_cancel_ride`: no star event, offers closed, `canceled_at` set. `canceled_by` stays empty because nobody
canceled the ride; who caused it is in `rpc_attempt_log` (`company_ride_canceled`).

`corporate_accounts` is not locked when a ride is booked. Ending a company ride writes `rides` and then
`corporate_accounts`, and `handle_corporate_ride_completion` hides its errors: a deadlock there would be a ride
that is never charged. `accept_ride_v2`, the guard and the task of every minute cover that instant instead.

Every ride is locked first, and only then are their offers closed. Closing an offer writes its driver's row
(00412), and that driver may be accepting another of those rides: in the other order it was a deadlock.

A suspension waits for no ride, because it holds the company's row and whoever ends a ride needs that row for the
ride to be charged. It leaves out a ride somebody has in hand: one being accepted goes on, and one being offered is
canceled by `dispatch_ride`, `accept_ride_v2` or the task of every minute.

## What the person sees

- Push, SMS and in-app notice: the company no longer pays this ride, and they can ask for it again and pay it. The SMS
  counts: almost every account has it on, and most cannot get a push.
- The reason in the detail of the ride. The app shows only this reason: what an admin types may be an internal
  note (TG-95).
- "Sin chofer" and the automatic apology leave these rides out: a driver was never the problem.
- If their driver cancels, they read "Buscamos otro" and right after it that the company no longer pays. The first one
  comes from `cancel_ride`, which this does not change.

## Decisions that are easy to miss

- A ride with a driver goes on. If that driver cancels later, or support takes the ride from them, it has no driver and
  nobody who pays: it is canceled, not sent to other drivers at the company's cost.
- Somebody removed while their ride waits for a driver who lost signal: at that moment it has no driver, the question
  counts it as canceled, and it is.
- `rejected` and `pending` count like suspended: only an approved company pays.
- Making a removed person an employee again, or reactivating the company, does not bring the rides back.

## Abuse

An admin of a company can cancel, by removing somebody, only rides that company pays and that have no
driver. The two functions ask for `is_corp_admin` of that company, and the trigger of 00675 still refuses to take out
who created it.

## Order

Apply 00855, then merge (the web and the panel deploy), then the OTA of the rider app. With the screens first
nothing breaks: they show no numbers and remove as before. 00855 does not depend on #2153 (00834, 00852), #2155
(00851) nor #2154, and none of them touches the bodies it changes.
