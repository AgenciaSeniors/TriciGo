# TG-173 · Preserve the vehicle when replacing a rejected document

## Goal and scope

In Driver → Profile → Documents, show the newest registration, photo and
operating license per vehicle. Every replacement must keep the selected
vehicle through the picker, compression, upload and refresh. Keep driver
documents and selfie checks independent. No backend changes, uploads or
modifications of the work reserved by the other session.

## Reproduction plan

Repeat the two date orders in the [original screen probe](2026-12-18-tg12-vehicle-documents.md).
Use the existing synthetic driver and fake GETs. Spy on uploadDocument before
selecting any file. Follow B through the gallery picker callback and a
separate simulated Android recovery, including a marker with no target.
Compare registration, vehicle photo and operating license against the
single-vehicle controls. Leave the current QA tests unchanged.

## Results on 757db753

On 2026-12-20 the disposable screen probe failed all ten expectations for
multiple vehicles. Three single-vehicle controls passed. The real read
service ran on simulated HTTP. Both pickers, recovery and compression used
fixtures. A spy replaced the upload before each selection.

| Case | Repetitions | Observed |
| --- | ---: | --- |
| A newer and verified, B rejected | 3 | The reason QA-B disappears for all three vehicle document types. |
| B newer, replace by PDF | 2 | Neither registration nor operating license passes B as argument six. |
| B newer, select an image | 3 | The picker marker contains only the type. All three uploads omit B. |
| Recover a registration with a type-only marker | 1 | One upload attempted with no target. |
| Recover a marker containing driver and vehicle B | 1 | The handler ignores B and attempts an untargeted upload. |

To repeat the image cases, parameterize the fixture's document type in a
disposable copy of `vehicleDocuments.screen.test.tsx`. Grant the simulated
picker permission. From the alert, invoke the first photo option. Capture
the second argument to `launchPickerWithRecovery` and return one fake JPEG.
Wait for one upload call and inspect its sixth argument. For each recovery
case mount a fresh screen, intercept the upload before mounting and have
`consumeRecoveredPickerAsset` resolve once with the same fake JPEG. Supply
`{ docType: 'vehicle_registration' }` first, then include the synthetic
`driverId: 'driver-qa'` and `vehicleId: 'B'` in the second case.

The screen reads `getDocumentVerificationStatus`, which keeps the first
row for each type across the driver. The alert and upload callbacks only
carry that type. Migration 00745 uses the active vehicle or the newest
remaining one when an insert omits the ID. This is a source observation.
No insert or actual reassignment occurred during the test.

## Proposed changes after review

Use the new Cuban Modern driver design throughout. Follow the migrated
vehicle cards in `apps/driver/app/profile/vehicles.tsx` for vehicle and
status hierarchy, `ProfileScreenHeader` and the `cubanLight` and `cubanDark`
surface, ink and line tokens. Check both saved themes. Keep identity,
rejection reason and action adjacent at enlarged text sizes.

1. Promote the ten checks to regression tests. Include a newer and older
   row for B to prove one replacement supersedes only its own history.
2. In `packages/api/src/services/driver.service.ts`, scope the existing
   latest-row selection to vehicle ID and type for vehicle_registration,
   vehicle_photo and operating_license. Keep a separate group for unassigned
   records. Keep the existing per-type behavior for driver documents.
   Preserve the driver filter. Check callers before changing the service.
3. In `apps/driver/app/profile/documents.tsx`, join current vehicles by ID
   from `getVehicles`. Name each card with the existing vehicle label helper.
   Handle identical labels for vehicles without plates with a localized
   disambiguator. Preserve single-vehicle and personal document behavior.
   Never guess an ambiguous target from the active vehicle or array order.
   If the vehicle cannot be confirmed, offer a retry or the vehicle list.
4. Carry the selected row's driver, vehicle and type through every alert,
   picker and compression step. Use the existing picker metadata for
   recovery. Before calling `uploadDocument`, confirm the current driver
   and vehicle still match. Pass the vehicle as argument six. Block double
   taps and clear the busy state on cancellation or failure. Never auto-send
   a vehicle image recovered without a verifiable target.
5. Keep the same target on refresh and after returning to the screen.
   Ignore stale results after a driver change. Keep vehicle approval, the
   active shift, onboarding, backend rules and other apps unchanged.

## Acceptance and risks

A verified A cannot hide a rejection for B. Replacing B once cannot
change A. Test switching the active vehicle while a picker is open,
signing out, a removed vehicle, a failed vehicle read, two identical
types, picker cancellation and retry. Confirm one history per personal
document type. Check labels and errors in Spanish, English and Portuguese.
Run driver and API tests, type checks, lint and locale checks after review.
Capture Android process recovery, camera and gallery, and iPhone gallery
and PDF behavior on an authorized QA device. Device checks are pending.

## Verification commands for the reviewer

Run at the repository root with dependencies installed.

```sh
rg -n 'launchPickerWithRecovery|consumeRecoveredPickerAsset|uploadDocument\(|getDocumentVerificationStatus' apps/driver/app/profile/documents.tsx
rg -n 'latestByType|async getVehicles|async uploadDocument' packages/api/src/services/driver.service.ts
git show HEAD:supabase/migrations/00745_multi_vehicle_drivers.sql | sed -n '723,750p'
(cd apps/driver && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 vehicleDocuments.screen editVehicle.screen)
```

The two existing suites passed all 20 checks on master. Neither suite
asserts the ten two-vehicle expectations above.

## Plan review

`tg-173-document-target-plan` awaits independent review for access,
dispatch and money as mapped through driverService. The opposite-model
runner is unavailable. No verdict or implementation is included.
