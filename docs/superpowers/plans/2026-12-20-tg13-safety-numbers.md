# TG-13 · Passenger Safety Center emergency buttons

## Scope and risks

Point 13 requires checking the emergency numbers. The existing active-ride
test exercises the police fallback after an SOS. The passenger profile has
a separate set of three buttons. A swapped callback could show the right
service but pass another service's number to the phone.

Exercise the passenger Safety Center route with a fake signed-in user and
synthetic HTTP responses. Intercept the phone URL handler before mounting.
Never contact a service, send an SOS or write to an account. Do not modify
the route, design, translations, services or the device QA register.

## Acceptance

- In Spanish, English and Portuguese, check the displayed service names and
  the numbers from TG-116. Police uses 106, ambulance 104 and fire 105.
- Require a tap before handing off any number. Each tap should request
  exactly one matching telephone URL. There should be no additional HTTP
  requests from these buttons.
- Check an unavailable incident history as well as an empty one. Verify that
  a real read was attempted in each case and all three services remain
  available once the read settles.

## Verification

In a disposable test copy, change one target number without changing its
label and check that the suite fails. Repeat with a changed label and a
duplicate callback. Run the unchanged screen and nearby suites from the
repository root.

```sh
(cd apps/client && ../../node_modules/.bin/vitest run --maxWorkers=1 safetyNumbers safetyContacts rideActive.screen)
(cd apps/client && ../../node_modules/.bin/tsc --noEmit --incremental false)
node_modules/.bin/eslint --config tools/lint-rules.config.mjs apps/client/src/screens/__tests__/safetyNumbers.screen.test.tsx
node scripts/check-i18n-parity.mjs
```

The tests cover rendered labels and the handoff to a stub. Device layout,
the native dialer and the separate team-only SOS exercise are outside this
check.
