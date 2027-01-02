# Account and device preferences

Both apps enter settings through the profile. The passenger app opens
a language picker. The driver row cycles through Spanish, English and
Portuguese. Both apply the selection locally, write `tricigo_language`
and attempt to update `users.preferred_language` (00001). On startup,
the passenger app falls back to a supported device language and then
Spanish. The driver fallback is Spanish. Web loads its own translation
resources and can reject a choice when a download fails.

## Passenger preferences

Mobile and web offer cash, TriciCoin and mixed payment through
`customer_profiles.default_payment_method` (00001). The app needs
the customer profile and restores the previous choice on a failed write.
Check the actual booking before relying on a preference. The passenger
app's `useMapDetail` stores the optional 3D layer on the device. Web
offers appearance settings separately.

News by e-mail is `users.marketing_opt_in`, written here, in the web profile and by the
link at the end of each marketing e-mail (`/correos/baja`, 00823). That page only takes people
out, when they press its button: opening the link changes nothing.

## Driver preferences

The pickup limit cycles through unrestricted, 1, 2, 3 and 5 km.
`driverService.updateMatchPreferences` saves changes. The screen
rolls back a failed save. The matching logic (00257, 00262, 00524)
compares driver-to-pickup distance with the driver's limit in addition
to the search radius. It treats an estimated trip over 10 km as long.
The long-trip toggle and the pickup limit apply independently.

Test the two language controls, a failed web resource download and
failed preference writes with local mocks. Verify the visible choice
after reopening the screen. App notification choices still depend on
the device's permission to display alerts.
