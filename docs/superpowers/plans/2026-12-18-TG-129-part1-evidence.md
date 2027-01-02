# TG-129 part 1 | Evidence: prices on /moto, /triciclo, /auto and /mensajeria

**2026-12-18 · branch `codex/TG-129-plan` (PR #1543) · plan: `2026-12-18-TG-129-public-fares.md`, "Part 1 implementation plan".** Only part 1. Parts 2 to 4, `/cotizar` and the public request path are out of scope: the service pages keep `/book` as their destination. No SQL, no migration, no production or external service was contacted. Every price below comes from synthetic fixture rows.

## Decisions taken for part 1 (Eduardo can change them)

| Decision | What was done |
| --- | --- |
| Meaning of "desde" | The band lower bound for all four vehicles: `calculateBaseFare` with 0 km and 0 min, i.e. the greater of the band base and the band minimum. Never presented as a route quote. |
| Vehicles per page | Moto: `moto_standard`. Triciclo: `triciclo_basico`. Auto: `auto_standard` and `auto_confort`. Mensajería: the four. No Moto Deportiva, no hourly cargo. |
| Freshness (R2) | No uncached read per visit. The pages keep incremental revalidation, now every 600 s (`revalidate = 600`, was 3600), and the reader keeps a successful read for 600 s per process and shares one read among requests that arrive together. A failure is never kept. The page says the prices are approximate and change with the hour. |
| Missing band (R4) | A vehicle whose rows do not describe exactly the four bands, every day, with valid amounts, shows no number. This is deliberate: the app falls back to `service_type_configs` when no rule matches, but a missing or overlapping band is a data error, and a guessed price is worse than none. The rest of the page and the other vehicles still render. |
| Wait cap (R3) | `max_billable_wait_minutes` is read from `platform_config` (anon can read it, 00517) and named in the text. If it cannot be read, the text says there is a cap without a number. |
| Booking destination | Unchanged (`/book`). The delivery page's button says "Enviar un paquete". |
| Airport note | Only on `/auto` (passenger cars pay the zone minimum, 00725; deliveries never do). |

## What changed

* `apps/web/src/lib/public-fares.ts`: pure. Builds the per-vehicle schedule from config and rule rows, validates bands (minute or zero-second precision, all seven days, one row per band, non-negative amounts, configuration floor not above a band minimum), the boundary helper, the wait rule text and the wait-charge check.
* `apps/web/src/lib/public-fares-server.ts`: `server-only`, its own anonymous client. Three parallel reads (configs of the four vehicles, active unzoned rules, the wait cap), 2,000 ms in total, 600 s cache of a success only.
* `apps/web/src/components/PublicFares.tsx`: one small table per vehicle (caption, band, "Desde N CUP" with `formatCUP`), notices for waiting, weather, airport (Auto only), approximation and availability; on a total failure "Ahora no podemos mostrarte los precios. Consulta el estimado en la app."
* `apps/web/src/components/ServiceLanding.tsx`: loads prices with the published guides, puts the schedule before the action, mode-specific steps and buttons, no body paragraphs, no em dashes, no `InStock` in JSON-LD, H1 with `clamp()`.
* `apps/web/src/lib/services-content.ts`: rewritten. One short H1 and one intro per service; three FAQs each. No electric, ecological, group, capacity or "the price you see is what you pay" claims. `bodyParagraphs` removed from `ServiceContent`.
* `apps/web/src/lib/services.ts`: `mode` per service; the triciclo guide label no longer says "eléctrico".
* `apps/web/src/lib/cities-content.ts`: only the trailing `"]` of the third Habana Vieja paragraph.
* `apps/web/src/app/{moto,triciclo,auto,mensajeria}/page.tsx`: `revalidate = 600`.
* `packages/i18n/src/locales/{es,en,pt}/web.json`: new `public_fares` block (the component reads the Spanish file directly, like `lib/codeLinkShare.ts`). No scanner exclusion was added.

## Commands and results

Setup: `corepack enable && pnpm install --frozen-lockfile` (done, lockfile unchanged).

### Red before green

The content test was written first and run against the unchanged content:

```
$ pnpm --filter @tricigo/web exec vitest run src/__tests__/publicCopy.test.ts
- []
+ [ "CITY_CONTENT.habana_vieja.bodyParagraphs[2]", ]
Tests  1 failed | 11 passed (12)
```

After removing the suffix: `Tests 12 passed (12)`.

### Regression mutations (each applied alone, then restored)

`npx vitest run src/__tests__/cubaPages.test.tsx src/__tests__/publicCopy.test.ts` (from `apps/web`):

| Mutation | Result |
| --- | --- |
| Restore the Habana Vieja `"]` suffix | 2 failed (publicCopy CITY_CONTENT, and the service copy check) |
| A fixed price "Un viaje cuesta 500 CUP." in an Auto FAQ | 1 failed (the failure-state test: no amount may render without data) |
| Delivery button back to "Pedir un viaje" | 1 failed (delivery page talks about a package) |
| Triciclo guide label back to "el triciclo eléctrico en Cuba" | 1 failed (no electric claim) |
| Clean tree | 42 passed |

### Suites

```
$ pnpm --filter @tricigo/web exec vitest run src/__tests__/cubaPages.test.tsx src/__tests__/publicFares.test.ts src/__tests__/publicFaresServer.test.ts src/__tests__/publicCopy.test.ts
Tests  88 passed (88)

$ pnpm --filter @tricigo/web test
Test Files  119 passed (119)
Tests  1379 passed (1379)

$ pnpm exec tsc --noEmit -p apps/web
(no output, exit 0)

$ pnpm --filter @tricigo/web build
✓ Compiled successfully
├ ○ /auto         10m  1y
├ ○ /mensajeria   10m  1y
├ ○ /moto         10m  1y
├ ○ /triciclo     10m  1y

$ pnpm --filter @tricigo/web lint
0 errors, 19 warnings (none in the files of this change)

$ node scripts/check-i18n-parity.mjs
✓ i18n parity: 5 namespace(s) × 2 locale(s), no missing translations
```

The first full run failed once on `pageMetadata.test.tsx` ("brand not once") for two new titles that ended in "con TriciGo"; they were changed to "en la app" and the run above is after that.

### Acceptance cases of part 1

| Plan case | Test |
| --- | --- |
| 1. 4, 4, 8 and 16 amounts; boundaries 05:59 to 00:00, minute and second precision; no current-band highlight | `publicFares.test.ts` "buildFareTable: the band lower bound", "bandIndexAt"; `cubaPages.test.tsx` "/%s shows %i desde amounts" |
| 2. Moto morning minimum 625 on Moto and delivery, 580 at noon; base 700; config floor above a band minimum hides the vehicle | `publicFares.test.ts` "follows a changed minimum…", "hides a vehicle whose configuration floor…"; `cubaPages.test.tsx` "a changed minimum shows on Moto and delivery" |
| 3. 5:00, 5:59, 6:00 cost 0, 0, 79; free minutes, singular and zero; cap 20 named (R3); weather and airport | `publicFares.test.ts` "waiting: the rule, never an amount"; `cubaPages.test.tsx` "explains waiting…" |
| 4. Missing, overlapping, duplicated, Sunday-only, null, negative, unsupported boundary; inactive vehicle; denied, empty, 2,000 ms timeout and recovery; no price or availability in metadata on failure | `publicFares.test.ts` "bad inputs show no guessed number"; `publicFaresServer.test.ts` "failures"; `cubaPages.test.tsx` "a failed read shows a notice…", "hides only the vehicle with bad rows" |
| 5. One short H1, one intro, no body paragraphs; delivery wording; three service links with the same icon box; coverage link and no reading prompt with zero guides | `cubaPages.test.tsx` "one short H1…", "the delivery page talks about a package…", "with no guides published…", "links the three other services…" |
| 6. Trailing quote or bracket in the four registries, with slug and field path | `publicCopy.test.ts` |
| R2. N visits inside the window make one read; a change shows after it; a failure is not kept | `publicFaresServer.test.ts` "freshness" (25 + 1 visits → 1 read; after 600 s → 625) |

### Browser check (local fixtures, no backend)

A local mock of the three PostgREST paths (`127.0.0.1:54399`, fixture rows of the plan), `next build` pointed at it, the standalone server on `127.0.0.1:3999`, Chromium through Playwright at 360, 390 and 1280 px in light and dark:

* All four pages answered 200 with 4, 4, 8 and 16 "Desde … CUP" cells.
* H1 at most 2 lines at 360 and 390 px (1 at 1280), horizontal overflow 0 px, no page errors.
* The three other-service links have 32×32 icon boxes and a visible `solid 2px` focus outline reached with Tab.
* During the build the four pages made **one** read of `service_type_configs` (mock counter `hits: 1`): the per-process cache in action.

The failure state was not checked in a browser; it is covered by the server-rendered tests above.

## Not done in part 1

* Parts 2 to 4 (43 transport pages, airport routes, public request path, `/cotizar`).
* No anonymous-access contract test against an isolated Postgres: the read uses existing tables and policies (`00001`, `00517`), unverified against deployed grants. If anon cannot read `pricing_rules` or `service_type_configs`, the pages show the failure notice; nothing else breaks.
* The second-precision question of the shared matcher (`matchPricingRule`) was not touched: this page only compares windows at minute precision with zero seconds and rejects anything else.
* No cross-plan or cross-review run here. `node scripts/review-areas.mjs --base origin/master` prints "No sensitive area touched.", so the PR gate asks for no `Cross-review:` line.
