# TG-12 item 7 — Resume a delivery from saved proof

1. Recreate a cargo trip on a fresh driver screen with synthetic HTTP responses
   for the saved pickup photo, recipient code validation and delivery photo.
   Compare the next visible step with an incomplete record. Keep all camera,
   upload, ride, code and payment operations offline.
2. Check test sensitivity by reverting the saved-proof handling in a disposable
   copy or substituting a missing proof in the fixture. Restore the intended
   fixture and run the driver checks. Record which regressions the tests detect.
3. Document the simulation boundary and remaining cold-start device checks.
   If an app defect appears, preserve the reproduction separately and leave
   runtime changes to a reviewed follow-up.

## Results before round A

The six cases in `deliveryRecovery.screen.test.tsx` exercise DriverTripView
and DeliveryPhotoSheet after a fresh mount with an existing cargo ride.
The stores are seeded in memory. The HTTP backend is synthetic. Navigation,
native speech and trip transitions are isolated. This does not exercise
restoring the store from disk, a native camera, uploads or actual delivery.

| Saved proof | Next step after the read |
|---|---|
| No pickup photo at pickup | Take pickup photo |
| Pickup photo at pickup | Start |
| In progress without validation, with or without delivery photo | Enter recipient code |
| In progress with validation only | Take delivery photo |
| In progress with validation and delivery photo | Confirm arrival |

All six passed. Removing the saved proof from the simulated response broke
the start, validated code and arrival cases. Restoring it returned all six
to green.

## TG-172 reproduction

The screen treats an unresolved read as absent proof. Holding the response
exposed one premature control in each of three cases. Returning HTTP 503
left the same problem in both tested states. One read was observed per
failed case, with no visible retry. We did not press the premature controls.
No duplicate upload or duplicate validation has been established.

For each probe, copy `apps/driver/src/screens/__tests__/deliveryRecovery.screen.test.tsx`
to `deliveryProbe.screen.test.tsx` in the same directory in a disposable checkout.
Keep everything through the declaration of `detailsPath` and replace the rest
with one block below. Run `pnpm --filter @tricigo/driver test deliveryProbe.screen`.
These assertions describe the desired behavior and currently fail. Keep
the temporary copy out of the regular suite until the fix is reviewed.

### Pending read

```tsx
  const error = vi.spyOn(console, 'error');
  let finish!: () => void;
  backend.onPath(detailsPath, () => new Promise<Response>((resolve) => {
    finish = () => resolve(json([{ ride_id: ride.id, package_description: 'Paquete de prueba', ...proof }]));
  }));
  vi.spyOn(rideService, 'subscribeToWaypoints').mockReturnValue(backend.client.channel('test-stops'));
  await renderScreen(DriverTripView);
  await waitFor(() => expect(finish).toBeTypeOf('function'));
  const photo = queryAllButtons(trip('take_delivery_photo')).length;
  const code = queryAllButtons(trip('validate_otp')).length;
  finish();
  await waitFor(() => expect(screenText()).toContain('Paquete de prueba'));
  expect(error).not.toHaveBeenCalledWith('[DriverTripView] Failed to load delivery details', expect.anything());
  if (proof.pickup_photo_url && status === 'arrived_at_pickup') expect(photo).toBe(0);
  if (proof.delivery_otp_validated_at) expect(code).toBe(0);
}

describe('TG-172 pending read', () => {
  it('hides the pickup button', () => reopen('arrived_at_pickup', pickup));
  it('hides code entry after verification', () => reopen('in_progress', verified));
  it('hides code entry after delivery', () => reopen('in_progress', { ...verified, ...delivered }));
});
```

### Failed read

```tsx
  const error = vi.spyOn(console, 'error');
  backend.onPath(detailsPath, () => json({ message: 'Offline QA' }, { status: 503 }));
  vi.spyOn(rideService, 'subscribeToWaypoints').mockReturnValue(backend.client.channel('test-stops'));
  await renderScreen(DriverTripView);
  await waitFor(() => expect(error).toHaveBeenCalledWith(
    '[DriverTripView] Failed to load delivery details', 'Offline QA',
  ));
  expect(queryAllButtons(trip('take_delivery_photo'))).toHaveLength(0);
  expect(queryAllButtons(trip('validate_otp'))).toHaveLength(0);
}

describe('TG-172 failed read', () => {
  it('hides the pickup button', () => reopen('arrived_at_pickup', pickup));
  it('hides code entry', () => reopen('in_progress', verified));
});
```

For a future fix, keep pending, failed and missing proof distinct. Recheck
the current ride on retry and ignore late responses for a previous ride.
Keep the server proof requirements intact. On a QA device force a cold
start after each successful step, throttle the connection, then interrupt
and restore it. Record the prompt before and after the response and check
whether any step must be repeated.

## TG-172 implementation plan

**Goal.** After a cold start, show the first outstanding step only after
reading proof for the current cargo ride. A second attempt to verify a
code can consume a limited attempt. The five probes above demonstrate a
visible prompt, not an actual upload or consumed attempt.

1. Promote the three delayed and two failed reads to
   `apps/driver/src/screens/__tests__/deliveryRecovery.screen.test.tsx`.
   Assert that the primary start or arrival action cannot replace the
   hidden photo sheet while the read is unresolved. On failure check a
   visible retry, restore the fixture and press it once. Require exactly
   one additional details read and no photo, OTP or ride transition calls.
2. In `apps/driver/src/components/DriverTripView.tsx`, model the read as
   pending, failed or ready for one ride ID. Treat an ID mismatch as
   pending on the first render, before effects run. Keep local upload
   flags scoped to that ID. Invalidate in-flight work on retry, unmount,
   ride change or leaving cargo mode. Exercise a late first response
   after the second ride has loaded.
3. Return the loading or retry UI in the proof slot at pickup or in
   progress. Gate the normal primary action independently. Simply
   clearing both photo flags would expose it. Keep cancellation, contact,
   stops and navigation available. Reuse the existing localized retry
   action and check any new explanatory text in all three driver locales.
4. A successful row with empty proof fields starts the normal proof
   flow. A null row supplies no evidence about previous uploads. Show
   the unavailable state and allow another read. Keep the legacy RPC
   fallback inside the existing service. Pass a current row to
   `deliveryProofProgress` and keep validated OTP separate from a delivery
   photo. Test all three restored steps and the ordinary passenger path.

No change to the server proof requirement, access checks, payment or
dispatch. The main risks are bypassing proof, stranding a legitimate
first upload and reusing state from another ride. Confirm the null-row
contract with the reviewer before implementation.

## Verification commands for the reviewer

Run from this branch with dependencies installed. The current suite
covers successful reads. Reproduce the failures separately as above.

```sh
pnpm --filter @tricigo/driver exec vitest run deliveryRecovery.screen deliveryProof --maxWorkers=2
git grep -nE 'needsPickupPhoto|needsDeliveryPhoto|getDeliveryDetails|deliveryProofProgress' -- apps/driver/src/components/DriverTripView.tsx
git grep -n -A23 'async getDeliveryDetails' -- packages/api/src/services/delivery.service.ts
```

## Plan review

Work ID `tg172-driver-proof-plan`. Pending independent review of access,
dispatch and money. No verdict recorded. This PR makes no runtime change.

The reviewer commands passed locally on December 18. The plan review
could not start because the independent runner was unavailable.

### Implementation review (December 18, branch `claude/tg172-185-driver-trip`)

Read against master after TG-113. The premises still hold: `DriverTripView`
read the details once per ride, treated a pending or failed read as absent
proof and offered no retry. Adapted as follows.

- **Null row keeps today's behaviour.** The plan asked to treat a null row
  as unavailable. The contract was not confirmed with a reviewer, and the
  brief says to keep the working flow on doubt, so a successful read with
  no row starts the normal proof flow, as before. The server still checks
  each proof (`record_delivery_photo`, `validate_delivery_otp`). Revisit if
  the reviewer confirms that a null row should block.
- **State.** One `detailsRead` value `{ rideId, status, details }` with
  `pending | failed | ready`. A value for another ride counts as pending on
  the first render. The read effect drops late answers on retry, ride
  change, leaving cargo mode and unmount. The upload flags are stored as the
  ride ID they belong to.
- **UI.** While the proof is unknown, the proof slot shows a loading line
  (`trip.delivery_proof_loading`) or, after a failure, an explanation
  (`trip.delivery_proof_failed`) and the existing `common.retry` action.
  The primary step action is hidden independently of the photo sheet.
  Cancel, contact, stops and navigation stay. A photo this screen just
  uploaded still counts for its ride without the read.
- **Tests.** `deliveryRecovery.screen.test.tsx` adds four pending cases,
  two failed-then-retry cases (exactly one extra read, no upload, OTP or
  transition) and a late answer for the previous ride. On the base all
  seven failed. Two negative controls in a disposable copy (pending treated
  as known, and no ride scoping of the result) turned 7 and 1 cases red.
