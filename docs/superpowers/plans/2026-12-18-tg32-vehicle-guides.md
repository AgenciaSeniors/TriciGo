# TG-32 — Picking a ride and finding local transport

1. Check the service cards, the sports motorcycle states and the public
   transport directory on the current branch and master. Trace the card
   visibility settings, pickup and destination links, and any constraints
   on switching service. Keep public pages distinct from actual booking.
2. Remove only service-options, moto-deportiva and transport from the
   pending list. Require failures for each missing note and Spanish guide.
3. Add technical notes and rider guides in Spanish, English and Portuguese.
   Check the routes, switches and captions against both revisions. Run
   the local coverage tests and the related service and route checks
   without sending alerts, requesting rides or publishing content.

## Verification

- On 523d6f9f, removing the three pending entries first made
  `node scripts/check-docs.mjs --base 523d6f9f` report the three missing
  notes and three missing Spanish guides. A separate source check failed
  on the missing global Moto Deportiva visibility key from 00680. The
  registry now includes that switch, web selection and web tracking.
- The default checker and the explicit base check now pass with 228
  screens, 87 features, 43 pending and 9 exceptions. All 15 checker
  tests and the i18n parity check passed. A temporary check compared
  47 highlighted labels and 42 screen references in nine localized
  articles against the working branch and master 4dafc144.
- Run Vitest from each package with the following filters to repeat
  the related tests. The client passed 102 cases, web 28 and utils 9.
  - client — motoDeportivaMarker bookRide.screen bookingSheetTg106 bookingCta
  - web — transporteRedirects bookRideRequested bookRidePreferences rideEvents
  - utils — motoDeportiva
- A temporary web test rendered the directory, generated province,
  city and airport routes, the three ServiceLanding variants and
  the comparison page. All 52 cases passed with Next link and image
  stand-ins and an empty published-post list. The test checked parent
  links to the generated routes and the Spanish calls to action pointing
  to /book. No device, live pricing, notification delivery or actual
  ride request was tested.
