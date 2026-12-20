# TG-416 · Safety Center report history

## Reproduction

Both apps at `f60c0ff7`, version 1.8.1, 2026-12-20 15:05 UTC. Disposable
jsdom probes rendered Profile → Safety Center in Spanish, English and Portuguese.
The fake backend answered unrelated reads with empty results. Each screen made a
single GET to `/rest/v1/incident_reports`. No writes or button presses.

| Response | Driver history | Rider history |
| --- | --- | --- |
| 200, one synthetic incident | One report | One report |
| 200, empty array | Empty message | Empty message |
| 500, unavailable | Empty message, no error notice | Error toast and persistent empty message |

The six failure cases showed the same empty message as the successful empty
reads, with no retry button. All twelve successful controls passed. The rider
toast already covered by #1878 is real. Once dismissed, the incorrect empty
state remains. The driver profile SOS checks in #1897 exercise a separate action.

Two additional Spanish checks held the GET open and inspected the three
emergency number buttons before and after resolving it with an empty array.
This exposed a higher priority consequence in the rider app. While waiting,
none of the three buttons (106, 104, 105) was rendered. All three appeared
after the response. The driver app retained all three buttons but already
claimed the list was empty before the response. This check covers the profile
screen only. It says nothing about in-trip controls or the native dialer.

## Cause and scope

- `apps/driver/app/profile/safety.tsx` initializes incidents to an empty array,
  catches a rejected read without changing state and renders
  `safety.no_reports` whenever the array is empty.
- `apps/client/app/profile/safety.tsx` also starts with an empty array.
  `loadSafetyData` reports a failed read via a toast, then clears the screen-wide
  loading flag. Rendering only checks the array length.
- `packages/api/src/services/incident.service.ts` already throws on errors.
  Keep it unchanged. Leave reporting, sharing, contacts, SOS confirmation,
  dialer actions, permissions and delivery untouched. No backend, schema, native
  or accounting changes.

## Steps after plan review

1. Add `safetyHistory.screen.test.tsx` under each app's `src/screens/__tests__`.
   Use `installFakeSupabase` with a handler for the incident path. Hold a read
   pending, then fail it. Assert that no empty message appears during either
   state, that the three emergency number buttons remain available, and that a
   localized error and retry persist after failure. Keep the rider toast
   expectation. Confirm these tests fail before editing either screen.
2. Model the history separately as loading, failed or loaded with rows. Only
   loaded with zero rows can render `safety.no_reports`. Render a localized
   inline error and a `common:retry` button on failure. Preserve the existing
   five-row display cap and status labels. Keep loading UI inside history so
   it never replaces emergency actions. Do not gate trusted contacts on the
   outcome of this read or trigger their reload when retrying reports.
3. Bind each history result to the current user and latest read. Invalidate the
   request on unmount or owner change and clear obsolete data immediately.
   Do not run a request without a user. Prevent duplicate pending retries.
   Check delayed completion, failure followed by successful retry, a second
   failure, confirmed empty results and a populated list. Verify all three
   languages and no technical response text. Assert zero writes on this path.
4. Repeat the baseline suites, both new suites, type checks, lint and locale
   checks. On Android and iOS with isolated fixtures, confirm retry and screen
   reader focus. Inspect emergency actions without contacting any service.
   A supervised emergency exercise remains a separate task.

## Verification commands for the reviewer

Run from the repository root before implementation.

```sh
git grep -nE 'getMyIncidents|safety.no_reports|safety_load_failed|!loading' -- \
  apps/driver/app/profile/safety.tsx apps/client/app/profile/safety.tsx
printf '%s\n' apps/driver/app/profile/safety.tsx apps/client/app/profile/safety.tsx \
  packages/api/src/services/incident.service.ts packages/api/src/services/ride.service.ts \
  packages/api/src/services/trusted-contact.service.ts | node scripts/review-areas.mjs --stdin
(cd apps/driver && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 profilePromises.screen driverSos.screen)
(cd apps/client && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 safetyNumbers.screen safetyContacts.screen)
```

Baseline on this revision: 11 driver checks and 9 rider checks passed. These do
not assert whether the reports section tells the truth after a failed read.

## Plan review

Work ID `tg-416-safety-history-c27-plan`. Review required across both apps.
Mapped areas are access and dispatch, plus money through the imported ride
service. Independent runner unavailable. No completed round or verdict.
Implementation and its separate code review remain pending.
