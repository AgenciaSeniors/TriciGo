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
