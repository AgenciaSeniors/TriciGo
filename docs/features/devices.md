# Known devices and sign-out

The **Devices** list is a login registry, not a list of live sessions.
`register-login-device` records installations in `user_known_devices` (00355).
The separate `report_app_open` telemetry (00622) does not populate the list.
There is no per-screen feature flag.

- `deviceService.listMyDevices()` filters by the authenticated user's ID, newest
  `last_seen_at` first. This explicit filter matters for staff accounts too.
- `deviceService.revokeDevice()` removes a known-device row scoped to that account
  and row ID (00366). Both apps hide the remove action on the current installation
  and when they cannot identify it. The web offers the trash button on every row.
  This operation leaves session management untouched.
- The separately confirmed `authService.signOutAllDevices()` uses Supabase global
  sign-out. It also signs out the caller. Do not infer session status or immediate
  token expiry from either the presence or absence of a device row.

For QA, use a test account with two installations. Cancel removal and check both
rows remain. Remove the other device and reload. Test global sign-out separately
and check the success and error paths before claiming success.
