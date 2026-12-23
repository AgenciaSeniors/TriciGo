# TG-129 | Public fares for transport, airport and service pages

**Plan only · 2026-12-18 · base `origin/master` at `d543f827`.** [TG-129](https://edua56621636.atlassian.net/browse/TG-129) is a bug linked to TG-14. The complete issue had zero comments when read. Evidence below comes from the checkout and local fixtures. No live fares, permissions, fleet positions or road distances were queried. The external audit report and separate audit checkout were not used as evidence.

## Goal and delivery order

Let someone in Cuba compare starting prices in CUP by vehicle and local time before signing in, understand waiting charges and keep the service they choose. Cover **52 URLs** counted by `apps/web/src/app/sitemap.ts:70-94` and the content registries below. Home, booking and related editorial pages are additional surfaces.

| Part | Outcome required to close the ticket | Findings |
| --- | --- | --- |
| 1. Four service pages | Prove the shared price display on `/moto`, `/triciclo`, `/auto` and `/mensajeria`. Correct service copy and add the content test with its known failing case. | D11, D26, D27, F20, F23, I03, V14, V24, V31 in scope below |
| 2. 43 general transport pages | Reuse the display on 1 hub, 16 provinces and 26 cities. Remove price rankings from home and booking too. One distinct paragraph and one unique H1 per place, including separate Las Tunas texts. Link each of the 4 popular routes directly. Only municipalities with a real destination look clickable. Show a guides heading only with published guides. | D09, D11, D12, D26, D27, F17 to F21, F23, I04, I05 |
| 3. Five airport pages | One index and 4 routes with measured road distances and neutral durations, dated endpoints, fare examples by band, availability caveat and no guarantee of pickup. Each route links to its 3 siblings. Match visible and structured breadcrumbs. Use “El Vedado” and “La Habana Vieja” as the link labels. | D05, D10, D11, D13, F22, F24, I18 |
| 4. One public request path | One primary action on all 52 pages and `/uber-cuba`. Keep the selected service through any eventual login. A signed-out visitor must see the estimate or app handoff with zero login redirects before choosing to book. Check home links, editorial vehicle claims and long titles on `/uber-cuba`, `/aml` and posts separately from fare work. | F03, F16, F17, D27, V14 |

Parts 1 and 2 are implemented (evidence: `2026-12-18-TG-129-part1-evidence.md`, `2026-12-18-TG-129-part2-evidence.md`). Only part 1 was specified in detail here. The split keeps road measurements and the public booking decision from holding up the first price table. A service page in part 1 still has the current booking destination until part 4. Do not close TG-129 after the pilot.

## Why the bug happens today

Paths in this section are relative to `apps/web/src/` unless prefixed by a repository directory.

* **No price data reaches the templates.** `lib/services.ts:21-74` maps editorial slugs to labels, artwork and guides. `components/ServiceLanding.tsx:34-52,84-133` reads static content and published guides, advertises CUP and InStock in JSON-LD and renders no amount. It loops over every paragraph and interpolates a masculine article into “Confirma el …” even for a delivery. `lib/services-content.ts:7-25,37-45,68-76,98-115` supplies electric, group and two-vehicle claims. The four `app/{moto,triciclo,auto,mensajeria}/page.tsx:1-9` wrappers revalidate hourly. `__tests__/cubaPages.test.tsx:135-143,159-209` checks currency, copy and guide links, allowing zero numeric prices.
* **Separate copies drift.** `app/transporte/[provincia]/page.tsx:17-22,104-155,166-182` and its `[ciudad]/page.tsx:17-22,130-181,196-210` repeat fixed vehicle descriptions and render prose, even when no guides are available in the city. Municipality pills are spans. `app/transporte/page.tsx:49-55,69-100` lists provinces and bundles four destinations into one airport link. `app/HomeClient.tsx:98-102`, `app/book/page.tsx:69` and `packages/i18n/src/locales/es/web.json:361,404` repeat the economy claim. `lib/home-faq.ts:21` names demand and `lib/coverage-content.ts:49` names location as a general price driver. Weather is the remaining surge factor.
* **Content survives rendering verbatim.** The third Habana Vieja paragraph at `lib/cities-content.ts:106` ends in `"]` after decoding. The city template prints it at lines 154-159. A local content scan found that suffix in just this body paragraph and “triciclo eléctrico” in 21 city entries plus two service entries, including delivery. Compare Las Tunas in `lib/coverage-content.ts:150-156` and `lib/cities-content.ts:445-450`. **F21 already has a fix** in `lib/coverage.ts:46-57`, province line 105 and city line 131. Extend `__tests__/pageMetadata.test.tsx:174-182` to compare rendered headings across all pages before changing any heading again. City selection is in `lib/cities.ts:42-69,95-99`.
* **Airport distances are prose.** `lib/airport-routes.ts:11-21,32-51,60-79,88-107,116-135` has ranges of 16 to 18, 18 to 20, 20 to 22 and 30 to 35 km, no routable endpoints. Lines 42 and 70 promise a final amount or pickup. Under `app/transporte/aeropuerto-la-habana/`, `page.tsx:18-25,62-113` promises prices and prepends “Al” to destinations with articles. `[destino]/page.tsx:60-75,85-104,140-162` echoes distance, changes the breadcrumb and links back to the index. Neither the actual road error nor the reported 20 km fleet gap can be quantified here.
* **Selection is lost twice.** `components/ServiceLanding.tsx:93-106` sends everyone to `/book`. Even a valid direct link loses its query through `app/book/layout.tsx:14-18`, `lib/bookSignedOutRedirect.ts:19,28-36` and the React guard at `app/book/page.tsx:1182-1187`. Both use `/login?return=/book`. With a session, lines 69-74,152,176-185 already recognize booking slugs and default to Triciclo. A restored Moto draft can override the choice at 528-542. Compare `lib/loginReturn.ts:22-40` and `packages/utils/src/announcementCta.ts:145-146`. `app/uber-cuba/page.tsx:53-74,118-126` also mixes login and app downloads.
* **Typography needs a browser check.** `components/ServiceLanding.tsx:84,138-166`, `app/aml/page.tsx:37` and `app/blog/[slug]/page.tsx:122` use fixed heading sizes or card styling. The reported mobile line counts are audit observations.

## Pricing evidence and limits

* `packages/api/src/services/ride.service.ts:751-766,804-847,882-927` reads active configuration and active rules with null `zone_id`, uses server time in Cuba and charges distance plus neutral route duration. `packages/utils/src/fareCalculator.ts:74-86,186-214,263-279` rounds the raw CUP amount and takes the greater of it and the minimum. Use `cubaTimeZone` from `packages/utils/src/date.ts:6-30` for dated examples and `formatCUP` from `packages/utils/src/currency.ts:129-132`. The current code supersedes the phone-clock description at `CLAUDE.md:5574`.
* Local counterexample to “Económico” using `supabase/migrations/00501_pricing_match_competitor_night_dawn.sql:42-74` at its historical rate, 20:00, 5 km and 10 minutes. Moto costs **1,802 CUP** and Triciclo **3,079 CUP**, about 71% more. Dawn minima there are 3,591 for Triciclo and 2,818 for Auto. These are reproducible fixtures only. `00723_pricing_afternoon_per_km_triciclo_moto.sql:11-32,74-84` gives a separate 2,931 CUP afternoon example.
* SQL stores TIME (`supabase/migrations/00001_initial_schema.sql:147-160`). With second-bearing windows such as `00441_usd_anchored_pricing.sql:115-131`, the shared string matcher selects the previous band at exactly `06:00` but the new one at `06:00:00`. The reviewer command reproduces this input mismatch. Compare SQL half-open windows in `00725_zone_fare_minimums.sql:498-504`. No live response shape was assumed.
* In the same directory, `00660_stuck_ride_support.sql:54-85` counts full minutes after configured free time and uses the arrival band's wait rate. `00725_zone_fare_minimums.sql:236-237,261-278,692-710` seeds airport minima of 25 and 30 USD for Auto and Confort, only for passengers crossing the active boundary, and derives CUP at the current rate. At a **test** rate of 980 these are 24,500 and 29,400 CUP. A delivery or a trip between two inside points gets neither uplift. Remove generic zone claims while retaining this exception. For part 3 require verified road metres and seconds for each destination and a successful minimum lookup. Omit an unverified example instead of using the straight-line fallback at `ride.service.ts:889-892`.

## Part 1 implementation plan

### Acceptance with fixed inputs

Use the following **synthetic active rows** in tests, in whole CUP. Every base is 100, every configuration floor is 100, all days apply, each vehicle has 5 free minutes and a wait rate of 79 CUP. Use 200 CUP per km and 10 CUP per minute for these rows. Replace numbers only through input rows. Labels show Cuban time, start inclusive and end exclusive, including midnight.

| Vehicle | 00:00 a 06:00 | 06:00 a 12:00 | 12:00 a 18:00 | 18:00 a 00:00 | Visible on |
| --- | ---: | ---: | ---: | ---: | --- |
| `moto_standard` | 1663 | 580 | 580 | 1056 | Moto, delivery |
| `triciclo_basico` | 3591 | 1250 | 1250 | 2336 | Triciclo, delivery |
| `auto_standard` | 2818 | 1450 | 1450 | 2277 | Auto, delivery |
| `auto_confort` | 3390 | 1880 | 1880 | 2640 | Auto, delivery |

1. Expect 4, 4, 8 and 16 visible amounts respectively, including equal adjacent bands. At 05:59, 06:00, 11:59, 12:00, 17:59, 18:00, 23:59 and 00:00 the corresponding column numbers are 1, 2, 2, 3, 3, 4, 4, 1. Test with both minute and second precision. The page lists the schedule, with no current-band highlight. A visitor's timezone cannot change it.
2. Change only the Moto morning minimum to 625. The next fresh render shows “Desde 625 CUP” in that cell on Moto and delivery, with 580 at noon. Raise the morning base to 700 and show 700. Use the zero-distance, zero-duration result of `calculateBaseFare` as a lower bound before additions. Never present it as a route quote. A configuration floor higher than a rule minimum is inconsistent and suppresses that vehicle's amounts.
3. With a fixture rate of 79 CUP per extra minute, waits of 5:00, 5:59 and 6:00 cost 0, 0 and 79 CUP extra. Only explain the rule. With 5 free minutes show “El precio cambia según la hora, la distancia y la duración. Si tu conductor te espera más de 5 minutos, se cobra cada minuto completo adicional.” Use the configured count, handle zero and singular, and omit an unverified grace period. Explain possible weather charges and the separate airport minimum for passenger cars.
4. Delete one band, overlap two, restrict one to Sunday, return null or a negative amount, or fail an anonymous read. Show no guessed number for the affected vehicle. Preserve valid vehicles and the page at HTTP 200. On a total failure show “Ahora no podemos mostrarte los precios. Consulta el estimado en la app.” An inactive vehicle is omitted. No prices or availability claims leak through metadata on failure. Test denied access, an empty result, a timeout at 2,000 ms and recovery on the next request.
5. Exactly one short H1 and one distinct introductory paragraph per service, zero filler body paragraphs. Use “Envía un paquete”, “Confirma tu envío” and “Enviar un paquete” for delivery. No passenger instructions there. At 360 and 390 CSS pixels require at most two heading lines, zero horizontal overflow, three keyboard-accessible service links with matching icon boxes and visible focus. Preserve the canonical URL, organization and published-guide checks. With zero guides, link to coverage inline and show zero reading prompts.
6. Decode and trim each human-readable title, description, intro, paragraph, distance, question and answer across the four content registries, stripping markup before checking the final character. Fail with slug and field path on a trailing straight or curly double quote, closing guillemet or square bracket, including a quote followed by a bracket and trailing space. An internal quotation followed by a period passes. Reintroducing the Habana Vieja suffix must fail.

### Files, consumers and sequence

1. **Write failing tests first.** Add `apps/web/src/__tests__/publicFares.test.ts` for the table, clock and bad inputs, `publicFaresServer.test.ts` beside it for filtered reads, timeout and freshness, and `publicCopy.test.ts` for all content registries. Extend `cubaPages.test.tsx` with server-rendered output for every service, including missing data and no published guides. Inject fake HTTP responses or fixture data at the read boundary. Existing SEO tests must never contact a backend.
2. **Define the mapping.** Extend `apps/web/src/lib/services.ts` with the four explicit booking slugs and displayed vehicles above. Delivery uses `mensajeria` for selection only. Its prices follow `apps/web/src/components/DeliveryVehiclePicker.tsx:7-20` and `app/book/page.tsx:167-171,977-978`. Do not offer the restricted Moto Deportiva or hourly cargo. Preserve the registry consumed by metadata, sitemap and related cards.
3. **Read public data on the server.** Add `apps/web/src/lib/public-fares-server.ts` following the isolated anonymous client in `lib/blog-server.ts:1-28`. Request only the four allowed vehicle slugs, active configurations (slug, minimum, free minutes and wait rate) and active unzoned rules (service, time bounds, weekday, base, km, minute, minimum and wait rate in CUP). Use typed projections from `packages/types/src/pricing.ts:31-81` plus the nullable band wait field from `supabase/migrations/00502_wait_charge_time_bands.sql:27-32`. Bound the two parallel reads to 2 seconds total. Return validated display values only.
4. **Compute and render.** Add `apps/web/src/lib/public-fares.ts` and `apps/web/src/components/PublicFares.tsx`. Require one unambiguous row per expected window covering all seven days. Accept zero seconds, reject unsupported boundaries and compare like precision. Use the shared fare and currency helpers. In `components/ServiceLanding.tsx` load fares alongside published guides and put a semantic schedule before the action, grouped by vehicle on narrow screens. Keep the blog cache independent. Replace `revalidate = 3600` in the four route wrappers with `revalidate = 600` and a 600 s per-process cache of a successful read (R2: no uncached read per visit). Verify that N visits inside the window make one read and that a changed fixture shows after it. Do not change caching for 43 other routes in this part.
5. **Correct the content.** Edit `lib/services-content.ts` for the service-specific intro, H1, metadata and FAQs. Remove unsupported vehicle, capacity and fixed-price promises, including the electric label in `lib/services.ts:35-37`. Make the steps and action text mode-specific in `ServiceLanding.tsx`, drop unconditional InStock and keep CUP metadata consistent. Fix only the corrupt ending in `lib/cities-content.ts:106`. Put new shared UI labels and notices in `packages/i18n/src/locales/{es,en,pt}/web.json`, using the server locale import pattern of `lib/codeLinkShare.ts:2-4`. Keep existing Spanish editorial content within the SEO exception in `__tests__/untranslatedText.test.ts:84-111`. Add no scanner exclusions.
6. **Prove the regression.** Restore the bad suffix, a fixed price and a passenger-only delivery label separately in a disposable implementation checkout. Each must turn the relevant test red. Check light and dark themes, keyboard navigation, mobile headings, desktop layout and anonymous failure with local fixtures. Revert the pilot as one web change if reads or rendering regress.

## Risks and database impact

* **Money.** Display only derived whole CUP. No fixed FX, discount, weather multiplier or wait estimate in a starting amount. A forged query price or an old page cannot enter a ride request. Booking still re-quotes and the server validates the fare. No changes to shared calculation, billing, wallets or ledger. Resolve the time precision question before promising exact boundary parity.
* **Permissions and migration.** No migration proposed. Existing read policies are in `supabase/migrations/00001_initial_schema.sql:564-569`. Policy text alone cannot establish deployed grants. Test anonymous access against an isolated fixture before release. No privileged key, personal data, new RPC, policy change or client write. If existing access is insufficient, keep the fallback and separately review a minimal read projection as `00XXX` with explicit grants and RLS.
* **Dispatch.** Zero location prompts, nearby driver queries, rides, reservations or offers from viewing a price. A starting fare does not establish coverage. Use “Consulta si hay conductores disponibles antes de salir.” Do not advertise scheduling. Keep the existing booking auth gates intact.
* **Language.** Use neutral Cuban Spanish, tú and no dashes. Keep actual copy and structured data consistent. Never imply that all vehicles are electric or that every package fits. No blog publication, policy rewrite or mobile change in the pilot.

## Decisions for Eduardo

| Decision | Recommendation |
| --- | --- |
| Meaning of “desde” and initial vehicles | Approve the band lower bound and four-vehicle matrix above. Keep a separate route example for the airport and label it as an estimate. |
| Freshness and time precision | Start with fresh reads for four pages. Measure latency before extending. Confirm the TIME payload in an isolated contract test. If seconds reach booking, correct the shared matcher under a separate money review before claiming parity. Do not shift advertised hours by one minute. |
| Public destination and draft priority | Prefer a session-free estimate at a proposed `/cotizar?service=<slug>`, followed only on confirmation by `/book?service=<slug>`. Map triciclo, moto, auto and mensajeria to `triciclo_basico`, `moto_standard`, `auto_standard` and `mensajeria`. An explicit valid choice wins over a saved draft. Preserve it through both login paths with a safe internal return. Missing or invalid choices retain the existing default. |
| Airport reference points and operations | Use Terminal 3 outbound to one named and approved landmark per destination, recording date, routing source, metres and seconds. Prefer one specific beach over an entire coastline. Require Operations to confirm supported vehicles, capacity and electric fleet claims. Omit unsupported claims meanwhile. |
| Editorial scope | Keep canonical slugs. Shorten the four service pages first. Confirm the affected published article and legal owner before changing post or AML titles. |

## Verification commands for the reviewer

From the repository root, Node 24 can read the existing TypeScript files without installing packages. Use Bash for the path expansion. The first check prints `[16, 26, 4, 4]` plus the broken ending. Add the two hubs for 52. The second prints `1802 3079 2931` and the selected band IDs `00, 00, 06, 06` on the baseline. The second ID demonstrates the boundary risk.

```sh
node --input-type=module -e '
import { PROVINCE_CONTENT as p } from "./apps/web/src/lib/coverage-content.ts"
import { CITY_CONTENT as c } from "./apps/web/src/lib/cities-content.ts"
import { AIRPORT_ROUTES as r } from "./apps/web/src/lib/airport-routes.ts"
import { SERVICE_CONTENT as s } from "./apps/web/src/lib/services-content.ts"
console.log([p,c,r,s].map(x=>Object.keys(x).length), c.habana_vieja.bodyParagraphs.at(-1).slice(-12))
'
node --input-type=module -e '
import {calculateBaseFare as fare, matchPricingRule as match} from "./packages/utils/src/fareCalculator.ts"
const ride = (baseFare,perKmRate,perMinRate,minimumFare) => fare({baseFare,perKmRate,perMinRate,minimumFare,distanceKm:5,durationMin:10}).fare
console.log(ride(152,290,20,1056),ride(244,501,33,2336),ride(1456,295,0,1250))
const bands = ["00","06","12","18"].map((id,i,a)=>({id,time_window_start:id+":00:00",time_window_end:a[(i+1)%4]+":00:00"}))
console.log(["05:59","06:00","06:01","06:00:00"].map(t=>match(bands,t,5)?.id))
'
rg -n 'BOOK_SIGNED_OUT_TARGET|href="/book"|get\(.service.\)' apps/web/src/{components/ServiceLanding.tsx,app/book/page.tsx,lib/bookSignedOutRedirect.ts}
node scripts/check-i18n-parity.mjs
node --test scripts/review-areas.test.mjs
node scripts/review-areas.mjs --base origin/master
git diff --check origin/master...HEAD
git diff --name-only origin/master...HEAD
```

With workspace dependencies installed, run the existing suites below before implementation and again afterward. The full web suite picks up all new tests. Check that the existing airport passenger and delivery tests in `packages/api/src/services/__tests__/ride.test.ts:430-451,509-516` stay green.

```sh
pnpm --filter @tricigo/web exec vitest run src/__tests__/cubaPages.test.tsx src/__tests__/pageMetadata.test.tsx src/__tests__/bookSignedOutRedirect.test.ts src/__tests__/sitemap.test.ts
pnpm --filter @tricigo/utils exec vitest run src/__tests__/fareCalculator.test.ts
pnpm --filter @tricigo/api exec vitest run src/services/__tests__/ride.test.ts
pnpm --filter @tricigo/web test
pnpm check:i18n
pnpm check-types
pnpm lint
pnpm review:areas
```

## Plan review

Work ID `TG-129-plan`. Only this Markdown file changes. The local baseline checks above reproduced the counts, corrupt suffix, fare examples and time comparison. The i18n checks passed and all 56 review-area tests passed. App suites and visual checks are for implementation. No migration, build, deployment or live access occurred.

The personal runner was unavailable (`node scripts/cross-review-tricigo.mjs runner`) and Claude Code was absent. No cross-plan verdict exists. Before implementation, run `cross-plan-tricigo` for money and access, adding dispatch when booking is in scope, and record the findings here. A documentation-only PR outside the review rules requires no code-review verdict line.

## Part 4 prerequisite: abuse and cost of `/cotizar` (reservation R1)

**Written 2026-12-18, not implemented, not reviewed by the access reviewer yet.** Part 4 does not start until this section is approved. Facts below come from the checkout; nothing was measured against production.

### What a session-free quote would call today

| Route source | Where it runs | Cost and limit today | Usable without a session? |
| --- | --- | --- | --- |
| Mapbox Directions | `fetchRoute` in `packages/utils/src/geo.ts:1244` (primary), from the visitor's browser with the public token | Billed per request to our Mapbox account. No server-side limit: the token is public, so any limit we add in our code is advisory. | Yes, but each visitor request is a paid request we cannot cap on the server. |
| OSRM public demo | Same function, fallback | Free, shared, best-effort, its usage policy forbids heavy use. | Only as a fallback, never as the primary for an anonymous endpoint. |
| Google Directions | Edge Function `directions-google` | Off by default (`routing_google_enabled`), anon key accepted, only a global daily cap (`routing_google_daily_cap`, default 2000) and a per-pair cache (`google_directions_cache`). No per-IP limit, so one client can spend the whole day's cap. | Not as it is. |
| Straight-line estimate | `ride.service.ts:889-892` | Free | Never for a shown price: the plan already rejects it for examples. |

### Proposal

1. **The quote is computed on our server, never in the visitor's browser.** `/cotizar` posts the two points to a route handler (`app/api/quote/route.ts`, server-only) that returns only the fare per vehicle (whole CUP) and the neutral distance and duration. No token, no route geometry, no driver data.
2. **Per-IP limit:** 10 quotes per minute and 60 per day per IP (`check_rate_limit` with keys `public-quote-min:<ip>` and `public-quote-day:<ip>`), counted before any provider call; 429 with `Retry-After` past it. The IP is `cf-connecting-ip`, set by nginx from Cloudflare; a request without it is refused. There is no history to measure against (the `/book` estimate calls Mapbox from the browser, so our logs never see it), so the limit runs one week in observe-only mode first: it counts and logs, and refuses nothing.
3. **Global cap:** `public_quote_daily_cap` in `platform_config` (start at 1500 route calls per day, about the cost of 3 USD of Mapbox at list price; to confirm with the bill). Past it, the page falls back to the band table already shown, with no route call, and says so.
4. **Cache per pair of points:** round both points to 3 decimals (about 110 m in Havana) and cache the provider's distance and duration per ordered pair for 7 days in a new lock table (`public_quote_route_cache`, RLS on, no policies, `service_role` only, explicit GRANT per the 00587 rule). The fare is recomputed from the cached distance and duration on every request with the current rules, so a price change never waits for the cache. A cache hit costs no provider call and does not count toward the global cap, only toward the per-IP limit.
5. **Provider without a session:** Mapbox Directions called from the route handler with a server-only token (`MAPBOX_SERVER_TOKEN`, never `NEXT_PUBLIC_`), restricted in Mapbox to Directions; OSRM public only as fallback when Mapbox fails, and counted in the same limits. Google stays off for anonymous quotes.
6. **Points must be in Cuba** (the 19.3..23.7 / -85.2..-73.8 box used by search and dispatch) and at most 150 km apart; anything else is a 400 with no provider call.
7. **No booking side effects:** a quote creates no ride, offer, reservation or location record, and never reads driver positions. The airport minimum (00725) is applied with `get_zone_fare_minimums`, which anon can already call.
8. **Observability:** one `rpc_attempt_log` row per refused request (`public_quote`, outcome `ip_limited`, `cap_reached`, `outside_cuba`), without the points. A daily count of provider calls in the team digest.

### Open questions for Eduardo and the access reviewer

* The two limits and the global cap are guesses until measured; approve the numbers or the measurement first.
* Whether a cache keyed by rounded points can leave the site's own traffic visible: it holds no user id and no time, only pairs; still, keep it 7 days and never expose it through PostgREST.
* If the cost is not acceptable, the alternative stays: show only the band table (parts 1 and 2) and send the visitor to the app for a route quote.

### Review reservations (Claude, APROVADO_COM_RESSALVAS) and how part 1 handled them

Implementation and evidence: `2026-12-18-TG-129-part1-evidence.md`.

* **R1 (P2), `/cotizar` without a session: abuse and route cost.** Not part 1. Before Eduardo approves `/cotizar`, the part 4 plan must define a per-IP limit, a cache per pair of points and which route provider runs without a session, or keep to showing the band ranges with no route calculation. That plan needs an abuse and cost section approved by the access reviewer.
* **R2 (P2), uncached reads on every visit.** Handled. The four pages revalidate every 600 s instead of rendering on each request, and `lib/public-fares-server.ts` keeps a successful read for 600 s per process and shares one read among concurrent requests; a failure is never kept. `publicFaresServer.test.ts` shows 26 visits inside the window make one read and a change shows after 600 s. The page says prices are approximate and change with the hour. Decide the same cache before extending to the 43 pages of part 2.
* **R3 (P3), the wait cap.** Handled. `max_billable_wait_minutes` is read from `platform_config` and named ("hasta un máximo de 20 minutos" with the fixture). If it cannot be read, the text says there is a maximum without a number. Tested in `publicFares.test.ts`, `publicFaresServer.test.ts` and `cubaPages.test.tsx`.
* **R4 (P3), a missing band hides the price.** Kept on purpose and written down here: the app falls back to `service_type_configs` when no rule matches, but a missing or overlapping band is a data error, and the public page shows no guessed number. Only that vehicle is hidden; the page and the other vehicles render.
