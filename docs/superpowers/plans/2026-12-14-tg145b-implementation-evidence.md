# TG-145 part B implementation evidence

Date: 2026-12-14. Implements the five steps of
[the reviewed plan](2026-12-14-tg145b-panel-records.md), including its coordinator decisions.
The existing part A implementation remains in place. No commit, network request, database apply,
deployment or PR operation was performed.

## Files and implementation steps

| File | Purpose |
| --- | --- |
| `apps/admin/src/app/drivers/[id]/page.tsx` | Steps 1 and 2: public name fallback, authoritative reviews, document/churn availability, recent driving rides and work-wallet entries; retain vehicle review. |
| `apps/admin/src/app/users/[id]/page.tsx` | Steps 1 and 2: public name fallback, unavailable lifetime spend, scoped histories and identity-keyed record mounting. |
| `apps/admin/src/app/rides/[id]/page.tsx` | Step 3: normalized endpoints, role-gated trail/offers, one chronology and independent transition/pricing errors. |
| `apps/admin/src/components/panel/DriverDetailReadOnly.tsx` | Steps 1 and 2: safe marketing summaries, shared review result, independent auxiliary states and scoped histories. |
| `apps/admin/src/components/panel/UserDetailReadOnly.tsx` | Steps 1 and 2: exact-count availability, public name fallback, safe passenger history and unavailable wallet. |
| `apps/admin/src/components/panel/RideDetailReadOnly.tsx` | Step 3: shared chronology and explicitly unavailable sensitive evidence for marketing. |
| `apps/admin/src/components/panel/ReviewsReadOnly.tsx` | Step 1: share its authoritative summary with the marketing driver metric without another summary request. |
| `apps/admin/src/hooks/useRecordSection.ts` | Steps 1 through 4: identity/attempt-scoped loading, retry and late-response disposal. |
| `apps/admin/src/components/panel/RecordSectionState.tsx` | Steps 1 through 4: shared localized loading, unavailable and retry presentation. |
| `apps/admin/src/components/panel/RecordPersonSummary.tsx` | Step 1: review-count-aware rating, independently queried last completed ride and both document populations. |
| `apps/admin/src/components/panel/RecordRides.tsx` | Step 2: 20-row scoped safe ride history, ride links and previous/next pages. |
| `apps/admin/src/components/panel/RecordWalletEntries.tsx` | Step 2: role-gated account/page-scoped signed ledger evidence with no client totals. |
| `apps/admin/src/components/panel/RideRecordMap.tsx` | Step 3: independent trail loading and admin/operator/marketing evidence boundaries. |
| `apps/admin/src/components/panel/RideRecordMapCanvas.tsx` | Step 3: SSR-disabled Leaflet boundary, endpoint markers and actual segmented trail. |
| `apps/admin/src/components/panel/RideRecordOffers.tsx` | Step 3: read-only assist context boundary, malformed/empty/error states and sent-offer timestamps. |
| `apps/admin/src/components/panel/RideRecordTimeline.tsx` | Step 3: shared ordered chronology, repeated transitions, request creation and stored-time fallback. |
| `apps/admin/src/components/panel/FraudAlertDetails.tsx` | Step 4: readable supported fields and bounded escaped technical disclosure. |
| `apps/admin/src/app/fraud/page.tsx` | Step 4: mount the detail disclosure at every table breakpoint and retain person cells. |
| `apps/admin/src/app/pois/page.tsx` | Step 4: submissions navigation for allowed roles, including marketing. |
| `apps/admin/src/app/pois/submissions/page.tsx` | Step 4: typed list reader, optional person attribution, identity guard and local retry; retain moderation gates. |
| `apps/admin/src/app/live-map/page.tsx` | Step 5: draw/frame the same valid visible points, explicit fit action and stable polling viewport. |
| `apps/admin/src/components/maps/MapFitBounds.tsx` | Steps 3 and 5: deduplicate valid points, zero/one/multiple framing and explicit fit-key handling. |
| `packages/api/src/services/_optional-read.ts` | Step 1: isolate auxiliary reply errors and rejected transport promises. |
| `packages/api/src/services/admin.service.ts` | Steps 1 through 3: honest summaries, document flags, signed account ledger reader and normalized ride endpoints. |
| `packages/api/src/services/panel-read.service.ts` | Steps 1 through 3: exact counts, safe scoped histories, latest completion and independent section flags. |
| `packages/api/src/services/location.service.ts` | Step 3: current-driver track in 500-row pages, 5000-row partial ceiling and invalid-point breaks. |
| `packages/api/src/services/poi.service.ts` | Step 4: unchanged submissions RPC contract plus one optional batched public-users attribution read. |
| `packages/api/src/services/_postgis-point.ts` | Steps 3 and 5: reject nonnumeric GeoJSON coordinates instead of coercing null/empty values to a false point. |
| `packages/api/src/index.ts` | Steps 3 through 5: export the existing point decoder/type and local submissions result type. |
| `packages/api/src/services/__tests__/panel-read.test.ts` | Update existing detail assertions for independent availability and exact counts; preserve list contract tests. |
| `packages/api/src/services/__tests__/panel-records.test.ts` | Steps 1 through 3 and 5: 26 query/summary/track/decoder cases, including negative baseline evidence. |
| `packages/api/src/services/__tests__/poi.test.ts` | Step 4: 4 RPC, batching, empty-batch and attribution failure cases. |
| `apps/admin/src/screens/__tests__/panelRecords.screen.test.tsx` | Steps 1 and 2: 39 fake-HTTP record, role, summary, paging, race and vehicle regression cases. |
| `apps/admin/src/screens/__tests__/rideRecordEvidence.screen.test.tsx` | Step 3: 19 role, evidence, malformed response, chronology, reassignment and no-mutation cases. |
| `apps/admin/src/screens/__tests__/panelRecordDetails.screen.test.tsx` | Step 4: 11 responsive structure, escaped evidence, attribution, retry and POI capability cases. |
| `apps/admin/src/screens/__tests__/liveMapBounds.screen.test.tsx` | Step 5: 3 real-reader/Leaflet-adapter cases for visible points, layer failure and polling. |
| `apps/admin/src/components/maps/MapFitBounds.test.tsx` | Steps 3 and 5: 7 adapter-spy cases for zero/one/multiple points, late data and filter changes. |
| `apps/admin/src/screens/__tests__/panelRecordCopy.test.ts` | Step 5: actual es/en/pt key/placeholder parity and new-copy punctuation checks. |
| `packages/i18n/src/locales/es/admin.json` | Steps 1 through 5: neutral Cuban Spanish record labels and states. |
| `packages/i18n/src/locales/en/admin.json` | Steps 1 through 5: matching English record labels and states. |
| `packages/i18n/src/locales/pt/admin.json` | Steps 1 through 5: matching Portuguese record labels and states. |

This evidence document records the file mapping, executed checks and handoff limits.

## Executed checks

- Admin: **11 focused files, 161 tests passed**. This includes the five unchanged part A/charge/cancellation regression files.
- API: **8 focused files, 253 tests passed**. Existing parser, assist and vehicle-review regressions remain green.
- TypeScript: `apps/admin`, `packages/api` and `packages/types` each exited **0**.
- Changed TypeScript/TSX files: ESLint exited **0**, with **0 errors and 2 existing warnings**.
  The original driver document button already had `bg-white` without a dark sibling;
  the original POI list already omitted `handleActivate` from its memo dependencies.
- `git diff --check`: exit **0**.
- Review-area script reports access, money and dispatch for the branch, which also includes part A.
- The forbidden list pages, `_search.ts`, list service methods, migrations and database tests were left unchanged by this implementation.

Run the exact focused test commands from their package directories:

```sh
# packages/api
node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/panel-records.test.ts src/services/__tests__/poi.test.ts src/services/__tests__/panel-read.test.ts src/services/__tests__/admin.test.ts src/services/__tests__/location.test.ts src/services/__tests__/postgis-point.test.ts src/services/__tests__/ride-assist.test.ts src/services/__tests__/vehicle-review.test.ts

# apps/admin
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/panelRecords.screen.test.tsx src/screens/__tests__/rideRecordEvidence.screen.test.tsx src/screens/__tests__/panelRecordDetails.screen.test.tsx src/screens/__tests__/liveMapBounds.screen.test.tsx src/components/maps/MapFitBounds.test.tsx src/screens/__tests__/panelRecordCopy.test.ts src/screens/__tests__/panelPeople.screen.test.tsx src/screens/__tests__/panelLabels.screen.test.tsx src/screens/__tests__/driverVehicles.screen.test.tsx src/screens/__tests__/rideCharge.screen.test.tsx src/screens/__tests__/rideCancelReason.screen.test.tsx

# Repository root
node node_modules/typescript/bin/tsc --noEmit -p apps/admin
node node_modules/typescript/bin/tsc --noEmit -p packages/api
node node_modules/typescript/bin/tsc --noEmit -p packages/types
node scripts/review-areas.mjs --base origin/master
git diff --check
```

ESLint used the installed runner and explicit changed/new `.ts`/`.tsx` paths:
`node node_modules/eslint/bin/eslint.js --config tools/lint-rules.config.mjs <changed files>`.

## Negative baseline evidence

Existing implementation files were temporarily restored from their pre-task bytes, including the
API exports, parser and translations. New test files and standalone new component modules stayed
available so the test runner could import them. The existing consumers and readers therefore exercised
the previous implementation. All restored files were recovered automatically after the comparison.

| New focused file | Failed against previous implementation | Additional passing checks |
| --- | ---: | ---: |
| API `panel-records.test.ts` | 25 | 1 |
| API `poi.test.ts` | 4 | 0 |
| Admin `panelRecords.screen.test.tsx` | 31 | 8 |
| Admin `rideRecordEvidence.screen.test.tsx` | 18 | 1 |
| Admin `panelRecordDetails.screen.test.tsx` | 7 | 4 |
| Admin `liveMapBounds.screen.test.tsx` | 3 | 0 |
| Admin `MapFitBounds.test.tsx` | 6 | 1 |
| Admin `panelRecordCopy.test.ts` | 1 | 0 |
| **Total** | **95** | **15** |

All **110 new cases** pass with the implementation. The 15 additional checks cover preserved
behavior or isolated new components; they are not counted as demonstrated regressions of the old
consumers. The operator POI-navigation guard was also checked separately against the original POI page.

The first full negative admin run was interrupted because a fixed `Date.now` spy also froze the
polling assertion's timeout. The fixture now computes a relative date using the real clock. The
second full comparison completed with a bounded process timeout. This fixture change did not alter
production behavior. An optional process-list diagnostic was denied with
`zsh:1: operation not permitted: ps`; it was not retried and did not block validation.

## Acceptance coverage

1. Ride evidence and roles: `rideRecordEvidence.screen.test.tsx`, including closed rides and exact mutation-request absence.
2. Scoped ride/ledger history: `panel-records.test.ts` and `panelRecords.screen.test.tsx`, with exact filters/orders/ranges and signed values.
3. Honest spend, rating, last ride and names: both record test files, including a real 999-day gap and a genuine 5.0 rating.
4. Document populations and repeated plates: both record test files plus unchanged `driverVehicles.screen.test.tsx` and `vehicle-review.test.ts`.
5. Fraud/POI details: `panelRecordDetails.screen.test.tsx` and `poi.test.ts`.
6. Map framing: `MapFitBounds.test.tsx` and `liveMapBounds.screen.test.tsx`.
7. Failure isolation and pending identity/account/page changes: service and screen record tests, plus rejected attribution transport coverage.
8. Copy/types/focused regressions: `panelRecordCopy.test.ts`, the commands above and the unchanged focused regression files.

## Deliberate exclusions and handoff

- Lifetime ride spend remains unavailable: there is no established complete server aggregate in scope.
- Auth-only names remain unavailable: only public `users.full_name`, phone, real email and short-id fallback are authorized.
- Operators receive endpoints with an unavailable GPS trail; marketing receives unavailable GPS, wallet and sent offers. Existing permissions are unchanged.
- Lists `/rides`, `/users`, `/drivers`, their service contracts and TG-146 work are excluded by the coordinator's scope.
- No migration, view, RPC, policy, permission expansion, dispatch action or new money control is introduced.
- `PersonCell`, existing embeds, vehicle duplicate detection and approval rules are reused from part A/current code.
- RLS and real Leaflet geometry were not exercised against a database or authenticated browser. jsdom proves request boundaries and DOM structure.
- The orchestrator still runs `pnpm lint`, `pnpm check-types`, `pnpm check:i18n`, touched/dependent package tests and the required opposite-model code review.
- Manual browser follow-up covers actual Leaflet bounds, narrow fraud layout and marketing records. No authenticated browser runner exists for these new paths in this change.

## Verification retry 1

The orchestrator found one related admin regression in
`panelApproveDestructive.screen.test.tsx`. The approval hint had replaced TG-140's
missing-documents explanation, and the old fixture supplied no exact document count.

- `apps/admin/src/app/drivers/[id]/page.tsx`: restore `drivers.approve_missing_docs`
  beside the disabled approval button when document coverage is complete. Keep
  unavailable coverage marked unavailable. Both document summary labels and approval
  eligibility remain unchanged.
- `apps/admin/src/screens/__tests__/panelApproveDestructive.screen.test.tsx`: give the
  successful empty document fixture an exact count of zero, assert the explanation
  beside the button, and add missing-count, truncated and denied-read cases.
- This evidence document records the retry without replacing the earlier validation results.

From `apps/admin`, the existing approval assertion failed before the correction with:

```sh
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/panelApproveDestructive.screen.test.tsx -t 'shows "Aprobar" without opening a menu'
```

After the correction, the focused file passed:

```sh
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/panelApproveDestructive.screen.test.tsx
# Test Files  1 passed (1)
#      Tests  25 passed (25)
```

The three additional cases preserve unavailable-count behavior. Broad suites and types
were left to the orchestrator as requested for this retry.

## Verification retry 2

The orchestrator's second run passed admin, API, mobile, types, lint and copy checks.
Web reported three test failures and four worker-start errors. The log includes
`Timeout waiting for worker to respond`, test durations above 300 seconds despite
30-second timeouts, and 317.95 seconds in setup. These observations indicate runner
stalling; they do not establish a functional regression in TG-145.

The six affected files passed unchanged with one worker, from `apps/web`:

```sh
node ../../node_modules/vitest/vitest.mjs run src/__tests__/safetyNumbers.test.tsx src/__tests__/hydrationLanguage.test.tsx src/__tests__/codeLinkShare.test.ts src/__tests__/legalPagesSsr.test.tsx src/screens/__tests__/webFooter.screen.test.tsx src/__tests__/footerGrid.test.tsx --maxWorkers=1
# Test Files  6 passed (6)
#      Tests  81 passed (81)
#   Duration  3.88s
```

Reviewed or executed without modification:

- `apps/web/src/__tests__/safetyNumbers.test.tsx`: emergency labels and telephone links.
- `apps/web/src/__tests__/hydrationLanguage.test.tsx`: deferred hydration and language switching.
- `apps/web/src/__tests__/codeLinkShare.test.ts`: share-card metadata; its worker had failed to start externally.
- `apps/web/src/__tests__/legalPagesSsr.test.tsx`: server-rendered legal content; its worker had failed to start externally.
- `apps/web/src/screens/__tests__/webFooter.screen.test.tsx`: footer content; its worker had failed to start externally.
- `apps/web/src/__tests__/footerGrid.test.tsx`: footer layout; its worker had failed to start externally.
- `apps/web/vitest.config.ts`: uses the shared web-screen configuration.
- `packages/screen-test/src/setup-web.ts`: shared language reset and screen cleanup.
- `packages/i18n/src/web.ts`: web language loading and hydration snapshots.
- `apps/web/src/app/providers.tsx`: existing web language/provider behavior.

Comparison against `origin/master` found no changes in `apps/web`, `packages/screen-test`,
the web i18n implementation, or the English/Spanish common translations used by the
failing assertions. No application, test, timeout or worker configuration was changed
for this retry. Only this evidence document was updated. The full related web run
remains for the orchestrator; limiting its worker concurrency is a diagnostic option.
