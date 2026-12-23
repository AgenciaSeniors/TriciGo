# TG-13 · Passenger ride preferences after a profile failure

## Scope and acceptance

Exercise the existing profile screen through two synthetic HTTP recovery paths
for point 12. Keep the app, stores, service, shared UI, database and TG-104
layout checks unchanged. Add a passenger screen test in
`apps/client/src/screens/__tests__/ridePreferencesRecovery.screen.test.tsx`.

- A rejected read must show the translated error and retry, keep the form
  inaccessible and preserve the ride draft. Reject the first retry as well.
  After recovery show the saved temperature and clear the error without
  creating or patching a profile.
- A legacy profile can have two conflicting conversation flags. Reject the
  automatic repair and require the same safe fallback. On retry, serve a
  different temperature. Check that the repair uses the freshly read row,
  addresses the profile and preserves its other settings. Only the successful
  response may replace the draft and expose the form.

## Risks and verification

Use the real screen and customer service with the repository's fake backend.
Record the exact sequence of profile requests, so creating a row on a failed
read cannot pass. Confirm the tests detect three simulated regressions in
disposable copies, skipping the error screen, ignoring a rejected repair and
writing back a stale temperature.
Use the unchanged screen for the passing run. This exercise does not validate
device behavior or server authorization. Physical rounds are still required.

## Verification commands for the reviewer

Run from the repository root.

```sh
(cd apps/client && ../../node_modules/.bin/vitest run --maxWorkers=1 ridePreferences settings.screen)
(cd apps/client && ../../node_modules/.bin/tsc --noEmit --incremental false)
node_modules/.bin/eslint --config tools/lint-rules.config.mjs apps/client/src/screens/__tests__/ridePreferencesRecovery.screen.test.tsx
node scripts/check-i18n-parity.mjs
```
