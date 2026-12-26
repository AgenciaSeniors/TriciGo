# Business shipments pilot (TG-5) · Independent review of the plan

Date: 2026-12-23. Reviewed:

- **Plan:** `docs/superpowers/plans/2026-12-21-tg5-business-deliveries.md`
  at `0bf4d21a71e88f185a2aa4a6b9cff0d2ccdc87c9` (branch
  `codex/tg-5-locales-mensajeria-c25`). Cited below as "plan:line".
- **Requirements:** `docs/superpowers/specs/2026-12-19-locales-mensajeria-design.md`
  at the same commit. Cited as "spec:line". They are approved and are not
  under review.
- **Code:** `origin/master` at `3723fd95550bce255bb8934a5f8a1a9f1f78027b`.
  The plan was checked against `757db753`.

Migrations are cited by number. "00625:166" means line 166 of
`supabase/migrations/00625_*.sql`.

## Verdict

**BLOCKED.**

What the plan says about today's code is right: every premise I ran
reproduced, and its own commands pass on today's master. It is blocked
because it leaves out seven things that would lose the shop's or the
driver's money, or a parcel, and two of them cannot be coded until the
product owner answers a question.

P1 blocks the slices that touch it, not the whole project. Slice S1 (the
pilot switch and the closed doors) needs no decision and can start now.

| | Finding | Blocks |
| --- | --- | --- |
| P1-1 | The person who declares the price is not the person who pays it | S5, S7 |
| P1-2 | A shop in Havana has no way to add funds | S4, S15 |
| P1-3 | Settlement can fail in silence: delivered, nobody charged, driver unpaid | S6, S8 |
| P1-4 | The old ways of booking stay open for a pilot shop | S1 |
| P1-5 | The hold has no definition, and today's gate would count it twice | S6, S7, S8 |
| P1-6 | The shipment belongs to the employee, so a former employee keeps it | S9 |
| P1-7 | After pickup there is no state for a parcel that was not delivered | S13 |

## What the plan gets right

These were run or read, and the plan can keep relying on them.

- Two companies with one creator spend from one wallet (plan 445.1).
- The 100 fee under a 10% default and the 950 fare under a 20% default
  (plan 447.5), the 11 and 17 for the ties 70 and 110, and the 77,000 and
  154,000 CUP credits to one wallet (plan 445.5).
- Refunding the first intent twice posts one reversal.
- The race for the last fare is already won by exactly one booking.
- The completion trigger runs once per shipment. A second completion is
  refused and posts nothing.
- The web list stops at 20 members and the panel asks for 50.
- `/book` keeps the recipient and parcel when the company changes: the
  handlers at `apps/web/src/app/book/page.tsx:2308` and `:2326` set only the
  company and the payment method. Read, not run in a browser.

## How a company shipment is charged today

The plan refers to this path in several places without describing it. The
findings depend on it.

1. The driver's app calls `complete_ride_and_pay` (last body: 00744). For
   `payment_method = 'corporate'` it moves no money (00537:809 is a `NULL`
   branch).
2. Its own `UPDATE rides SET status = 'completed'` fires
   `trg_corporate_ride_completion`, which runs
   `handle_corporate_ride_completion` (00447) **in the same transaction**.
   That function debits the creator's `corporate_cash` wallet, credits the
   driver and the platform and writes `corporate_rides`.
3. It takes locks in this order: ride, creator's wallet, driver's wallet,
   platform's wallet (00447:116-118), then the `corporate_accounts` row for
   `current_month_spent` (00447:139).
4. All of it runs inside `EXCEPTION WHEN OTHERS THEN RAISE WARNING`
   (00447:142). Any error undoes the money and leaves the ride `completed`.
5. The gate that checks funds, `tg_rides_validate_corporate` (00625, 00722),
   runs on insert and again on every change of the company, the payment
   method or the estimate. It locks the creator's wallet.

Nothing is held today. The gate subtracts the estimates of the rides in
progress each time it runs. So "what happens to the hold when the driver
cancels" has an answer today (it stops counting when the ride ends) and will
need a new one as soon as the pilot stores holds.

## Findings

Severity: **P1** blocks building the slices named. **P2** must be fixed in the
plan. **P3** is minor.

### P1-1 · The person who declares the price is not the person who pays it

The server never calculates a fare. It has a floor and a ceiling. The price
and the bad-weather multiplier come from the client
(`packages/api/src/services/ride.service.ts`), the ceiling uses the route
times 4 plus 5 km (00725:418) and the client's own multiplier, clamped to
1 to 3 (00725:346).

For a personal ride that is tolerable, because whoever declares the price pays
it. In the pilot the employee declares it and the shop pays. The driver gets
85% of it.

Run on the real trigger, moto shipment, 3.0 km in a straight line, honest
price about 1,486 CUP:

| Declared | Multiplier | Result |
| --- | --- | --- |
| 789 | 1 | accepted |
| 1,700 | 1 | accepted |
| 15,000 | 1 | accepted |
| 25,000 | 1 | refused, `fare_above_ceiling` |
| **45,000** | **3** | **accepted** |
| 90,000 | 3 | refused, `fare_above_ceiling` |

An employee and a driver who agree can move the shop's balance to the driver
in one shipment. The plan asks to "recheck current quote" (plan:76) without
saying against what: there is nothing on the server to check it against.

**Change.** Add to TG-445: "The server issues the quote. A function computes
route distance, price and weather multiplier, stores them with an id, the
company, the requester, the endpoints, the vehicle and an expiry, and returns
the id and the price. Booking takes the quote id. It never accepts a fare, a
distance or a multiplier from the client." Say where the route comes from
(today only the client asks for it), so this is an Edge Function plus a table.
Test: a booking with a tampered fare has no field to put it in, an expired
quote is refused, and a quote of shop A cannot book for shop B.

### P1-2 · A shop in Havana has no way to add funds

- Card payments refuse Cuba with 451 `region_unsupported` in both functions:
  `create-netopia-payment-intent/index.ts:294` and
  `create-stripe-payment-intent/index.ts:43,106`. The plan keeps the region
  checks (plan:107), which is right.
- The only other way to credit is `admin_adjust_wallet`. It takes a user id
  and looks for that user's wallet (00468:55). With a separate account per
  business it cannot reach it.
- `/profile/corporate` does not warn about the region. Only `/wallet` and
  `/recargar` do.

The pilot is five businesses in Havana (spec:134). As written, none of them
can put money in, unless somebody abroad pays by card from an account that
administers the shop.

**Change.** Decide D1 first. Then add to TG-445.5: "A platform admin credits a
business account against a received payment. The function takes the company,
the amount, the payment reference and a key, refuses a repeated key, refuses
the caller's own company and writes `admin_actions`." Move card recharges
(445.6) off the critical path unless D1 chooses them.

### P1-3 · Settlement can fail in silence

The settlement of a company ride swallows every error (00447:142). The only
trace is a WARNING in the Postgres log. There is no retry and no alert.

It can already happen with today's code. `revalue_anchored_wallets()` runs every
night and locks wallets by id (00458:147) in one transaction, and a company
completion locks the shop first and the driver second. When the driver's
wallet has the lower id they deadlock, and the completion can be the victim.
I forced the timing with a third session holding the driver's wallet for
1.2 s:

```text
completion: WARNING: handle_corporate_ride_completion failed ... 40P01 deadlock detected
completion: complete_ride_and_pay success=true
ride=completed final=1000 company=5000 driver=0 platform=0 ledger_txns=0 corporate_rides=0
```

The parcel was delivered, the shop was not charged, the driver was not paid,
and no table says so.

The plan makes it more likely. "Lock membership, pickup and funding records in
fixed order" (plan:75) does not name the order. If booking takes
`corporate_accounts` before the wallet, which is the natural reading, it is
the reverse of 00447:116-139. Run with the default `deadlock_timeout`, a
booking that held the company row and then asked for the wallet gave the same
result as above.

The plan also says "locked terminal transition owns the one settlement"
(plan:143) without saying which function that is or what happens when it
fails. "Prevent both debits from posting" (plan:144) guards against charging
twice. Nothing guards against charging zero times.

**Change.** Add to TG-445 and TG-447:

1. The lock order, by name, for every function of the pilot: ride, business
   account, driver's wallet, platform's wallet, company counters. Booking
   reads membership and pickup with `FOR SHARE` and never locks
   `corporate_accounts` before the business account.
2. How the nightly revaluation fits. Business accounts in fixed CUP (D2) stay
   out of it, but the driver's and platform's wallets are still in it.
3. One settlement function for pilot rides, called where 00447 is called
   today. 00447 skips pilot rides.
4. A failed settlement writes a row that survives, retries by cron with the
   same idempotency key, and alerts through the existing watchdogs. The
   delivery itself is never undone.
5. Tests with two real sessions: booking against completion, revaluation
   against completion, and a forced failure followed by one retry that
   charges once.

### P1-4 · The old ways of booking stay open for a pilot shop

"Never retry through legacy personal booking" (plan:85) is about the new web
form. It does not stop anything else. An approved pilot company is an ordinary
`corporate_accounts` row, so the installed apps, `/book` and a direct call to
the API keep working with it.

Run against 00625 with the production body:

- Any active employee inserted a **passenger** ride charged to the shop with a
  plain `INSERT` into `rides`. Accepted. There is no booking permission to
  check, because the grant exists only in the new operation.
- A shop admin added an employee with `is_active = true` by a direct insert
  into `corporate_employees`. The policy allows it (00434:184). The
  invitation (plan:52) is skipped.
- That employee can then book, because the old gate checks membership only.

So the three things the owner wants kept apart (accepted, active, allowed to
book) are one thing for anyone who does not use the new page.

**Change.** Add to TG-444, before anything else:

1. A pilot flag on the company that only a platform admin can write, false by
   default, protected on insert and update by
   `tg_corporate_accounts_protect_*`.
2. `tg_rides_validate_corporate` refuses every ride charged to a flagged
   company unless it comes from the pilot operation. Say how it knows. The
   pattern in this repository is a transaction setting that only the
   SECURITY DEFINER operation writes.
3. A flagged company takes no direct insert into `corporate_employees`.
4. The refusal uses a `DETAIL` that starts with `corporate_`. The installed
   apps already show the server's message for those
   (`packages/api/src/services/_corporate-rides.ts`), so old versions explain
   it without an update.

### P1-5 · The hold has no definition, and today's gate would count it twice

The plan uses holds everywhere ("available funds net of active holds",
"reservation", "release 10") and never says where they live, who releases them
or when.

- `wallet_accounts.held_balance` looks like the place. Today's gate subtracts
  `held_balance` **and** the estimates of the rides in progress (00625:199).
  Run: 2,000 funded, one shipment of 1,000 held, second shipment of 1,000
  refused.
- `corporate_cash` funded by card follows the dollar. Run: 1,000 CUP funded at
  980, a shipment of 900 in progress, rate moves to 800. The nightly job left
  816 in the account, below what the gate had promised to the shipment.
- The gate reruns when the estimate changes. Run: an employee removed with a
  shipment on the way made the next estimate change fail with
  `corporate_not_employee`, and a suspended company with
  `corporate_not_approved`. When the change comes from adding a stop, the
  error is swallowed (00341, `WHEN OTHERS`), so the stop is added and never
  charged.

**Change.** Define the hold in TG-445 as a row per ride: business account,
amount, state (`active`, `captured`, `released`), unique by ride. Available is
the balance minus the active rows. Exclude pilot rides from the sum in 00625.
Release from one trigger on the ride's terminal state, not from each caller.
And put this table in the plan:

| What happens | Hold |
| --- | --- |
| Booking fails at any step | Never existed (same transaction) |
| Nobody accepts, a new dispatch round starts | Stays |
| Driver cancels before pickup, 00753 looks for another | Stays |
| Driver silent 12 minutes, ride released, later returned (00686) | Stays |
| Support reassigns or releases the ride | Stays |
| Requester, shop admin or support cancels before pickup | Released once |
| Search dropped by `cleanup_orphan_searching_rides` | Released once |
| Scheduled shipment | See P2-10 |
| Delivered | Captured, difference released |
| Not delivered after pickup | See P1-7 and D4 |
| Company suspended or employee removed with a shipment on the way | Stays, and the shipment can finish |
| Settlement failed | Stays until the retry captures it |
| Ride deleted or account deleted | See P2-4 |

### P1-6 · The shipment belongs to the employee

`rides.customer_id` is the employee. Access, cancellation, notifications and
the tracking link hang from that column. Removing the membership changes none
of them.

What a former employee keeps, with the rule that gives it:

| Can still | Rule |
| --- | --- |
| Read the ride and change the client columns | 00001:583, 00001:586 |
| Read the recipient's phone and the delivery code | 00511:96, 00511:135 |
| Cancel the shipment | 00726:403 |
| Create a new tracking link after the admin revokes it | `share_token` is a client column in 00634; `ride.service.ts:3199` |
| Receive every push and the driver's calls and chat | the ride's `customer_id` |

What the shop admin can do today: nothing. No policy lets a company admin read
a colleague's ride, and `cancel_ride` accepts only the customer or the driver.
Only the requester's app keeps a search alive (00269:168, P2-7).

The plan states the result ("the shop administrator can find the shipment
immediately and manage the recipient link", plan:47) and lists tests. It has
no mechanism, and "invalidate the employee's cached reads" (plan:46) does
nothing about the server.

**Change.** Choose one in the plan. My recommendation is the first:

1. **Keep the requester and add the shop.** A pilot ride stores the company
   and who created it. The readers and actions for pilot rides are new
   functions that check the current membership. The base policies and
   `get_delivery_details_for_ride`, `cancel_ride`, the link writers and the
   chat refuse the requester of a pilot ride who is no longer an active
   member. On removal, the shipment gets a new contact person in the shop for
   pushes and calls.
2. **Change `customer_id` to the admin at handoff.** Smaller, but it takes the
   admin's single active slot (00769), rewrites who asked for it, and fails if
   the admin already has a shipment.

Test directly in SQL as the former employee: the ride, the details, the code,
cancel, new link, chat. Each one must be refused.

### P1-7 · After pickup there is no state for an undelivered parcel

TG-447.3 and 447.6 describe a return, custody and an escalation. The ride has
no state for any of them, and two existing paths go around them:

- `in_progress` to `canceled` is open to the customer **and the driver**
  (00486:37). `cancel_ride` moves no money. So after pickup either side can
  end the shipment for free: the hold is released, the driver is not paid for
  the trip, and the record says "canceled" while the parcel is still on the
  motorcycle.
- Completing needs the recipient's code and the photo. If nobody is there, the
  driver has no way to finish. Cancelling is the only button that works.

The plan says "Require prior authorization before returning" (plan:154) and
"apply the existing cancellation policy once" (plan:153). The existing policy
is about reputation and offers. It says nothing about paying for a trip that
was made.

**Change.** Decide D4. Then add to TG-447: for pilot rides nobody can use the
plain cancel after pickup. The states of a parcel that was not delivered
(waiting, return authorized, returned, kept by support), who can move each
one, what is charged in each one, and what the driver sees. A return is its
own record with its own price and its own hold, linked to the first. It needs
an app update for drivers (OTA): say what an old driver app does, which is to
show the cancel button and receive the refusal.

### P2-1 · A dispute refunds the employee, not the shop

`process_dispute_refund` credits `customer_cash` of the ride's customer
(00187:97). Run with a settled company shipment and a refund of 1,000: the
employee's personal wallet gained 1,000 and the shop gained nothing.

**Change.** Add to TG-447.3: for pilot rides the refund goes to the business
account with a unique reference. An employee cannot open a dispute that pays
them.

### P2-2 · Name the mechanism of the 15%

The plan says which calculations to audit (plan:166) and not what to do. Two
obvious choices fail:

- Setting the company's rate to 15% gives 100 to the platform when the default
  is 10%, and lowers the fare to 950 when the default is 20%. Run, and as the
  plan says.
- A new payment method (`'business'`) falls into the cash branch of
  `complete_ride_and_pay`. Run: the driver was debited 150 as
  `cash_commission` and the shop was not charged.

What works: keep `payment_method = 'corporate'`, leave the company rate empty
and store `default_commission_rate_snapshot = 0.15` in the estimate snapshot
when booking. Run: 1,000 gives 850 and 150 with the platform default at 10%,
15% and 20%, with no change to legacy rides.

**Change.** Write that mechanism in 447.5. Add that the driver's app computes
what it shows from `platform_config.commission_rate`
(`IncomingRideCard.tsx:153,240`, `DriverTripView.tsx:396`, `trips.tsx:118`,
`TripCompleteView.tsx:79`), so with another default it would show a different
amount from the one paid.

### P2-3 · Charging above the hold has no home

Run with a balance of 100, an estimate of 80 and 30 of waiting: the existing
settlement charged 110, left the shop at −10 and paid the driver 93. That is
the credit the owner excluded. Approved behavior: the extra 30 needs approval
and funds (spec:109).

Two sources of extra are open today: waiting, and up to 3 stops added after
booking while the ride is not finished (00655).

**Change.** In TG-447.2: the settlement captures at most the hold. The rest is
a pending extra, in its own row, with its own approval and its own idempotency
key. Say who pays the driver meanwhile (D3), and whether stops can be added to
a pilot shipment after booking. I recommend not, for the pilot.

### P2-4 · The shape of the business account, and everything keyed by creator

The plan proposes "a separate ledger-backed account per business" (plan:66).
Run on `wallet_accounts`:

- A second `corporate_cash` row for the same user breaks `UNIQUE (user_id,
  account_type)` (00001:178).
- Making that index partial breaks `ensure_wallet_account`, whose
  `ON CONFLICT (user_id, account_type)` no longer finds it (00591:184).
- A row with `user_id NULL`, a `corporate_account_id` column and its own
  unique index works, and the helper keeps working.

Every place below finds the company's money through its creator and must learn
the business account or be closed to it: 00447 (settlement), 00624 (balance
reader), 00625 and 00722 (gate), 00300 and 00471 (credit), 00467 and 00639
(refund), 00468 (manual credit), 00458 (revaluation), `_corporate-balance.ts`,
`wallet.service.ts`, `admin.service.ts`, the panel's `AdjustWalletModal.tsx`,
the app's `corporate.tsx` and `notify-business-movement/index.ts:177`.

One is dangerous by itself. When a person deletes their account, every positive
wallet of theirs goes to the platform (00449:40), and nothing checks whether
they own a company. Run: the shop went from 4,000 to 0 and the platform kept
it.

**Change.** Put the shape and the list in 445.1. Add: a creator with an active
company cannot delete the account until the company has another owner or is
closed with its balance settled by support.

### P2-5 · A recharge under 10 USD is charged and never credited

The provider charges net plus fee, and the fee is at least 0.50 USD
(`create-netopia-payment-intent/index.ts:475`). `process_recharge_payment`
compares the amount in the notification with the net amount and allows 5%
(00300:78,116). Run: 0.01, 1, 5 and 9.99 failed to credit; 10, 20, 99.99 and
100 were credited. This assumes the notification carries the amount charged. I
could not confirm that with the provider.

Also, the message of that branch fails on its own:
`unrecognized format() type specifier "."` (00300:118).

The company path is also excluded from the limit of recharges per hour
(`create-netopia-payment-intent/index.ts:480`), because until now it had a
maximum. The approved conditions remove the maximum, so nothing is left to
stop a stolen card.

**Change.** In 445.6: compare against the amount charged, test the seven
amounts above through the credit function and not only through the form, and
add the control that replaces the maximum (D1).

### P2-6 · Refunds and chargebacks after spending

- Stripe: `process-stripe-webhook/index.ts:28` answers 200 to every event
  except the completed checkout. A refund or dispute at Stripe never reaches
  the ledger.
- NETOPIA: for a company the full amount is debited and the balance can go
  negative with no alert. The shortfall branch covers only `customer_cash`
  (00639:161). Run: a recharge of 200 USD, the whole balance spent, then the
  refund of that recharge: −154,000, no message in the intent, 0 alerts.
- Both assume the whole recharge comes back. A partial refund is not
  modelled.

**Change.** In 445.5: the same shortfall record and alert for business
accounts, block new bookings while the balance is negative, and either handle
Stripe refunds and disputes or keep Stripe off for the pilot.

### P2-7 · The search ends about ten minutes after the tab closes

`cleanup_orphan_searching_rides` cancels a search that nobody refreshed for
`searching_abandon_seconds` (600). Only the requester can refresh it
(00269:168), and the web does it only while the tab is open
(`apps/web/src/hooks/useSearchingRide.ts`). A shop assistant who books and
closes the laptop loses the shipment. Read, not run.

**Change.** In 446.2: a pilot search stays alive for a fixed time set in
configuration, without the tab. At the end it is canceled with a reason, the
hold is released and the shop is told.

### P2-8 · What the recipient's link and message reveal

- The recipient's SMS carries the link **and** the delivery code
  (`supabase/tests/00718/run.sh:64`), and the employee's first name. The plan
  says never to bundle the code with the tracking URL (plan:133) and never to
  expose staff (plan:124), and does not mention this message.
- `get_public_delivery_by_token` returns `customer_first_name`, which in the
  pilot is the employee.
- Completion writes a **new** token (00537:590). Run: the recipient's link
  stopped working at delivery, just when they may want the receipt. The other
  way round, a link the admin had revoked became a live link again at
  completion, with a token nobody in the shop has seen.
- The message is sent once per ride. After a revocation there is no second
  message with the new link.

**Change.** In 446.3 and 446.5: for pilot rides the message and the page show
the shop's name, the code goes in its own message, completion keeps the token
and a revoked link stays revoked, and a new link can be sent again with a
limit.

### P2-9 · Employees can already read the budget

Every active employee can read the whole company row, budget and month's
spending included (00027:107). Run as `authenticated`:
`monthly_budget_trc = 1500, current_month_spent = 300`. The refusal text says
it too: "al presupuesto mensual de la empresa le quedan 1500 CUP" (00625:183).

Plan 444.6 covers the response of the new route. The table stays open.

**Change.** Add to 444: for pilot companies, employees read a reader with the
name, logo and permissions. The refusal says that funds or budget are not
enough, with no figure.

The yes-or-no answer about funds still reveals the balance to anyone who asks
enough quotes with different prices. *(Corrected on 24 December.)* This point first
said that a limit of quotes per hour is enough. It is not: about sixteen quotes at
different distances find a balance of 5,000 CUP to the peso. If an employee must not
be able to work it out, the quote has to say nothing about funds and the refusal
arrives when they confirm. Eduardo decides.

### P2-10 · "One active shipment" has two gaps

Run on the 00769 index:

- Scheduled shipments do not count until their search opens. Three were
  accepted for the same employee.
- A personal ride of the employee uses the same slot, so the shop's booking
  fails with `rides_one_active_per_customer_slot` while the employee is
  travelling.

**Change.** Say in 445.3 that the pilot has no scheduled shipments, or that
they count and hold funds from the start. Decide D6 for the second. In both
cases the message says what is in the way.

### P2-11 · New tables and the rest of the system

- `anonymize_user_references` (00496, 00657) finds by itself every foreign key to
  `users` that is not CASCADE and moves it to the anonymous user, so the new
  tables need no registration. *(Corrected on 24 December: this point first said
  that they did.)* What can still stop an account deletion with
  `deletion_incomplete` is a unique key that includes the user: the second person
  to leave collides with the first. Invitations, grants and claims have to leave
  that user out of theirs, as 00657 does.
- Recipients are not users. The plan stores their name, phone and address in
  intents and receipts and sets no retention.
- Support cannot change the vehicle of a shipment or of a company ride
  (00628:371-375). Say whether that is fine for the pilot.
- `create_ride_with_delivery` is being rewritten on another branch
  (`claude/guest-booking-rpc-readable-columns`, migration 00805). Whoever lands
  second must start from the other's body.

**Change.** Add the four points to "Rollout and verification".

### P2-12 · The invitation needs its rules

"An invitation to a TriciGo account" (plan:52) leaves open which phone counts,
what happens if that number has no account and who pays the SMS.
`users.phone` does not prove ownership (00599). Fleets already solved this:
`_user_id_by_verified_phone` (00598) and the fleet invitations of 00676.

**Change.** In 444.5: reuse that pattern. The invitation is stored by number,
binds only to the account that confirmed that number with a code, creates
neither membership nor permission until accepted, expires, and answers the same
to the admin whether or not the number has an account. Limit invitations per
company per day.

### P3 · Minor

1. **Master moved.** Eight commits since `757db753`. TG-251 is merged
   (#2029, migration 00796), so "Reconcile the decision on TG-251" (plan:34)
   is settled: remove it or say how the pilot uses those answers. Numbers
   00798, 00799, 00805 and 00810 are taken on open branches.
2. **Counts.** Web is now 104 tests, client 22 (plan:234 says 100 and 20).
3. **The case of 70.** Today's completion charges the price agreed plus
   waiting, never less (00537:499). A final fare of 70 on an estimate of 80
   cannot come from it. Keep the test and say it is synthetic, or say what
   lowers the price.
4. **The fixtures are not in the repository.** The plan's figures (100, 950,
   77,000, 154,000) come from "the isolated legacy fixture" that nobody else
   can run. Commit it with the first slice that uses it.
5. **Allowed hours** are checked only in the client, with the phone's clock
   (`corporate.service.ts:507`). Move them to the server or leave them out of
   the pilot.
6. **Rounding.** The ties give 11 and 17 with `numeric` and 10 and 16 with
   `double precision`. Say `numeric`.
7. **No free text in the message to the recipient.** Reuse
   `_third_party_person_name` for every name that goes out by SMS.

## Slices

Each one is a day of review for one person. "Mig" says whether it needs a
migration.

| | Ticket | What it delivers | Mig | Needs | Decision |
| --- | --- | --- | --- | --- | --- |
| **S1** | 444 | Pilot flag that only a platform admin writes, off by default. Old booking and direct staff insert refused for flagged companies (P1-4). Rehearsal with today's behavior unchanged for everyone else | Yes | — | — |
| **S2** | 444 | Invitations by confirmed phone, accept, revoke, expire. Members with pages and real counts (P2-12) | Yes | S1 | — |
| **S3** | 444 | Branches and pickups. Booking permission separate from membership. Company reader without money for employees (P2-9) | Yes | S1 | — |
| **S4** | 445 | Business account in the ledger, its reader and statement, credit by staff with receipt, creator's deletion (P1-2, P2-4) | Yes | S1 | D1, D2 |
| **S5** | 445 | Quote issued by the server with id and expiry (P1-1) | Yes, plus Edge Function | S1 | — |
| **S6** | 445 | Hold rows, release trigger, lock order written down, tests with two sessions (P1-5, P1-3) | Yes | S4 | — |
| **S7** | 445 | Booking in one transaction with its own key. Recovers a lost answer. Service in `packages/api` | Yes | S3, S5, S6 | D6 |
| **S8** | 447 | Settlement: 15%, capture once, failed settlements recorded and retried, extra left pending (P1-3, P2-2, P2-3) | Yes | S6 | D3 |
| **S9** | 446 | Shop's reader of shipments, handoff, revoke, cancel before pickup, search without the tab (P1-6, P2-7) | Yes | S7 | D5 |
| **S10** | 446 | `/negocios`: shop, pickup, parcel, quote, confirm, recover | No | S7 | — |
| **S11** | 446 | Recipient's message, page and token for pilot rides (P2-8) | Yes | S1 | — |
| **S12** | 446 | History, filters, repeat, CSV | No | S9 | — |
| **S13a** | 447 | States of an undelivered parcel, custody and return on the server. No free cancel after pickup (P1-7) | Yes | S8 | D4 |
| **S13b** | 447 | The same in the driver's app. OTA after S13a is applied | No | S13a | — |
| **S14** | 447 | Corrections, approval of extras, disputes to the shop, claims (P2-1) | Yes | S8, S9 | — |
| **S15** | 445 | Card recharges: small amounts, control without maximum, refunds and chargebacks (P2-5, P2-6) | Yes, plus Edge Functions | S4 | D1 |
| **S16** | 446, 447 | The first vertical test of the plan (plan:20-25) from end to end, and the panel showing the same numbers. Pilot stays off | No | all but S15 | — |

**In parallel**, after S1:

- People: S2, S3.
- Money: S4, then S6, then S8.
- Price: S5.
- Recipient: S11.

They meet in S7. S9, S10 and S12 go after it, S13 and S14 after S8.

**Shortest path to one shipment from end to end:** S1, S3 with S4 and S5, S6,
S7, S8, S10, S16.

**Two slices never at the same time:** S6 with S8, and S4 with S15, because
they touch the same functions.

**Safe to start first: S1.** It needs no decision. No company has the flag, so
applying it changes nothing for anyone, and it is the one that makes the rest
safe to deploy in parts. S2, S3, S5 and S11 can be written while D1 to D6 are
answered.

## Decisions for the product owner

The approved conditions do not answer these.

**D1. How does a shop in Havana put money in?**
- a) TriciGo staff credit the shop against a payment already received, with
  its receipt and reference. **Recommended.** It works for the five shops and
  needs no provider.
- b) Somebody abroad pays by card for the shop. Needs a way to pay for a shop
  without administering it, and S15.
- c) Lift the region block. Not recommended: it exists for sanctions.

If cards stay on with no maximum, something has to replace it. I recommend an
alert to the team and a hold on the new balance above an amount you choose.

**D2. Is the shop's balance in fixed CUP or does it follow the dollar?**
- a) Fixed CUP. **Recommended.** What the shop paid is what it can spend, and a
  shipment on the way never loses its cover.
- b) Follows the dollar, like today's card recharges. The balance changes
  every night, down included.

**D3. Who pays the driver while an extra is not approved, or if the funds are
gone?**
- a) TriciGo pays the driver 85% of what was agreed on the day and keeps the
  difference pending with the shop. **Recommended**, with a limit per shop.
- b) The driver waits until the shop pays. Drivers will avoid shop shipments.
- c) The driver is paid only for the amount the shop reserved. Simple, and the
  waiting is lost for the driver.

**D4. What is charged when the parcel was picked up and not delivered?**
- a) The trip out in full, and the way back as a second trip, quoted and
  authorized beforehand. After pickup nobody cancels for free.
  **Recommended.**
- b) The trip out in full and the way back free. The driver loses.
- c) Nothing if it was not delivered. The driver loses twice.

If the shop does not answer, support decides and the parcel stays with the
driver until then, as approved. Say also for how long.

**D5. Can the shop admin cancel a shipment that an employee requested?**
- a) Yes, before pickup. When an employee leaves, their shipment continues and
  the admin takes it over. **Recommended.**
- b) No, only the requester or support.
- c) Removing the employee cancels the shipment.

**D6. Can an employee have a personal ride and a shop shipment at the same
time?**
- a) No, as today, with a message that says so. **Recommended** for the pilot:
  it needs no change in dispatch.
- b) Yes. It changes the rule of one active ride and has to be reviewed with
  dispatch.

## Commands run

Everything ran on `3723fd955`, in this container, against local throwaway
clusters. No real database, provider or message.

### The plan's own commands

| Command | Result |
| --- | --- |
| utils: `corporatePolicy deliveryForm` | 40 passed |
| utils: `currency fareCalculator` | 139 passed |
| api: the eight files | 127 passed |
| api: `corporate-funding payment` | 42 passed |
| web: the seven files | 104 passed |
| client: `companyRequestReplay.screen` | 22 passed |
| `grep -n 'v_creator' 00625` | lines 89, 110, 165, 194 |
| `grep -n 'create_ride_with_delivery' ride.service.ts` | the call and its non-atomic fallback |

| Rehearsal | PG 16.16 + PostGIS 3.4.2 | PG 17.12, no PostGIS |
| --- | --- | --- |
| 00625 | `none` fails, migration passes | same |
| 00675 | same | same |
| 00722 | same | same |
| 00733 | same | NOT RUN (its fixture needs PostGIS) |
| 00769 | same | same |
| 00780 | same | same |
| 00793 | same | same |

Each suite had its own cluster. The loop in the plan runs them one after the
other on one, which also works.

### My own checks

Fixture: the scaffold of 00625 with that migration applied, plus the
production bodies from the repository (`complete_ride_and_pay` from
`supabase/tests/00744/live-bodies.sql`, 00447, 00467, 00458, 00591, 00187).
Stubs: weather, exchange rate, trail distance and waiting charge. The money
checks gave the same result on 16.16 and 17.12.

| Check | Result |
| --- | --- |
| Split of 1,000, default 10% / 15% / 20%, company rate empty | driver 900 / 850 / 800 |
| Default 20%, company rate 15% | fare 950, driver 800, platform 150 |
| Default 10%, company rate 15% | driver 900, platform 100 |
| 15% stored in the estimate snapshot, three defaults | always 1,000 / 850 / 150 |
| Payment method `'business'` | cash branch, driver −150, shop untouched |
| Company C, same creator, books with A's 1,000 | accepted; A then refused, `corporate_insufficient_balance` |
| Two sessions, two employees, last 1,000 | one ride; the other refused, `corporate_insufficient_balance` |
| 2,000 funded, 1,000 in `held_balance` and in progress | second 1,000 refused |
| Passenger ride on the shop by any employee | accepted |
| Employee reads the company row | budget and spending visible |
| Shop admin inserts an active employee | accepted |
| Balance 100, estimate 80, waiting 30 | shop −10, driver 93, platform 17 |
| Dispute refund of 1,000 | employee's personal wallet +1,000, shop unchanged |
| Booking holds the company row, completion runs | `40P01`, delivered, nobody charged or paid |
| Nightly revaluation against completion, today's code (PG 17.12) | the same |
| Rate 980 to 800 with a shipment on the way | 1,000 becomes 816, estimate 900 |
| Employee removed, company suspended, then the estimate changes | `corporate_not_employee`, `corporate_not_approved` |
| Second completion | refused, one ledger transaction |
| Link after completion | old one dead; a revoked ride has a live one again |
| Second `corporate_cash` row, partial index, row without user | unique violation; helper broken; works |
| Creator deletes the account | shop 4,000 to 0, to the platform |
| Personal ride active, then a shipment | refused by the slot index |
| Three scheduled shipments, one employee | accepted |
| Recharges of 100 and 200 USD for two shops at 770 | one wallet, 231,000 |
| Refund of the first, twice | one reversal, 154,000 left |
| Chargeback after spending | −154,000, 0 alerts |
| Recharges of 0.01, 1, 5, 9.99 / 10, 20, 99.99, 100 USD | not credited / credited |
| Declared fares on the real 00725 trigger (PG 16.16) | table in P1-1 |

### NOT RUN

- **PostGIS on PostgreSQL 17.** `apt.postgresql.org` is blocked here. 00733 and
  the fare check ran on 16.16 with PostGIS instead. Production is 17.
- **NETOPIA and Stripe.** No real payments. P2-5 assumes that the notification
  carries the amount charged.
- **The state of production.** Forbidden for this review. Whether every
  migration named here is applied, and whether the bodies match, is unchecked.
  The fixtures use the bodies in the repository.
- **Browsers, phones and the driver's app.** Read, not run.
- **The search cleanup (P2-7) and adding a stop after booking (00655, 00341).**
  Read, not run.
- **How often the deadlock of P1-3 happens.** I forced the timing. It proves
  the path and the result, not the frequency.
- **The full test suite and type check.** This branch adds only this document.
