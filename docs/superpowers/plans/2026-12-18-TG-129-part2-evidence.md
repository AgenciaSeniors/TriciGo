# TG-129 part 2 | Evidence: prices and copy on the 43 transport pages

**2026-12-18 · branch `codex/TG-129-plan` (PR #1543) · plan: `2026-12-18-TG-129-public-fares.md`, part 2 row.** Parts 3 (airport routes) and 4 (`/cotizar`, public request path) are not here. The R1 abuse and cost section for `/cotizar` is written in the plan, not implemented. No SQL, no migration, no production or external service was contacted. Every price below comes from the synthetic fixture rows of part 1.

## What changed

| Plan item | Change |
| --- | --- |
| Reuse the part 1 price display on 1 hub, 16 provinces, 26 cities | `components/TransportFares.tsx` renders `PublicFares` for all four vehicles (`PLACE_PAGE_VEHICLES` in `lib/public-fares.ts`) with the airport note. The three page files await `getPublicFaresServer()` (same reader, same 600 s per-process cache of a success, 2,000 ms budget) and export `revalidate = 600`. The hub and provinces were fully static before; the cities revalidated hourly. The blog list keeps its own hourly cache. |
| Remove price rankings from home and booking | `home.service_triciclo_desc` and `book.service_triciclo_desc` (es, en, pt) no longer say "económico" / "affordable" / "econômico". `/book` shows that key; its unused `defaultDesc: 'Económico'` fallback was left on purpose, because editing `app/book/page.tsx` puts the PR in the money review area. The site share card (`lib/siteMetadata.ts`) no longer says "al mejor precio". The home FAQ answer names hour, distance, duration, vehicle and weather instead of demand. |
| One distinct paragraph per place | `bodyParagraphs` removed from `ProvinceContent`, `CityContent` and the data (they also carried most of the electric claims). The intro is the only place copy. Six intros rewritten so no two of the 42 share half of their words: Las Tunas province and city (0.66 before), Artemisa, Camagüey, Granma and Pinar del Río provinces. Highest pair now 0.49. |
| One unique H1 per place | Already true (F21 fix); now guarded by a rendered test across the 43 pages, Las Tunas pair included. H1 uses master's `clamp(1.5rem, 15vw, 2.25rem)`. |
| Link each of the 4 popular routes directly | The hub lists the four airport routes, one link each (`/transporte/aeropuerto-la-habana/<slug>`), plus the airport index. |
| Only municipalities with a real destination look clickable | The province page lists municipalities as plain text; only those with a city page are links. No pill styling. |
| Guides heading only with published guides | City page: the province link is a plain sentence; "Guías para moverte" and its list show only when a guide is published. "Sigue leyendo" is gone. |
| Claims | The province/city service grid ("Económico y ecológico", "en grupo") is replaced by links to the four service pages (`PlaceServices`). "triciclo eléctrico" removed from 9 FAQ answers; La Habana's price answer drops "la zona"; Matanzas drops "lo que ves al confirmar es lo que pagas" and explains waiting; 12 em dash pairs in city FAQs became parentheses; no `InStock` in JSON-LD (now `priceCurrency: 'CUP'`). |
| Copy outside t() | The shared steps and service heading live in a new `place_page` block of `web.json` (es, en, pt), read in Spanish on the server like `public_fares`. No scanner exclusion added. |

Merge from master (job 1, `7357bd7`) kept TG-17 (#1610, #1617); master's `serviceLinkNames`, `serviceReflow` and `transporteReflow` tests now mock the fare reader (the hub is async now).

## Commands and results

### Red before green

The new tests were run with the source changes stashed (tests only on top of the merge):

```
$ git stash push -- <non-test files>
$ cd apps/web && npx vitest run src/__tests__/cubaPages.test.tsx src/__tests__/publicCopy.test.ts
 × every province and city has its own intro, the two Las Tunas included
 × no place page keeps filler paragraphs, an electric claim, a fixed price or a dash
 × a price depends on the hour, distance and vehicle, never on the zone
 × renders the 43 pages, each with the 16 "desde" amounts of the four vehicles
 × a changed minimum shows on every place page
 × a failed read shows the notice, no amount, and the 43 pages still render
 × read prices every 600 s, like the service pages
 × one paragraph of place copy: the intro, and no filler paragraphs
 × the hub links each of the four airport routes directly
 × only a municipality with its own page looks clickable
 × shows a guides heading only with published guides
 × home, booking and the share card rank no vehicle as the cheap one
Tests  12 failed | 44 passed (56)
```

"One H1 per page and no two pages share one" passed before too: the F21 fix was already in master. It stays as a guard.

### After

```
$ cd apps/web && npx vitest run
Test Files  132 passed (132)
Tests  1543 passed (1543)

$ pnpm exec tsc --noEmit -p apps/web
(exit 0)

$ pnpm check:i18n
✓ i18n parity: 5 namespace(s) × 2 locale(s), no missing translations

$ npx eslint --config tools/lint-rules.config.mjs <touched files>
0 errors (app/book/page.tsx is no longer touched)

$ pnpm --filter @tricigo/web build
✓ Compiled successfully
├ ○ /transporte                          10m  1y
├ ● /transporte/[provincia]              10m  1y
├ ● /transporte/[provincia]/[ciudad]     10m  1y

$ cd packages/utils && npx vitest run src/__tests__/copyTuteo.test.ts src/__tests__/currencyName.test.ts
Tests  25 passed (25)

$ node scripts/review-areas.mjs --base origin/master
No sensitive area touched.
```

## Not done

* No browser check at 360/390 px for the 43 pages in this job (part 1 did it for the four service pages with the same component). The page files use the same `min(5vw, …)` gutters and `clamp()` H1 as master's TG-17 hub.
* The province and city pages still send "Pedir un viaje" to `/book`; the public request path is part 4.
* The remaining "sin sorpresas" phrases in province/city FAQs were left: they describe seeing the estimate first, not a fixed price. To revisit with part 4 copy.
* The stale `defaultDesc: 'Económico'` in `app/book/page.tsx` (never shown while the key exists): remove it in part 4, which touches booking and goes through the money review anyway.
* Parts 3 and 4, and implementing R1.

## Fix: the airport minimum only when production has it

Migration 00725 (`zone_fare_minimums`, `get_zone_fare_minimums()`) is not applied in production and waits for the owner. Until this fix, the price block on 4 service pages and 43 transport pages, and the /auto FAQ, said "Los viajes en auto desde o hacia el aeropuerto José Martí tienen un precio mínimo propio" as a fact. It was false.

* `lib/public-fares-server.ts` also calls `get_zone_fare_minimums()` with the same anonymous client, inside the same read and the same 600 s cache of a success. The trip asked for goes from terminal 3 (the centre 00725 draws the zone around) to the Capitolio; the function answers only when one end is in an active zone and the other is not, so every row applies to that trip. The response shape is the rider web's (`packages/api` `fetchZoneFareMinimums`): `service_type`, `min_fare_cup`, `zone_name`.
* Any problem is "no zone minimum": the function missing (PGRST202, 42883, 404), an error, a thrown call, a non-array, no rows, or no answer in 1,500 ms (the zone read has its own timer, below the 2,000 ms of the whole read, so it never costs the page its prices).
* `PublicFares` shows one sentence per zone, only for the vehicles of the block with a row, with the real amount: "Viajes desde o hacia Aeropuerto José Martí: Auto desde 24,500 CUP, Confort desde 29,400 CUP." Moto, Triciclo and delivery pages show nothing (delivery never pays a zone minimum). Keys `public_fares.zone_minimum` and `zone_minimum_item` replace `public_fares.airport` in es, en and pt.
* The sentence was removed from the /auto FAQ answer, which is static text and JSON-LD.
* Once 00725 is applied, the note shows within 10 minutes (the cache), with the amounts the database derives from the USD minimums.

Red before green: with only the new tests on top of `cb5f8a0`, 13 failed, among them `/auto: (a) with no zone minimum read, no airport note and the prices render` and `(a) with no zone minimum read, no airport note on the 43 pages` (`expected ' Inicio / Auto Pide un auto en Cuba C…' not to match /aeropuerto|José Martí|precio mínimo …/i`).

## Public claims this PR adds, checked against production

Checked against what is live today and what stays true after the pending migrations (00725 zone minimums, 00726 driver offer pause, 00739/00740 scheduled rides, 00753 redispatch on driver cancel, 00779 to 00782 bicycles). None of the claims below mentions scheduled rides, bicycles, a driver pause or redispatch.

| Claim (where) | Source | Verdict |
| --- | --- | --- |
| "Desde" amount per vehicle and band, in CUP (price block) | Read live from `service_type_configs` and `pricing_rules` with `zone_id IS NULL` (00593, 00723); `calculateBaseFare` with zero distance | True: it is the data |
| The price depends on hour, distance and duration (block intro, FAQs, home FAQ) | `calculateBaseFare`, 4 bands of `pricing_rules` | True |
| "Si tu conductor te espera más de N minutos, se cobra cada minuto completo adicional, hasta un máximo de M minutos" | `service_type_configs.free_wait_minutes` and `platform_config.max_billable_wait_minutes`, read live; `_wait_charge_for` (00660) | True; numbers come from the data, and the text drops the count when unreadable |
| "Con mal tiempo el precio puede subir" | `get_weather_surge()` (00375, 00775) | True |
| Airport minimum (price block, /auto FAQ) | 00725, **not applied** | Was false. **Fixed**: shown only when `get_zone_fare_minimums()` returns rows, with the amounts; removed from the FAQ |
| "Los precios son aproximados y cambian con la hora. Los revisamos cada pocos minutos" | Reader cache 600 s plus page `revalidate = 600` | True (at most about 20 minutes) |
| "Consulta si hay conductores disponibles antes de salir" | No availability claim anywhere; no `InStock` | True |
| "Ves el precio estimado en CUP antes de confirmar" (intros, FAQs, steps) | Booking review screen, app and web | True |
| "Sigues a tu conductor / el viaje / el envío en el mapa" | Ride tracking, app and web | True |
| "Pagas en efectivo al terminar el viaje o con tu saldo TriciCoin, sin tarjeta" (/auto FAQ, steps) | Cash and TriciCoin payment methods; card only for recharges | True |
| "Comparte tu ubicación" (steps) | Share ride link, trusted contacts | True |
| Delivery: "indicas qué mandas, su tamaño y su peso, y la app te muestra los vehículos que pueden llevarlo" | Delivery form, `get_cargo_vehicle_caps` (00644) | True |
| Delivery: "Quien recibe da un código de entrega y el mensajero toma una foto al entregarlo" | `tg_rides_require_delivery_proof` (code and delivery photo) | True |
| Delivery: "No hacemos envíos entre provincias ni al extranjero" | Nothing enforces a province limit (dispatch radius is 50 km, 00526) | Not enforced: **removed** |
| Delivery: "de un punto a otro de la misma ciudad" | Product description, already in master | Kept: describes the use, states no limit |
| Hub: links to the four airport routes | Pages in master | True |
| Home FAQ and share card: no "mejor precio", no demand pricing | Surge is weather only (00375) | True |
