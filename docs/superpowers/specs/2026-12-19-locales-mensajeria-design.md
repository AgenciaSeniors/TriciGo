# TG-5 · Deliveries for local businesses

**Pilot scope, 20 December 2026.** [Eduardo's D15 decision](https://edua56621636.atlassian.net/browse/TG-5?focusedCommentId=13318)
selects the web for deliveries of goods already sold outside TriciGo.
The business prepays transport from a separate balance. Authorized staff
can each have one active shipment. The existing driver network handles
delivery and the recipient can track the parcel.
[It ships in 2.0.0, switched off](https://edua56621636.atlassian.net/browse/TG-5?focusedCommentId=14980)
(Eduardo, 25 December).

[Eduardo approved the five roles and settlement rules on 21 December](https://edua56621636.atlassian.net/browse/TG-5?focusedCommentId=13971).
The [implementation plan](../plans/2026-12-21-tg5-business-deliveries.md)
separates these decisions from technical review and release authorization.

## What the web pilot must prove

A shop takes a sale outside TriciGo. An authorized employee signs in on
the web, chooses an approved business and one of its pickup addresses,
enters the recipient and parcel, checks a fresh quote and confirms the
business charge. The shop needs to see the request even before a driver accepts
it, recover after a lost response and share tracking with the recipient.
After delivery, an authorized person needs to reconcile the transport charge.
The sale price, stock, customer checkout and settlement for goods stay
outside this scenario.

A useful first exercise would be **two counter staff, two parcels and one
available fare**. Can either person see the same outstanding requests? Can
both spend the last available fare? Can one employee take a second order
while their first driver is on the road? These are three separate questions.

## What exists in the repository

Source baseline `5f505512`, checked again against `f563086c` and `52b8b410`. These are repository observations, with no
assumption about deployment. Migration numbers refer to
[the SQL history](../../../supabase/migrations).

| Step | Evidence | Consequence for this option |
| --- | --- | --- |
| Apply | [Web registration](../../../apps/web/src/app/empresas/registro/page.tsx) and the [profile form](../../../apps/web/src/app/profile/corporate/CorporateRequestForm.tsx) use [submitClientRequest](../../../packages/api/src/services/corporate.service.ts). Migration 00791 wraps 00601 in one transaction. | An ordinary applicant's extra answers do not persist in the suspension field. [TG-251 / #1828](https://github.com/AgenciaSeniors/TriciGo/pull/1828) proposes separate storage. TG-273 now handles lost registration replies. Pickup ownership and parcel replay remain separate. |
| Approve and locate | [Business details](../../../apps/admin/src/app/businesses/%5Bid%5D/page.tsx) distinguishes fleet review from ordinary approval and reads employees, rides and balance. Migration 00532 models admin-managed destinations. | A partner place can suggest address fields. It supplies no proof that the signed-in employee owns or may use a pickup. |
| Book | [Web booking](../../../apps/web/src/app/book/page.tsx) sets corporate payment when choosing a company and clears the company when switching back to personal cash. [Ride creation](../../../packages/api/src/services/ride.service.ts) sends cargo and delivery details to `create_ride_with_delivery` (00733) with a compatibility path if the RPC is missing. | Company attribution and payer are coupled in this UI. The pilot must retain the selected company through confirmation or require a fresh choice if it changes. Never fall back to a personal charge. Check the atomic RPC before relying on all-or-nothing creation. |
| Describe and price | [Form validation](../../../packages/utils/src/deliveryForm.ts) requires description, recipient name and phone. Weight and dimensions are optional. [TG-129 / #1839](https://github.com/AgenciaSeniors/TriciGo/pull/1839) concerns public copy. [TG-9 / #1360](https://github.com/AgenciaSeniors/TriciGo/pull/1360) aligned [company policy](../../../packages/utils/src/corporatePolicy.ts) and 00722. | The old vehicle-slug issue in TG-5 is resolved on this base. Cargo counts as `mensajeria` across vehicles for company eligibility. An empty list allows all kinds. The vehicle still matters for the quote and capacity. |
| Fund | [00625](../../../supabase/migrations/00625_corporate_prepaid_rides_and_company_limits.sql) locks the creator's `corporate_cash` wallet. It accounts for held funds and in-flight estimates across that creator's companies. A company budget is separate. | Two shops with the same creator can draw on one balance. A pickup address or a second company does not create independent funds. A final fare may exceed the estimate. |
| Dispatch | [00769](../../../supabase/migrations/00769_guest_ride_slots.sql) keys the active slot by customer and `requester_rides_along`. The guest slot requires passenger mode and excludes corporate rides. | Two simultaneous, immediate cargo requests from one employee compete for the same active slot, even with different recipients or companies. Distinct employees still compete for funds. A parcel recipient belongs in delivery details. |
| Track | The [company profile](../../../apps/web/src/app/profile/corporate/page.tsx) reads `corporate_rides` through `getCorporateRides`. Migration 00447 records a charge on completion. [Public tracking](../../../apps/web/src/app/track/share/%5Btoken%5D/page.tsx) uses [deliveryService](../../../packages/api/src/services/delivery.service.ts). | Billing history alone cannot list a searching parcel. An operational view needs a scoped source for active, canceled and completed rides, with sharing rights checked separately from billing access. |

## Pilot acceptance gates

Treat separate balances as a spending boundary per shop. A budget alone
on a company record cannot guarantee this. The accounting representation
still needs review.

| Scenario | Required result |
| --- | --- |
| One owner creates shops A and B. Only A has enough credit. | A can book. B cannot use A's funds. No dispatch, charge or public link for the rejected request. |
| Two employees of A confirm different parcels when only one fare remains. | Exactly one request reserves funds and starts searching. The other employee can retry after funds become available. |
| An employee repeats confirmation after a lost reply. | Recover the same delivery. Reject a distinct second active parcel from that requester, including from another tab. |
| The employee switches company or loses membership during a quote. | Clear stale details. Recheck membership, pickup ownership, funding and fare on the server before dispatch. |
| A driver has yet to accept. | The requester can recover the searching parcel. A tracking link reveals no balance, staff list or other orders. |
| A canceled order receives a late completion event. | Release its hold once. The late event cannot debit the canceled order. |
| The route is outside service range. | Preserve the behavior in #1780. Require corrected endpoints before reserving funds. |

### Registration and parcel requests have different lifetimes

On `52b8b410`, [#1728](https://github.com/AgenciaSeniors/TriciGo/pull/1728)
(`ba64e21d`) and [#1856](https://github.com/AgenciaSeniors/TriciGo/pull/1856)
(`c6818227`) are integrated. Migration 00793 keys company registration by
applicant and request ID. The service calls `submit_corporate_client_request_keyed`
without falling back to an unkeyed submission. The form can recover the
result through `get_corporate_client_request_receipt`. A matching retry
returns the company. Changed input with the same ID is a conflict. A
missing account behind an existing receipt cannot start another company.

That receipt only identifies an application. A shop can have many parcels,
even to the same recipient. A future booking must distinguish a retry of the
same intent from a new parcel after the first one closes. Test a lost reply,
a retry in a second tab and a later identical shipment. Expect two completed
deliveries in total, each with its own settlement. Recheck membership before
returning a saved result. An employee who has left the shop should see no
recipient information on reopening the tab.

### Approved role matrix

The profile loads balances for company admins. Migration 00624 provides
company readers and 00675 protects the creator's membership. Neither
defines the following pilot permissions. The approved roles separate
the person placing an order from the person reconciling it.

| Actor in shop A | Pickup and booking | Tracking and history | People and money |
| --- | --- | --- | --- |
| Applicant awaiting approval | See application status only | None | None |
| Active employee allowed to book | Select an approved pickup and place one active parcel | Recover own parcels and share their recipient links | See the quoted fare and the result of the funds check |
| Company admin | Maintain pickups. Booking requires the same authorization and capacity as staff | View A's shipments and revoke links during staff handoff | Manage A's staff and reconcile A's balance and charges |
| Former employee | None | No further company reads or link management | None |
| Recipient with a valid link | None | Track that parcel only | None |

Check an owner of A and B with a staff member who works only for A.
Switching to B must clear A's pickup, recipient and quote. When staff access is
removed, revoke employee access immediately. The business admin assumes
tracking and can revoke the recipient link. Test direct
reads and writes as well as the visible controls in an isolated environment.

### Approved settlement cases

Use a synthetic shop with 100 units available and a single 80-unit estimate.
These figures exercise reconciliation and set no prices or credit limits.

| Event | Check independent of commercial policy | Approved behavior |
| --- | --- | --- |
| Final fare is 70 | One debit for 70 and 30 available. None of the estimate remains reserved. | Release 10 and show the difference in the statement. |
| Final fare is 110 | Identify the 10-unit shortfall before dispatching another parcel against those funds. Never draw from a second shop or personal wallet. | Require the business admin to approve the 30 extra. No additional debit without authorization and sufficient funds. The driver is paid the same day (D3 below). |
| Cancellation races with completion | One terminal outcome. A repeated event cannot release funds twice or add another charge. | Apply the applicable cancellation policy exactly once. |
| Recipient unavailable after pickup | Preserve parcel custody and the original reservation history. Reconcile any authorized return separately and only once. | The trip out is charged in full. Obtain prior authorization for a return to the business at its expense (D4 below). |
| Support corrects a settled charge | Preserve the original ledger entry and tie any adjustment to that parcel. Retrying an adjustment must not apply it twice. | Only authorized TriciGo staff may approve a traceable correction. |

### Implementation tickets

1. [TG-444](https://edua56621636.atlassian.net/browse/TG-444) · **Registration and permissions.** Separate pickup ownership from public
   places. Specify who can invite staff, edit pickups, see colleagues'
   deliveries, share tracking links and reconcile accounts. Check TG-251 against the
   integrated TG-273 recovery flow.
2. [TG-445](https://edua56621636.atlassian.net/browse/TG-445) · **Funding and creation.** Prove isolation between shops and atomic
   admission under concurrency. Define recovery for missing, failed and
   delayed delivery RPCs. Require parcel details before dispatch.
3. [TG-446](https://edua56621636.atlassian.net/browse/TG-446) · **Booking and tracking.** Use the existing driver network with a single
   active parcel per requester. Test the business selector, quote, receipt,
   operational history, link revocation and recipient view together.
4. [TG-447](https://edua56621636.atlassian.net/browse/TG-447) · **Settlement and support.** Reconcile the charge on the business
   statement. Exercise the approved fare, cancellation and return cases before
   enabling the pilot.

## Approved pilot terms

[The 21 December decision](https://edua56621636.atlassian.net/browse/TG-5?focusedCommentId=14070)
applies to these business shipments. It does not change existing accounts.
The proposed field trial lasts 30 days in Havana with a pizza shop, a
cafe, a florist, a clothing shop and a small electronics retailer.
Measure completed shipments, delivery times, cancellations, incidents,
returns and profitability before expanding. Recruitment and launch
require a separate operational handoff.

- **People.** TriciGo staff approve applications manually. A business can
  manage multiple branches and pickup addresses. There is no initial
  staff cap. The admin sends an invitation by phone number to a TriciGo
  account. Acceptance alone grants no permission to book. Employees see
  the quote and whether funds suffice, never the balance or budget.
- **Money.** Business admins can recharge an approved shop. There is
  no commercial minimum or maximum for pilot top-ups. Keep payment
  validation and provider restrictions. No credit. A withdrawal request
  goes to support for manual review. TriciGo's 15% commission is part of
  the transport fare. On 1,000 CUP the platform receives 150 CUP and the
  driver receives 850 CUP. The shop pays 1,000 CUP once. The sale and
  payment processing fees are separate from the transport commission.
- **Web.** Use the new mobile and desktop design at `/negocios`. Repeat a
  previous shipment with a fresh quote and confirmation. Provide a live
  map, a revocable recipient link and user-initiated WhatsApp sharing.
  Filter history by date, employee, status and branch. Offer an Excel-
  compatible CSV of the authorized rows, using the same filters.
- **Custody.** Collect a pickup photo. Keep the existing final photo and
  delivery code, and record delivery time and location. On absence, wait
  five minutes and make two contact attempts before escalation. If the
  shop is unreachable, involve support. Silence never authorizes a return.
  Link claims to the shipment. Loss or damage receives manual review
  without automatic compensation.

## Answers of 23 December

The [independent review of the plan](2026-12-23-tg5-plan-review.md) left six
questions. Eduardo answered them on 23 December and chose to start building,
in parallel with 2.0.0 and still outside it. On 25 December he decided that it goes
in 2.0.0. The pilot stays off.

| | Question | Answer |
| --- | --- | --- |
| D1 | How a shop in Havana puts money in | TriciGo staff credit the shop against a payment already received, with its receipt and reference. No card recharge in this first version. |
| D2 | What the balance follows | **The dollar**, like today's recharges. The hold of a shipment is in fixed CUP from the moment it is requested and stays out of the nightly revaluation. |
| D3 | Who pays the driver while an extra is not approved | TriciGo pays the driver their 85% that day. The difference stays pending with the shop, up to a limit per shop. |
| D4 | A parcel picked up and not delivered | The trip out is charged in full. The return is a second trip, quoted and authorized beforehand. Nobody cancels for free after pickup. If the shop does not answer, the driver keeps the parcel 30 minutes and then support decides. |
| D5 | Whether the admin can cancel an employee's shipment | Yes, before pickup. If the employee leaves, the shipment goes on and the admin takes it over. |
| D6 | A personal ride and a shipment at the same time | Not at the same time, as today, with a message that says so. |

The commission stays at 15%, with no commercial maximum.

Two values of these answers are still open and block no slice before S8:
the limit per shop of D3, and who may raise it.

### The balance follows the dollar and the hold does not

Every business has two accounts in the ledger:

- **Available.** Follows the dollar. It keeps how many dollars are behind it
  (the anchor), and the nightly job sets it to those dollars at the rate of
  the day.
- **Reserved.** Fixed CUP. It has no anchor, so the nightly job never touches
  it.

Requesting a shipment moves the fare from one to the other in one ledger
transaction and takes the dollars that were behind that fare out of the
anchor. The hold remembers how many.

A shop puts in 100,000 CUP when the dollar is at 1,000, and an employee
requests a shipment of 3,000:

| Moment | Available | Dollars behind it | Reserved |
| --- | --- | --- | --- |
| Staff credit 100,000 at 1,000 | 100,000 | 100.00 | 0 |
| The shipment is requested | 97,000 | 97.00 | 3,000 |
| That night the rate goes to **1,100** | 106,700 | 97.00 | 3,000 |
| It is delivered | 106,700 | 97.00 | 0 (2,550 to the driver, 450 to TriciGo) |
| Or it is canceled before pickup | 109,700 | 100.00 | 0 |
| and the next night | 110,000 | 100.00 | 0 |

The same with the rate going **down to 900**:

| Moment | Available | Dollars behind it | Reserved |
| --- | --- | --- | --- |
| That night | 87,300 | 97.00 | 3,000 |
| It is delivered | 87,300 | 97.00 | 0 (2,550 and 450) |
| Or it is canceled before pickup | 90,300 | 100.00 | 0 |
| and the next night | 90,000 | 100.00 | 0 |

What this gives:

- **A shipment on the way never loses its cover.** The 3,000 are 3,000 whatever
  the rate does.
- **A canceled shipment leaves the shop as if it had never asked.** 110,000 and
  90,000 are what 100 dollars are worth at 1,100 and 900. That is why the hold
  gives back the dollars it took and not the dollars 3,000 CUP buy on the day it
  is canceled. Otherwise a shop that knows today's rate could reserve before the
  nightly job and cancel after it, and keep the difference.
- **The shop does see its available balance move every night**, also down. The
  page has to say so.

One trap, for whoever changes this. The ledger has the types `ride_hold` and
`ride_hold_release`, and the anchor trigger ignores both. A hold of that type
would take 3,000 CUP out and leave 100 dollars behind, and the nightly job would
put the 3,000 back: money from nowhere. The pilot's holds use another type and
say exactly how many dollars move. The rehearsal of the holds runs these tables
and that trap.

## Verification before release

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
   fare within one shop, then verify isolation between shops sharing a
   creator. Verify a single debit, correct
   commission, cancellation release and reconciliation of the final fare
   through the ledger. A missing balance must not silently convert the
   request to cash.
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

On `f563086c`, 40 utility tests and 37 API tests passed. The reader suite needs
the 00624 migration source. These checks
cover existing rules and service contracts only. No SQL rehearsal, device
run or merchant workflow was exercised.

For the TG-273 registration baseline, run these additional checks on
`52b8b410` or later. The fixtures simulate a committed submission whose
reply never reaches the applicant.

```sh
(cd apps/client && ../../node_modules/.bin/vitest run --maxWorkers=1 companyRequestReplay.screen)
(cd apps/web && ../../node_modules/.bin/vitest run --maxWorkers=1 companyRequestReplay.screen)
(cd packages/api && ../../node_modules/.bin/vitest run --maxWorkers=1 corporate-request-key corporate-request-flow-release corporate-request-weblock)
```

On `52b8b410`, all 20 client, 34 web and 21 API checks passed offline.
None of these exercises a parcel booking or a money movement.

The product decision is recorded in TG-5. The four linked tickets
cover the work. The implementation plan requires independent review for
money, access, dispatch and schema before coding. Include Edge Functions
if involved. The approved policy does not authorize activation.
