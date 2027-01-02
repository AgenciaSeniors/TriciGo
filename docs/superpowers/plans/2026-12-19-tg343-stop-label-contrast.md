# TG-343 — Contrast on passenger stop cards

## Reproduction

TG-100 identified small text using the subtle ink token on dark cards.
In the passenger app the home tab renders RideActiveView during an active
trip. When it has waypoints it passes the resolved scheme and each stop's
address and times to StopsList. Each row paints its own elevated background.
In dark mode the 10-point status and the 14-point visited address both use
#6B7F8F on #11172A, which gives 4.29:1.

## Steps

1. Extend the existing stop list screen test. Render a departed, arrived,
   next and pending stop in both themes. Read each label and address and
   measure the foreground against the actual row. Require at least 4.5:1.
2. Use the existing dark secondary ink for those texts only. Keep the light
   palette, stronger unvisited addresses, map markers, close icon, callbacks,
   visited-state logic and order unchanged. The component itself imports
   no services. Leave the live ride route and its services untouched.
3. Run the stop list regressions, active ride tests, type checks, lint and
   locale parity. Verify the translated labels and removal names in Spanish,
   English and Portuguese with the existing screen fixture.
4. Follow up on Android and iPhone in both themes. Check the card labels
   and the addresses before arrival and after departure on a test trip.
   The synthetic screen suite does not cover device rendering.
