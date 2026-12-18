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

## Review round 1 fix

Codex code review round 1 (BLOQUEADO, B01 to B12 and R01). Each probe became a test that failed on `67cc9463e` and passes after the fix. Commands run in `apps/web` in the Linux sandbox; nothing contacted production or an external service.

| Finding | Test | Red (before the fix) | Green |
| --- | --- | --- | --- |
| B01 name strength before source precedence | `addressResults.screen.test.tsx`, "B01" | 2 failed: the spa came first with its own point; spa and hotel merged | passed (commit `8f36a71`) |
| B02 numbered houses beside a generic street | `addressResults.screen.test.tsx`, "B02" (adapter and component) | 2 failed: the merge kept only `['Calle Obispo']`; the box listed no #55 or #57 | passed (`8f36a71`) |
| B03 no map, destination searched from the booking origin | `bookAddresses.screen.test.tsx`, "B03" | 1 failed: "No se encontraron direcciones" for Hotel El Castillo next to a pickup restored in Baracoa | passed (`00b74e6`) |
| B04 a new origin drops the search of the old one | `addressResults.screen.test.tsx`, "B04" (debounce, request, visible list) | 3 failed: the Havana hotel stayed in the Holguín list | passed (`169ca9f`) |
| B05 Enter never picks a row of the previous query | `addressResults.screen.test.tsx`, "B05" | 1 failed: `onSelect` called with Hotel Nacional after typing Capitolio | passed (`169ca9f`) |
| B06 camera moving since before load | `bookWithoutWebGl.screen.test.tsx`, "since before load" | 1 failed: confirm enabled while the camera moved | passed (`a54ccf6`) |
| B07 a late GPS answer never replaces a confirmed pickup | `bookAddresses.screen.test.tsx`, "B07" | 1 failed: field became `GPSviejo e/ Azul y Rojo, Vedado` | passed, POST keeps `POINT(-82.3666 23.1136)` (`00b74e6`) |
| B08 a fix outside Cuba never fills the pickup | `bookAddresses.screen.test.tsx`, "B08" | 1 failed: field became `Rua Augusta e/ Paulista y Oscar Freire…` | passed; a fix in La Habana still fills it (`00b74e6`) |
| B09 editing an endpoint drops its point | `bookAddresses.screen.test.tsx`, "B09" | 1 failed: 2 ride POSTs after typing Teatro Martí | passed: no POST, button disabled, text kept (`00b74e6`) |
| B10 the ride carries names and streets | `bookAddresses.screen.test.tsx`, "B10" (in time, late, never) | 3 failed: field without Capitolio Nacional; ride sent before the street; base labels missing | passed: `A_FULL`/`B_FULL` and the original POINTs; late answer waited for; past 3 s the name and original address (`00b74e6`) |
| B11 saving with a nickname keeps the public place | `savedLocations.screen.test.tsx` | 2 failed: PATCH address `La Habana Vieja, La Habana`; an edited text without a pick was saved | passed: PATCH keeps `A_FULL`, the point and the label `Museo` apart, also after reload and edit (`6301344`) |
| B12 saved details go to the note only | `addressResults.screen.test.tsx`, "B12"; `bookAddresses.screen.test.tsx`, "B12"; `savedLocations.screen.test.tsx` | 2 failed: details undefined and pickup note empty; recents got `Museo` | passed: note `Puerta azul` in the pickup, moved by a swap, cleared on replacement, never in an address or recents; owner list shows it (`169ca9f`, `00b74e6`, `6301344`) |
| R01 recents keep neighbouring houses | `addressResults.screen.test.tsx`, "R01" | 1 failed: recents `['Calle Obispo #57']` | passed: both houses, no duplicate on repeat (`169ca9f`) |

Existing tests changed on purpose: `bookStoredPlace.screen.test.tsx` now expects "212 Cafe" in the field with its house and block (plan step 3), and `bookDeliveryForm.screen.test.tsx` waits 5 s instead of 2 s because a request waits up to 3 s for the street lines of its ends.

| Command | Result |
| --- | --- |
| `pnpm --filter @tricigo/web test` (`npx vitest run` in `apps/web`) | 119 files, 1344 tests passed |
| `pnpm exec tsc --noEmit -p apps/web` | No errors |
| `pnpm --filter @tricigo/web build` | Built |
| `npx eslint --config ../../tools/lint-rules.config.mjs` on the changed files | 0 errors; the 2 warnings in `book/page.tsx` predate this round |

All twelve P1 findings and R01 are fixed. Still open from the plan (not part of this round): reader assertions of step 4 and the `web.address_too_long` copy.
