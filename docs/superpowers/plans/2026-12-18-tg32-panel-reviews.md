# TG-32 — Ride reviews and vehicle review in the panel

1. Compare the two routes, their role checks, the vehicle card and
   the Spanish panel strings against master. Separate reading a review,
   featuring it and deciding an incident. Trace the vehicle queue and
   the difference between driver onboarding and later vehicle changes.
2. Remove only panel-reviews and panel-vehicles from pending. Check
   that both technical notes and all five Spanish guides are missing.
3. Supply both notes and the five guides in Spanish, English and
   Portuguese. Keep interface captions in Spanish. Verify highlighted
   captions, paths, coverage and the related local test suites.
   Do not change any data, review a live case or publish to the CMS.

## Verification

- Removing only the two IDs on bf06dcff yielded seven missing files
  and exit 1. After adding the notes and guides, both the default
  inventory and `node scripts/check-docs.mjs --base bf06dcff` passed
  with 228 screens, 87 features, 48 pending entries and 9 exceptions.
  All 15 tests in `node --test scripts/check-docs.test.mjs` passed.
- Compared all 159 highlighted captions and 15 route references in
  the new guides with the Spanish panel catalog and page or card
  source on this branch and master f2cdfe01. The permission file on
  master additionally exports the role list. The relevant policies
  and screens matched. The i18n parity check passed.
- Local Vitest runs passed 69 admin checks (vehicleReview, driverVehicles,
  riskyActions, panelLabels), 38 API checks (vehicle-review, case-ops)
  and 37 utility checks (adminPanelAccess).
- A temporary variant of the riskyActions fixture passed 16 more
  checks. For each of four roles, render every pair of visible and
  featured flags. Expect both controls for admins and super admins,
  only the visibility control for operators and neither for marketing.
  Opening the screen must record zero writes. This checks the UI
  with an in-memory backend. No live account, vehicle, message or
  publication was involved.
