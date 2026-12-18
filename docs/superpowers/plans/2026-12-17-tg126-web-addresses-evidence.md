# TG-126 | Implementation evidence

Branch `claude/tg126-web-addresses-plan`, on top of the plan commit `8d92099`. Commands run in the Linux sandbox from the repository root unless noted. Nothing contacted production or an external service: the screen tests use the fake Supabase backend and a local Nominatim double.

## Setup

| Command | Result |
| --- | --- |
| `corepack enable && pnpm install --frozen-lockfile` | Done, lockfile unchanged |

## Step 2: merge before capping (commit `43fb345`)

| Command (in `apps/web`) | Result |
| --- | --- |
| `npx vitest run src/screens/__tests__/addressResults.screen.test.tsx` with `src/lib/addressResults.ts` moved away (plan commit) | **Red**: the file fails to load (`@/lib/addressResults` missing), 0 tests run |
| Same, with the adapter present and the old `AddressAutocomplete` | **Red**: 6 failed, 11 passed. Failures: cap over the query's limit; Hotel Nacional first row was `Cerca de Universidad de La Habana` (the Plus code); Capitolio showed 2 options; `23 y 12` first row was `Calle 23 e/ 10 y 12`; far fuzzy streets shown instead of the empty message; Obispo #55/#57 not both listed |
| Same, after rewiring the component | **Green**: 17 passed |
| `npx vitest run src/screens/__tests__/addressAutocompleteClean.screen.test.tsx` | Before updating: 1 failed (the TG-105 code-only pick, intentionally superseded by the plan). After: 10 passed |
| `npx vitest run` (whole web app) | 117 files, 1320 tests passed |
| `npx tsc --noEmit -p .` | No errors |
| `npx eslint --config ../../tools/lint-rules.config.mjs <changed files>` | No problems |

Plan review R1 regressions are in `addressResults.screen.test.tsx`, "R1: distinct neighbours survive the shared dedupe": the shared `dedupeSearchResults` alone merges `Calle Obispo #55`/`#57` and `Cafetería La Esquina`/`Bar La Esquina` (asserted), the adapter keeps both pairs, the same hotel told by two sources and the same house from two sources are still merged, and the component lists both Obispo houses.

## Step 1, camera and confirm (commit `481ca85`)

| Command (in `apps/web`) | Result |
| --- | --- |
| `npx vitest run src/screens/__tests__/bookWithoutWebGl.screen.test.tsx` with `BookingMap.tsx` and `book/page.tsx` stashed (old code) | **Red**: 2 failed, 8 passed. The map was constructed without the La Habana center; a moving camera left confirm enabled |
| Same, with the change | **Green**: 10 passed |
| `npx vitest run` (whole web app) | 117 files, 1322 tests passed |
| `npx tsc --noEmit -p .` | No errors |
| `npx eslint ... src/app/book/BookingMap.tsx src/app/book/page.tsx ...` | 0 errors, 2 warnings in `book/page.tsx`, both present on the plan commit |

## Plan validation commands

| Command | Result |
| --- | --- |
| `apps/web`: `npx vitest run` of `addressResults`, `savedLocationsMap`, `bookingMap`, `bookMapCenter`, `bookGeolocation`, `bookShownAddress`, `bookSummary`, `bookRideRequested`, `bookDelivery`, `trackRide`, `rideHistory`, `trackShareEnded`, `trackStops`, `noScheduledRides` screen tests and `src/__tests__/i18nKeys.test.ts` | 15 files, 156 tests passed |
| `packages/utils`: `npx vitest run src/__tests__/pickedAddress.test.ts src/__tests__/addressSearch.test.ts src/__tests__/searchOutsideCuba.test.ts src/__tests__/shownAddressGuard.test.ts` | 4 files, 118 tests passed |
| `apps/driver`: `npx vitest run src/screens/__tests__/driverTripActions.screen.test.tsx src/screens/__tests__/tripsCardGrouping.screen.test.tsx` | 2 files, 68 tests passed |
| `node scripts/check-i18n-parity.mjs` | Parity OK, no missing translations |
| `git diff --check origin/master...HEAD` | Clean |
| `node scripts/review-areas.mjs --base origin/master` | `dispatch` (BookingMap, book page), plus `access` and `money` because `book/page.tsx` calls `customerService` and `corporateService` (file-level match; those calls were not changed) |

`bookAddresses.screen.test.tsx` and `savedLocations.screen.test.tsx` from the plan's list do not exist yet: they belong to step 3 (see the plan's status section).
