# TG-338 | Scheduling a ride from the rider app and the website

The TS routes in d18ddd4e offer scheduling on both platforms. The rider
guides still describe a browser-local time and no native control.

1. Check the native and web booking routes, schedule fields, history lists,
   detail cards, service and clock helpers. Compare the three guides against
   the localized control labels, permitted window and opening time.
2. Document availability by version and switch, Cuban pickup time, confirmation,
   pending requests, the live handoff and what a refused cancellation means.
   Correct the technical note. Keep the app, flags, migrations and CMS untouched.
3. Repeat the copy checks and run the existing scheduling suites and documentation
   inventory. Check a device outside Cuba and transition to a live ride before
   release. No assertions about current switch values or rollout to all devices.
