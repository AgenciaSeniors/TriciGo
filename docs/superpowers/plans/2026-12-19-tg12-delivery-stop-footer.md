# TG-12 item 7 | Saved delivery proof at the last stop

After #1783 the pinned action slot carries the proof status while the
driver waits at pickup. An in-progress delivery can also have a stop.
The driver must be able to arrive and depart before that slot changes
to the proof status. A restored delivery must keep completed proof steps.

## Scope and checks

1. Extend only `deliveryProofFooter.screen.test.tsx` in the driver
   screen suite. Use a synthetic cargo ride, one stop, a local channel
   and the fake details endpoint. Leave the product and APIs unchanged.
2. Hold the proof read across arrival and departure. After departure the
   footer should show the pending read, then the destination action when
   both proofs are saved. If the read failed before the stop, the retry
   belongs in the footer only after departure. A retry returning a verified
   code without a delivery photo should offer the photo without asking
   again for the code.
3. Run the new cases against the screen before #1783, then against master.
   In a disposable copy remove the stop guard to check that the scenarios
   detect a proof notice replacing a stop action. Restore the exact source
   before running the related suites.

## Verification commands for the reviewer

From `apps/driver` run `pnpm exec vitest run --maxWorkers=1 deliveryProofFooter deliveryRecovery driverTripDistances`.
Check types, lint and locale parity. No real ride, upload or code submission.
The screen harness checks slot membership and transitions. The collapsed
sheet, camera and physical-device checks remain open in TG-359 and TG-12.
