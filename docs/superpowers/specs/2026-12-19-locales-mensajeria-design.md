# TG-5 · Deliveries for local businesses

**Pilot scope, 20 December 2026.** [Eduardo's D15 decision](https://edua56621636.atlassian.net/browse/TG-5?focusedCommentId=13318)
selects the web for deliveries of goods already sold outside TriciGo.
The business prepays transport from a separate balance. Authorized staff
can each have one active shipment. The existing driver network handles
delivery and the recipient can track the parcel. Commercial conditions
and release timing remain open.

## What a web pilot could prove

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

Source baseline `5f505512`, checked again against `f563086c`. These are repository observations, with no
assumption about deployment. Migration numbers refer to
[the SQL history](../../../supabase/migrations).

| Step | Evidence | Consequence for this option |
| --- | --- | --- |
| Apply | [Web registration](../../../apps/web/src/app/empresas/registro/page.tsx) and the [profile form](../../../apps/web/src/app/profile/corporate/CorporateRequestForm.tsx) use [submitClientRequest](../../../packages/api/src/services/corporate.service.ts). Migration 00791 wraps 00601 in one transaction. | An ordinary applicant's extra answers do not persist in the suspension field. [TG-251 / #1828](https://github.com/AgenciaSeniors/TriciGo/pull/1828) proposes separate storage. [TG-273 / #1728](https://github.com/AgenciaSeniors/TriciGo/pull/1728) addresses lost replies. Both were open at inspection. Do not depend on either for pickup ownership or safe replay. |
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

### Proposed work packages

1. **Registration and permissions.** Separate pickup ownership from public
   places. Specify who can invite staff, edit pickups, see colleagues'
   deliveries, share tracking links and reconcile accounts. Coordinate the
   registration and recovery work with TG-251 and TG-273.
2. **Funding and creation.** Prove isolation between shops and atomic
   admission under concurrency. Define recovery for missing, failed and
   delayed delivery RPCs. Require parcel details before dispatch.
3. **Booking and tracking.** Use the existing driver network with a single
   active parcel per requester. Test the business selector, quote, receipt,
   operational history, link revocation and recipient view together.
4. **Settlement and support.** Reconcile the charge on the business
   statement. Specify policy for a fare increase after booking, a canceled
   order and an undeliverable parcel before enabling the pilot.

Commission and recharge limits remain deferred. The detailed role matrix,
notification channels and exceptional settlement policies remain open.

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

All 40 utility tests and 37 API tests passed. The reader suite needs
the 00624 migration source. These checks
cover existing rules and service contracts only. No SQL rehearsal, device
run or merchant workflow was exercised.

D15 settles the pilot direction. Obtain approval of the detailed
specification before splitting implementation work in Jira. A separate implementation plan
needs `cross-plan-tricigo` for money, access, dispatch and schema, including
Edge Functions where involved. Plan review is pending because the
opposite-model runner is unavailable. Any eventual implementation needs
isolated migration rehearsals, role and race tests, end-to-end evidence
and its own code review.
