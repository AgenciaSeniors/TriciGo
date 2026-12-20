# TG-12 · Driver profile SOS confirmation

Point 9 includes the SOS action. The profile Safety Center has a separate
handler from the trip toolbar. It also works while the driver has no active
ride. The existing profile tests exercise the three direct service numbers.

## Test scope

Add `apps/driver/src/screens/__tests__/driverProfileSos.screen.test.tsx` only,
alongside this plan. Render the profile screen in jsdom with synthetic stores
and a fake Supabase transport. Intercept the alert and phone handoff. Never
use a live account, a real dialer, a contact or a network service.

- Open and cancel the dialog. No incident, broadcast or phone handoff is allowed.
- Confirm without a ride or usable GPS. The broadcast must omit the ride and
  report null coordinates. No incident should be filed. Verify a single request
  to dial 106 even while the broadcast is pending. Ignore another press during
  that wait, then allow a new confirmation after failure.
- Confirm with an active ride and a valid synthetic position. Reject the report
  and broadcast independently of the phone handoff. Check the ride context,
  reporter, position and a single request to dial 106.

## Verification

Use disposable faults in an isolated copy to check that the assertions catch a
wrong phone number, a made-up position and a missing report. Run the same tests
against untouched code alongside `driverSos.screen` and `profilePromises.screen`.
Run driver type checks, focused lint and the PR gate. No changes to the access
or dispatch paths under test. Native alerts, dialer behavior and the supervised
team-only exercise on devices remain outside this offline test.
