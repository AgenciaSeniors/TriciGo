# What a shop reads of its shipments and does with them (TG-446, slice S9)

Slice S9 of [the pilot](2026-12-21-tg5-business-deliveries.md). It answers P1-6 (handoff) and P2-7 (the search ends
with the tab) of [the plan review](../specs/2026-12-23-tg5-plan-review.md). Server and service only: the pages are S10 and S12.

## Who sees and does what

| | Reads | Link of the recipient | Cancel before pickup | Hand over |
| --- | --- | --- | --- | --- |
| Admin of the business | All, with what was charged | Yes | Yes (D5, Eduardo) | Yes, once who asked left |
| Who asked, while they work there | Their own, with the quoted price | Yes | Yes | No |
| Who follows one that was handed over | That one | Yes | Yes | No |
| Another employee | Nothing | No | No | No |
| Who left, or whose account is blocked | Nothing, from that moment | No | No | No |
| The recipient | Their page (00844) | No | No | No |

Nobody reads a balance.

## Decisions

- **`rides.customer_id` does not change in a handoff.** It says who asked, and it takes one active slot of that person.
  `_ride_contact()` works out who answers for a shipment: who asked, or who was named, or an admin. It is asked each
  time, so a person who leaves, is blocked or loses the permission stops counting without a job.
- **Who left is refused in two places for the tables** (a restrictive policy on `rides`, which the policies of its
  messages, parcel and trail read with the rights of the caller, and a trigger for what they would write) and in the
  seven functions that read as their owner. `cancel_ride` is not patched: the trigger stops it.
- **D5 and 00855 together.** With a driver, the shipment goes on and an admin follows it. Without one it is canceled, as in
  any company, and now an admin is told instead of the person who left.
- **Who asked cancels with `cancel_ride`**, with its policy, once. When somebody else of the business does, nobody loses stars.
- **The state the screen showed goes with the cancellation.** If a driver took it meanwhile, nothing is canceled.
- **A search lasts `business_search_minutes` (60)**, with the page open or closed, from when it began or from the last time a
  driver left it. The setting is in the panel. 60 is a proposal: nobody decided it.

## What is not here

- **Who follows a shipment of somebody else does not have its chat**, nor the live map: both read `rides.customer_id` in many
  places. They get the driver's phone, and the driver gets theirs.
- `cancel_ride` still tells the person who asked that a driver left, even if they do not work there any more: the text says
  nothing of the shipment. A shipment that looks for a driver again with nobody who pays is canceled right away (00855).
- After pickup nobody of the shop cancels: support does, or the return of S13.

## Validation

`supabase/tests/00872/run.sh` (red without the migration; green applied twice, a CRLF copy, races with two sessions,
and copies of the migration with one rule broken that the tests have to catch), on the chain of the real
00844, 00848, 00849 and 00855, and `packages/api/src/services/__tests__/business-shipments.test.ts`.

## Deployment

1. 00872, after 00844, 00849 and 00855 (all in production). It changes no row. While no company is in the pilot nobody
   notices it.
2. The merge deploys the web and the panel: nothing there calls the service yet.

00873 (S13a) goes after this one.
