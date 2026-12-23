# TG-12 · Documented tricycle seats

[Product decision D03](https://edua56621636.atlassian.net/browse/TG-12?focusedCommentId=13321)
permits up to 12 documented passenger seats on the vehicle record. This
applies to driver signup, adding and editing a tricycle, and the admin
check against that vehicle's documents. The booking limit stays unchanged.

## Scope of this plan

- Trace both form validators, the signup draft and submission, the admin
  vehicle card and the independent service configuration. Keep the vehicle
  type, permit and plate rules unchanged.
- Verify 8, 9, 12 and 13 seats in each form and in the panel using local
  fixtures. Exercise missing, malformed and non-integral input separately.
- Identify where a verified vehicle can be changed without checking the
  new declared capacity. Preserve current bookings and unrelated vehicles.
- This document has no runtime effect. Implementation requires a separate
  cross-plan review and coordinated ownership across driver, panel and
  vehicle review. TG-173's profile document list and resubmission are out
  of scope. No production data, account or external notification is needed.

## Observed on f563086c

Local screen probes used the real form and card components with synthetic
responses. The driver probes held the year at an invalid value and verified
its error on every press, so they measured only the capacity validation.
No vehicle was saved. The admin probes supplied a pending tricycle for
an approved driver and inspected the action without pressing it. No review
request was issued. These checks establish neither database behavior nor
what a reviewer would do with real documents.

| Surface | 8 | 9 | 12 | 13 |
|---|---|---|---|---|
| Signup vehicle step | passes field | rejected | rejected | rejected |
| Add vehicle | passes field | rejected | rejected | rejected |
| Edit vehicle | passes field | rejected | rejected | rejected |
| Admin vehicle queue | approval offered | approval offered | approval offered | approval offered |
| Admin driver detail, pending vehicle | approval offered | approval offered | approval offered | approval offered |

All three forms also accepted the strings `8.5` and `8x` at the capacity
check. The numeric keyboard alone does not ensure whole seats. Both
validators currently use `parseInt`, which reads the initial 8.

### Reproduce the probes in a disposable checkout

- Use the setup and three routes in
  `apps/driver/src/screens/__tests__/vehicleErrorRecovery.screen.test.tsx`.
  In a temporary test set the saved vehicle type to `triciclo`, choose
  the Triciclo radio or `vehicle-type-triciclo`, and fill all required
  text fields. Enter 1899 for the year to stop submission. For each value
  above, type it into `onboarding.max_passengers`, check its input value
  and press the route's submit button. Require the year error and read
  the visible `onboarding.error_capacity_invalid` error with maximum 8.
  Repeat after the change against the new bound and assert that only
  invalid inputs show a capacity error. Also exercise a clean successful
  submission against intercepted HTTP.
- Reuse the setup of `vehicleReview.screen.test.tsx` and
  `driverVehicles.screen.test.tsx` in `apps/admin/src/screens/__tests__`.
  Return one pending tricycle in the queue, and an approved chosen vehicle
  plus that pending tricycle on the profile. Vary only its capacity. Check
  the exact `vehicle_review.capacity` text and whether
  `vehicle_review.approve` is enabled on that card. Assert zero decisions
  during inspection. The cases with 13 seats should fail the new acceptance
  assertion on the baseline.

## Implementation after independent review

1. **Keep vehicle seats separate from seats for sale.** The vehicle
   records `vehicles.capacity` as an integer. The shared-ride seat and
   discount logic reads `service_type_configs.max_passengers`
   (00347 and 00559). The assisted service change checks the same service
   limit (00725). Do not edit any service config, shared-ride calculation,
   booking, payment, offer or matching code. The historical tricycle seed
   of 4 is a test fixture, never a constant to assign to a live service.
   Do not edit the admin settings page for service types.
2. **One input rule for driver forms.** Share a typed capacity rule
   between `apps/driver/app/onboarding/vehicle-info.tsx` and
   `apps/driver/src/components/vehicle/vehicleConfigs.ts`. Both currently
   declare 8 for tricycles. Keep the default 3. Accept only whole decimal
   seats in 1 through 12 for tricycles. Reject empty, zero, negative,
   fractional, mixed and excessive values before conversion. Preserve
   the existing limits for other types and the bicycle exception.
   Reuse the same parsing result in `VehicleFields.tsx` validation and
   `vehicleNumbers`, as well as in `app/onboarding/review.tsx` for a
   restored draft. Check both `app/profile/add-vehicle.tsx` and
   `app/profile/edit-vehicle.tsx`. Never truncate or replace an invalid
   value with a default. Keep field errors and hints localized in es/en/pt.
3. **Bind approval to the supporting record.** Show the exact declared
   count alongside the correct vehicle's registration evidence. In
   `apps/admin/src/components/vehicles/VehicleReviewCard.tsx` support
   both `app/vehicle-review/page.tsx` and `app/drivers/[id]/page.tsx`.
   Keep rejection with a reason available. A count outside 1 through 12
   must not offer approval. Show the actual recorded value for correction.
   A count inside that range still needs matching documents and the
   existing eligibility checks. Never approve by count alone. Check the
   initial profile approval path via `onboardingService.setDriverStatus`
   separately. A legacy or failed vehicle list must not turn missing
   evidence into permission to approve. Do not create a capacity editor
   in the service configuration or change who may approve.
4. **Protect edits and writes.** In 00745, `tg_vehicles_client_guard`
   sends a type or plate change for review, while a capacity-only edit
   to an approved vehicle can save directly. The driver edit screen
   mirrors this distinction. A new declared value in the extended range
   must not inherit proof for the old value. Proposed review path:
   require the matching evidence and the existing vehicle-specific review
   for that change, with a clear confirmation before any loss of eligibility.
   Verify the behavior of the active vehicle offline, online and mid-trip.
   Do not interrupt an accepted trip or switch vehicles implicitly.
   Preserve the valid approved state on unchanged submissions.
5. **Prove server enforcement before rollout.** Trace the insert and
   update in `packages/api/src/services/driver.service.ts`, the initial
   profile approval and `ops_review_vehicle` against the deployed
   definitions during the authorized implementation review. Inspect
   00745 and the changes in 00782 together. Preserve role and ownership
   checks, document-to-vehicle links, row locks and review tokens. An old
   card must be reloaded if the evidence or count changes. Enforce the
   bounds on tricycle creation, type or seat edits and approval on the
   server. Do not block unrelated updates on historical rows or silently
   rewrite data. If the deployed guards need changes, use a new migration
   with the repository's isolated two-pass rehearsal and grants checks.
   Never edit an applied migration. No server change is proposed for
   booking or payment.

## Acceptance and sequencing

- Use 8, 9 and 12 with matching documentation and show the same integer
  after saving and reloading every form. Refuse 13 in each form and
  refuse approval of a synthetic 13-seat record on both admin paths.
  Check 1, 0, blank, negative and malformed input. Verify that fixing 13
  to 12 clears the field error and its accessibility hint. Repeat with
  a second vehicle, missing or mismatched papers, a stale review token
  and a refused update. Preserve the draft for retry. Test profile
  approval and additional vehicle approval independently.
- For an isolated tricycle service fixture limited to 4, compare bookings
  before and after a vehicle capacity change from 8 to 12. Keep the
  current cap, available shared seats, discount, passenger counts and
  supported service changes identical. A five-person request must gain
  no new eligibility. Repeat with another configured cap to catch
  accidental hardcoding. Verify that a driver cannot claim extra
  booking slots by editing the vehicle or changing its declared seats.
- Review the plan across access, dispatch, money and any needed schema
  work first. Coordinate with TG-173 on document ownership, #1870 on
  vehicle fields and #1777 on the profile screens before implementation.
  Verify backend enforcement and panel handling before accepting larger
  values on devices. Check old clients editing an existing 12-seat
  vehicle and preserve stored values on rollback. Separately require code
  review and device checks on Android and iOS, plus both admin views.
  No implementation or release approval is implied by this plan.

## Verification commands for the reviewer

Run from the repository root with workspace dependencies installed.
The existing suites passed locally on the baseline (100 driver tests and
22 admin tests). They are controls and do not cover every D03 assertion.

```sh
git grep -n -e 'maxCapacity: 8' -e 'parseInt(.*capacity' HEAD -- apps/driver/app/onboarding apps/driver/src/components/vehicle
git grep -n -e 'vehicle_review.capacity' -e 'max_passengers' HEAD -- apps/admin/src/components/vehicles apps/admin/src/app/settings/service-types
git grep -n -e 'v_review :=' -e 'capacity, photo' -e 'v.capacity' HEAD -- supabase/migrations/00745_multi_vehicle_drivers.sql
git grep -n -e 'max_passengers' HEAD -- supabase/migrations/00347_shared_ride.sql supabase/migrations/00559_partner_discount_trigger.sql supabase/migrations/00725_zone_fare_minimums.sql
(cd apps/driver && ../../node_modules/.bin/vitest run --maxWorkers=1 onboardingForm vehicleErrorRecovery addVehicle.screen editVehicle.screen)
(cd apps/admin && ../../node_modules/.bin/vitest run --maxWorkers=1 driverVehicles.screen vehicleReview.screen)
```
