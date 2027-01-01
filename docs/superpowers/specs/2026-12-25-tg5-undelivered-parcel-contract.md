# TG-447 · A parcel that was picked up and not delivered: contract between S13a and S13b

The driver app (S13b) is written against this before the server half (S13a) exists.
While the functions are missing, or the shipment is not one of the pilot, the app works
as today. It follows Eduardo's answer D4 of 23 December: the trip out is charged in
full, the return is a second trip quoted and authorized beforehand, nobody cancels for
free after pickup, and if the shop does not answer the driver keeps the parcel 30
minutes and then support decides.

The server half is migration 00873, with Eduardo's answers of 28 December (TG-5, comment
15444): see "The money of a return".

## The return is another trip

A return is **a second ride**, not a new kind of screen. When it is authorized, one
transaction ends the first ride, charged in full, and creates the second one with its
own quote and hold: same driver, already `in_progress`, from the recipient's door to
the shop, `ride_mode = 'cargo'`, with the shop as recipient and its own delivery code.

The app already does the rest: it follows the next ride when one ends, navigates to the
destination, and asks for the code and the photo to finish. The shop's code and that
photo are the proof of the return. An older driver app can do a return too: it says
"support assigned you a ride", and the new one says that a delivery is under way. Two
trips end up charged, so two summaries are shown: the return's, and after it the first
trip's.

A return that cannot be handed back goes to support. There is no return of a return.

### How the server makes it

Authorizing and moving are two steps, because the second one cannot run with the session
of a person. With an admin of the shop signed in, `tg_rides_normalize_scheduling` turns
the new ride into a search without a driver, `complete_ride_and_pay` refuses, and
`enforce_ride_transition` and `enforce_ride_update_columns` refuse too.

1. **The yes is recorded** (who, when, the quote, the hold of the return) in one short
   transaction. The state stays `waiting`, `support` or `held` for the driver.
2. **A job without a session makes the move**, once a minute, in one transaction and with
   the authorization as its key: running it again finds the return already made. If the
   service was turned off meanwhile (00816), or anything else refuses, the parcel goes to
   `support` with the reason and nothing is charged.

The return keeps the `customer_id` of the first ride. `accepted_at`, `pickup_at` and the
vehicle are set, and its estimate snapshot carries the 15% like any booking of the pilot
(S7). While the two rides are swapped the driver is free for an instant:
`trg_redispatch_searching_on_ride_freed` (00388) has to skip it by a transaction flag,
or it offers them another ride.

Nobody accepts a return, so the message with the code does not go out by itself. S13a
sends it to the contact phone of the business (a place has no phone of its own), and
`get_business_parcel` shows it to the admins and to who follows the shipment today: who asked for it, or who was named after they left (00872).

## States

One row per shipment, only for the ones that had a problem. `to_pickup` and `on_board`
are no row: the ride says which.

| State | What it means | Who moves it here | Waits |
| --- | --- | --- | --- |
| `to_pickup` | Before the driver has it | — | — |
| `on_board` | The driver has the parcel and nothing is wrong | Pickup | — |
| `at_door` | The driver is at the destination and nobody receives it | The driver, near the destination | 5 minutes |
| `waiting` | Reported. The shop decides | The driver: nobody there, after 5 minutes and two calls without an answer; or the recipient refused it, near the destination | 30 minutes |
| `support` | Support decides | The clock, 30 minutes after `waiting`; or the driver, at any moment, when they cannot go on | — |
| `held` | TriciGo keeps it ("kept by support"). The driver hands it over as the instructions say | Support | — |

How it ends. In all three the ride leaves the driver's screen:

| End | Who | Trip out | Return |
| --- | --- | --- | --- |
| Delivered, from `on_board`, `at_door`, `waiting` or `support` | The driver, with the code and the photo, as always | Charged in full | — |
| `return_authorized`, then `returned` when the second ride is delivered. From `waiting`, `support` or `held` | An admin of the shop; or support, with the shop's yes on record or once the 30 minutes of the shop are over | Charged in full when it is authorized | Its own hold, charged in full when it is handed back |
| `in_custody`. From `support` or `held` | Support, when TriciGo has the parcel | Charged in full | — |

The first ride ends `completed`, not `canceled`: it was driven and it is charged, and
the driver's earnings, the receipt and the statement read completed rides. So S13a has
to let it finish without the delivery code and photo
(`tg_rides_require_delivery_proof`), and nobody may read "Paquete entregado" about it:
the push and the SMS (`notify_ride_status_change`, `notify_ride_status_sms`), the receipt
by mail (`trg_send_delivery_receipt`), the recipient's page and the rider app.

**Only one end wins.** Every end locks the ride first and looks again. A return or a
custody is refused once the code was accepted (`delivery_otp_validated_at`), and
`validate_delivery_otp` takes the same lock and refuses the code in `held` or on a ride
that ended. Without that, a recipient who shows up at the last minute and a shop that
says "bring it back" could both be told yes.

`on_board` is a ride `in_progress`: with the driver still at the shop the parcel is in
`to_pickup`, whatever they have in their hands. Support can also move a parcel from
`on_board`, `at_door` or `waiting`, when the driver calls instead of using the app.

**Who hears about it.** Reaching `support` alerts the team the way a request for help
does (00628). When support answers, writes instructions, or the return is made, the
driver gets a push: the app asks every 15 seconds only while it is open.

The ride stays `in_progress` meanwhile, so the driver gets no other offer while they
have the parcel.

## Functions for the driver

All `SECURITY DEFINER`, `EXECUTE` only for `authenticated`. The caller is the driver of
the ride (`driver_profiles.user_id = auth.uid()`); for anybody else the reader gives
`null` and the others refuse. Every one answers with the same object as the reader, so
an action whose answer was lost is repaired by reading again. All of them can be
repeated: the same call in the state it leads to changes nothing and answers the state.

```
get_driver_parcel(p_ride_id uuid)                                        -> jsonb | null
driver_start_absence(p_ride_id uuid, p_lat float8, p_lng float8)         -> jsonb
driver_log_failed_contact(p_ride_id uuid, p_attempt_id uuid)             -> jsonb
driver_report_parcel(p_ride_id uuid, p_reason text, p_note text, p_lat float8, p_lng float8) -> jsonb
```

`null` means that this is not a shipment of the pilot (it has no hold).

```
{
  "ride_id": "…",
  "kind": "delivery" | "return",
  "state": "to_pickup" | "on_board" | "at_door" | "waiting" | "support" | "held",
  "wait_left_s": 214,          // at_door and waiting: seconds left by the server's clock, 0 when over; else null
  "failed_contacts": 1,        // calls without an answer
  "contacts_needed": 2,
  "instructions": "…" | null,  // written by support, for the driver
  "driver_share_cup": 850      // what the driver gets for this trip
}
```

Seconds left and not an hour: many phones in Cuba have the clock an hour off. The app
only counts down; the server decides with its own clock.

- **`driver_start_absence`**: the ride is `in_progress` and the driver is within 100 m of
  the destination, by the position sent or by the trail of this driver (the rules of
  `update_ride_status_v2`, 00692). It records the arrival and never marks a delivery.
- **`driver_log_failed_contact`**: only in `at_door`. The app makes the id when it opens
  the dialer and sends it when the driver says that nobody answered. The same id counts
  once, however many times it arrives. Opening the dialer counts nothing.
- **`driver_report_parcel`**, by reason:
  - `nobody_there`: from `at_door`, with 300 seconds or more and two failed contacts. To `waiting`.
    It records the position. If it is known and more than 100 m away: `parcel_too_far`. Without one it is
    accepted, and that is recorded too: the arrival was already proved.
  - `refused`: from `on_board` or `at_door`, near the destination. To `waiting`.
  - `cannot_continue` (breakdown, accident, safety, a wrong address too far from the pin):
    from anywhere, `waiting` included, with a note of 3 to 500 characters. To `support`.
  - On a return, the three go to `support`.

A refusal is `P0001` with a text for the person in `MESSAGE` and the code in `DETAIL`:

| DETAIL | When |
| --- | --- |
| `parcel_too_far` | More than 100 m from the destination |
| `parcel_no_position` | Neither the call nor the trail says where the driver is |
| `parcel_wait_not_over` | Less than 300 seconds |
| `parcel_contacts_missing` | Less than two failed contacts |
| `parcel_note_required` | The note is missing or too long |
| `parcel_changed` | The parcel or the ride is in another state: the app reads again |
| `parcel_not_yours` | The caller is not the driver of the ride |

## Canceling

After pickup, `cancel_ride` and `driver_cancel_ride` refuse a shipment of the pilot, for
the requester and for the driver, with `{"error": "parcel_on_board", "status": …}`. The
new app does not offer the button; an older one shows that it could not cancel.
`admin_cancel_ride` refuses too: support uses the ends above. The requester's screens
(S9, S10) need their own text for this refusal. Before pickup nothing changes.

## The driver's share

The pilot keeps 15% whatever `platform_config.commission_rate` says, and the app works
out the driver's amount from that setting until the ride is charged. So the server says
it, from the 15% that S7 stores in the estimate snapshot: `driver_share_cup` in
`get_driver_parcel`. The trip shows it instead of its own figure. The offer needs
nothing: it shows the total, never the driver's part. What was really charged is still
read from the `final` snapshot.

S7 also requires the recipient's phone: without it the driver cannot make the two calls.

## The money of a return

Eduardo's answers of 28 December. They win over anything above that says otherwise.

- **The business pays the return, also the one support orders** because nobody answered
  in 30 minutes. It has its own price and its own charge: the distance of the way out, at
  the rates and the weather of the moment.
- **What the balance does not cover is owed**, and shares one limit per business with the
  waits at the shop that are not paid: 5,000 CUP (`pending_limit_cup`). TriciGo pays the
  driver in full meanwhile. The wait for an absent recipient costs nothing in the pilot.
- **A return that passes the limit is not authorized.** With 4,800 CUP pending and 700
  uncovered, 500 are missing. Support keeps the parcel (`held`) until the business tops up
  enough or a super admin raises the limit. Price, balance and limit are read again, with
  the accounts locked, when it is authorized.
- **At the limit no new shipment is booked** until the whole debt is paid with
  `pay_business_pending`. A top-up alone, a part of the debt or a higher limit does not
  open it. It does not matter what took the business there: a charge, a return that was
  authorized and is not charged yet, or a lower limit. What is paid is what is charged
  already: a return still on its way does not keep a business that owes nothing closed,
  unless it fills the limit alone. If that return is not made and nothing is owed, it opens.
  A parcel already on board can still come back.
- **The wait of a driver at the shop counts while it runs**, up to that moment and with the
  rules of its charge. If the shop cancels, or another driver has to come, that wait is not
  charged; but if it had filled the limit and the business owes something, it stays closed
  until it pays.
- Nothing charges this debt by itself, and it is apart from the recovery of a
  recharge that was returned (TG-493).

| For | Function |
| --- | --- |
| The shop and the team | `get_business_parcel`, `get_business_parcel_states` (a list, 200 at most), `get_business_return_quote`, `authorize_business_return`, `get_business_pending` |
| The shop | `pay_business_pending` |
| The team | `admin_open_business_parcels`, `admin_update_business_parcel`, `admin_take_business_parcel` |
| A super admin | `admin_set_business_pending_limit` |

`packages/api/src/services/business-parcel.service.ts` calls them.

## What this leaves to decide

1. **The driver's 35 minutes.** Nothing pays the wait at the door or for the answer of
   the shop. Measure how often it happens before deciding.
2. **The terms of the business** have to say that it pays a return it did not answer
   about, before the first company is in the pilot.
3. **After `in_custody`** the way back of the parcel is arranged outside the app.
