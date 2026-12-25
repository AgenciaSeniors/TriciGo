# TG-486: choose who pays the ride, the rider or their company

## The fault

The rider app can charge a ride to a company, and no screen offers it. The choice was lost in the redesign of
12 April 2026 (`7457c3067`): the booking sheet kept reading the companies of the rider and showed none. The web
has it in `/book`. In production no company is approved yet, and no ride was ever charged to one.

## What the rider gets

Only who works for an approved company sees "Cobrar a", above the payment methods, with "Personal" and each
company. With a company chosen:

- the sheet says "Cobro a cuenta de <empresa>" by the button, always in view, whatever part of the list is on
  screen. When there is a reason not to pay, the reason names the company and takes that line: with large letters
  there is no room for both. The search and the trip say "Lo paga tu empresa";
- the payment methods and the promo code go away, and Moto Deportiva is locked;
- if the company would not pay this ride, the reason is written by the button before the request.

## Rules

1. **One rule.** `corporateRideRefusal` (`@tricigo/utils`) says why a company would not pay, by its own limits: kind
   of ride, cap, month, hours. The sheet and `createRide` both ask it, so they cannot disagree. The server
   (`tg_rides_validate_corporate`, 00625 and 00722) has the last word and did not change.
2. **Hours are Cuba's**, and of the time the ride is for. They were read on the phone's clock, and a ride booked now for
   tomorrow was judged by the hour it was now. A window past midnight (20:00 to 06:00) works. The server does not
   check the hours: this is the only place.
3. **What turns the button off, and what does not.** A limit the phone can read, a company that stopped paying, and one
   of the pilot turn it off. The balance and the month with the rides under way do not: only the server knows them, and
   the company may have been topped up. The tap asks it, and its answer is read by the button.
4. **The company of the pilot** (`corporate_pilot_only`, #2106) is a lock table: the app cannot know in advance. The first
   answer says that it books on its own page, and it is not asked again until the app is opened again.
5. **An answer is about one company.** The refusal carries the company and the price it was about, the balance its
   company, and a new read of the list stops the one before. Changing the payer before the request leaves the phone
   sends nothing, and the rider confirms again, the same as changing the hour (`confirmationChanged`). After that the ride
   is paid as it was asked for, and the rider is told.
6. **A company never pays a ride it was not chosen for.** Every new trip starts paid by the rider: another trip from the
   home, a service of the home, the sheet closed, the ride just requested, another account. Choosing a payment method does
   it too, because `createRide` charges the company whenever the draft names one. It is not offered for the ride of
   another person. The draft keeps the name with the id, so the sheet can always say who pays, also when the list comes
   without that company.
7. **A read that failed is not a no.** `validateCorporateRide` ignored its errors: with no connection the rider read that the
   company was not approved. The list of companies is asked for until it answers (`askUntilAnswered`): asked for once, a
   lost request left the rider without the choice and with no notice.

## Not done here

- An employee who does not administer the company learns that it has no balance only from the answer: RLS gives the balance to
  the company's administrators (`get_corporate_balance`). Telling them before needs a migration.
- **The stops of a company ride can go free, in the server, since before this change.** The ride is inserted at the price
  without its stops, and `tg_recalc_fare_on_waypoint_change` (00341) swallows the refusal when the stops do not fit in the
  balance or in the month. The web could already reach it. It needs a migration, before the first company is approved.
- A scheduled ride whose answer was lost, asked for again with another payer, can be saved twice: the payer is part of the
  key that recognizes the earlier request (TG-90). It was already so between cash and TriciCoin.
- The web keeps its own copy of the choice, without the reasons written before the request. It does get rules 2 and 7,
  which are in `createRide`.

## Review of this plan

It touches money and dispatch, so the opposite model should have read it before the code (`cross-plan-tricigo`). Codex
was not available until 26 December: the review of the branch has to cover the plan too.
