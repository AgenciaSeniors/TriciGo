# TG-5 · Deliveries for local businesses

**Discussion draft, 19 December 2026.** [TG-5](https://edua56621636.atlassian.net/browse/TG-5)
asks whether to offer delivery for an existing sale or build a marketplace.
Eduardo has yet to choose the model, channel and commercial terms. The
scenario below explores the ticket's proposed **1 + A** only. No release
date, implementation, work breakdown or review verdict follows from it.

## What a web pilot could prove

A shop takes a sale outside TriciGo. An authorized employee signs in on
the web, chooses an approved business and one of its pickup addresses,
enters the recipient and parcel, checks a fresh quote and confirms who pays
for transport. The shop needs to see the request even before a driver accepts
it, recover after a lost response and share tracking with the recipient.
After delivery, an authorized person needs to reconcile the transport charge.
The sale price, stock, customer checkout and settlement for goods stay
outside this scenario.

A useful first exercise would be **two counter staff, two parcels and one
available fare**. Can either person see the same outstanding requests? Can
both spend the last available fare? Can one employee take a second order
while their first driver is on the road? These are three separate questions.

## What exists in the repository

Source baseline `5f505512`. These are repository observations, with no
assumption about deployment. Migration numbers refer to
[the SQL history](../../../supabase/migrations).

| Step | Evidence | Consequence for this option |
| --- | --- | --- |
| Apply | [Web registration](../../../apps/web/src/app/empresas/registro/page.tsx) and the [profile form](../../../apps/web/src/app/profile/corporate/CorporateRequestForm.tsx) use [submitClientRequest](../../../packages/api/src/services/corporate.service.ts). Migration 00791 wraps 00601 in one transaction. | An ordinary applicant's extra answers do not persist in the suspension field. [TG-251 / #1828](https://github.com/AgenciaSeniors/TriciGo/pull/1828) proposes separate storage. [TG-273 / #1728](https://github.com/AgenciaSeniors/TriciGo/pull/1728) addresses lost replies. Both were open at inspection. Do not depend on either for pickup ownership or safe replay. |
| Approve and locate | [Business details](../../../apps/admin/src/app/businesses/%5Bid%5D/page.tsx) distinguishes fleet review from ordinary approval and reads employees, rides and balance. Migration 00532 models admin-managed destinations. | A partner place can suggest address fields. It supplies no proof that the signed-in employee owns or may use a pickup. |
| Book | [Web booking](../../../apps/web/src/app/book/page.tsx) sets corporate payment when choosing a company and clears the company when switching back to personal cash. [Ride creation](../../../packages/api/src/services/ride.service.ts) sends cargo and delivery details to `create_ride_with_delivery` (00733) with a compatibility path if the RPC is missing. | Company attribution and payer are coupled in this UI. Recipient cash would need a distinct, authorized way to retain the shop relationship. Check the atomic RPC before relying on all-or-nothing creation. |
| Describe and price | [Form validation](../../../packages/utils/src/deliveryForm.ts) requires description, recipient name and phone. Weight and dimensions are optional. [TG-129 / #1839](https://github.com/AgenciaSeniors/TriciGo/pull/1839) concerns public copy. [TG-9 / #1360](https://github.com/AgenciaSeniors/TriciGo/pull/1360) aligned [company policy](../../../packages/utils/src/corporatePolicy.ts) and 00722. | The old vehicle-slug issue in TG-5 is resolved on this base. Cargo counts as `mensajeria` across vehicles for company eligibility. An empty list allows all kinds. The vehicle still matters for the quote and capacity. |
| Fund | [00625](../../../supabase/migrations/00625_corporate_prepaid_rides_and_company_limits.sql) locks the creator's `corporate_cash` wallet. It accounts for held funds and in-flight estimates across that creator's companies. A company budget is separate. | Two shops with the same creator can draw on one balance. A pickup address or a second company does not create independent funds. A final fare may exceed the estimate. |
| Dispatch | [00769](../../../supabase/migrations/00769_guest_ride_slots.sql) keys the active slot by customer and `requester_rides_along`. The guest slot requires passenger mode and excludes corporate rides. | Two simultaneous, immediate cargo requests from one employee compete for the same active slot, even with different recipients or companies. Distinct employees still compete for funds. A parcel recipient belongs in delivery details. |
| Track | The [company profile](../../../apps/web/src/app/profile/corporate/page.tsx) reads `corporate_rides` through `getCorporateRides`. Migration 00447 records a charge on completion. [Public tracking](../../../apps/web/src/app/track/share/%5Btoken%5D/page.tsx) uses [deliveryService](../../../packages/api/src/services/delivery.service.ts). | Billing history alone cannot list a searching parcel. An operational view needs a scoped source for active, canceled and completed rides, with sharing rights checked separately from billing access. |

## Decisions still open

| Decision for Eduardo | Effect on the design and acceptance tests |
| --- | --- |
| External sale, marketplace or defer | A marketplace adds a catalog, inventory, orders, merchant settlement, refunds and disputes. Deferral leaves the existing corporate flow in place. |
| Web, rider mode or standalone app | Web could reuse registration and booking through a proposed `/negocios` entry point. Rider mode needs role switching and push routing. A separate app needs its own distribution and support. Notification channels remain open. |
| Account and visibility | A business extension to corporate accounts would inherit membership and funding semantics. A linked profile could separate shop data but still needs funding rules. Decide who can edit pickups, see co-workers' deliveries, share a link, read charges and fund the account. |
| Prepaid company or recipient cash | Prepayment needs decisions on shared funds, top-ups, limits and final fare differences. Cash needs explicit responsibility for refusal, cancellation, return and collection. Neither choice resolves commission, who bears it or how to reconcile it. |
| One active parcel per requester, a queue or parallel dispatch | The current slot supports the first. A queue needs expiry, re-quoting and cancellation rules. Parallel requests need a separate concurrency design covering recovery, driver assignment and funds. |
| Public pool or exclusive fleet | 00336, 00337 and 00628 describe conditional fleet checks. The assisted path checks the fleet-owner flag and an active linked driver. Decide separately what happens with zero members and with active members who are all unavailable. Confirm matching, retries, assisted assignment and acceptance before promising exclusivity. |

## Acceptance evidence needed after a decision

1. In isolated fixtures, apply twice after a lost response. Verify one
   account, an auditable approval and the agreed reviewer-only fields.
   Pending, suspended and removed staff cannot place a new request.
2. Use two companies, two staff and different roles. Verify allowed rows
   and actions on the web, in the panel and through server reads. Foreign
   pickups, parcels, finances and tracking links stay inaccessible through
   company views. A public token shows only its authorized tracking fields.
3. Compare one requester with two employees booking concurrently. Preserve
   the chosen capacity rule across refresh, retry and reconnect. A repeated
   confirmation produces one ride, one delivery record and one charge.
   Test absent RPCs and failed detail writes before dispatch.
4. For prepaid, refuse insufficient funds before dispatch. Race the last
   fare across companies sharing a creator. Verify a single debit, correct
   commission, cancellation release and reconciliation of the final fare
   through the ledger. For cash, verify collection or refusal under the
   chosen policy and no accidental corporate debit.
5. In an isolated test environment, use an `is_test` shipper and QA Moto
   with outbound messaging disabled. Check fleet eligibility, pickup photo,
   delivery code, completion and tracking on web, driver app and panel.
   Reconnect after cancellation and completion. Confirm no duplicate
   charge, no real dispatch and no external messages.

## Checks and handoff

Baseline checks from the repository root with dependencies installed.

```sh
(cd packages/utils && ../../node_modules/.bin/vitest run --maxWorkers=1 corporatePolicy.test.ts deliveryForm.test.ts)
(cd packages/api && ../../node_modules/.bin/vitest run --maxWorkers=1 corporate-ride-kind.test.ts corporate-readers.test.ts corporate-limits.test.ts)
```

All 40 utility tests and 37 API tests passed. The reader suite needs
the 00624 migration source. These checks
cover existing rules and service contracts only. No SQL rehearsal, device
run or merchant workflow was exercised.

After Eduardo chooses a direction, revise the specification for his
approval before splitting work in Jira. A separate implementation plan
needs `cross-plan-tricigo` for money, access, dispatch and schema, including
Edge Functions where involved. Plan review is pending because the
opposite-model runner is unavailable. Any eventual implementation needs
isolated migration rehearsals, role and race tests, end-to-end evidence
and its own code review.
