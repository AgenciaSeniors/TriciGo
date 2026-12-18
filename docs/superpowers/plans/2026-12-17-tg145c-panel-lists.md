# TG-145 C | Team, safe search and ride filters in the panel

**2026-12-17 · N15 from the 2026-12-08 audit · One PR · Plan only, pending opposite-model review**

## Goal and decisions

Close the five list findings deferred in `docs/superpowers/plans/2026-12-14-tg145b-panel-records.md:19-26`.
An operator can find a person by their real email, see the four panel roles together, find a ride by either
party's name or phone, combine that search with payment and service filters, and recognize a suspect distance.
Keep the same reads for all four panel roles. No new action, permission to manage staff, change to fares,
dispatch, exports beyond email masking, record pages, mobile clients or Auth lookup.

- Reuse the person fallback and access analysis from `2026-12-14-tg145a-panel-people.md:23-50,52-76`
  (#1532) and the panel view boundaries from part B (#1536, lines 55-72). Both plans are in the directory above.
  There is no file matching `*tg146*` here, including ignored files. Part B line 26 names the missing
  `2026-12-14-tg146b-server-paging.md`. The merged hook, services and paging tests below are the TG-146 contract
  used for this plan.
- **One additive migration, `00776_panel_ride_search.sql`, for ride text search only.** Users already have all
  the necessary columns. The ride list has two ids and no party text. PostgREST would need to infer both a
  view-to-table relationship and a view-to-view relationship, distinguish the customer from other user FKs,
  and count the union of two filtered left embeds and address matches. There is no verified contract for
  those embeds here (part A lines 37-43, part B lines 68-70). A preliminary id search can truncate at the
  API row limit or exceed the URL limit, and splitting it into chunks breaks global sorting and exact totals.
  Use a flat, read-only invoker view over existing authorized sources. Leave both shared panel views intact.
  No RPC, function replacement, index, new stored data or server distance calculation.
- **Mensajería is a delivery filter.** A shipment normally has a vehicle slug and `ride_mode=cargo`.
  Use the existing legacy-inclusive predicate from `packages/api/src/services/ride.service.ts:2289-2297`.
  Preserve the panel's independent mode and vehicle controls.
- **Eight decimal digits can be a phone or a ride code.** A bare prefix searches both. A leading `#` on
  an eight-hex-digit code requests only the code. Keep the existing exact UUID bounds.

## Who can read what

All paths use the signed-in browser client and its JWT. The role of a **row** selected by Team is independent
of the **caller**. `packages/types/src/enums.ts:6` defines six user roles. The panel tuple and route map in
`packages/utils/src/adminPanelAccess.ts:16-21,33-35,49,55-68,90-96,138-149` admit all four below on
`/users` and `/rides`. Only `super_admin` can open `/equipo`. Team is a list tab with no link to that route.
Retain the existing assist gate, including the marketing denial. A menu or cookie never authorizes a database read.

| Caller | Existing SELECT on `public.users` including email | Existing `panel_rides` and `panel_driver_profiles` |
| --- | --- | --- |
| `operator` | All rows through `users_select_operator`, generated in 00668:156-179 | Both via `is_operator()` added to the view gate in 00668 |
| `marketing` | All rows through `users_select_marketing` in 00642:215-244 | Both via `is_marketing()`. No general read of raw rides or driver profiles is required |
| `admin` | All rows through `users_select_own`'s admin branch and `users_admin_select` | Both via `is_admin()` |
| `super_admin` | Same two policies as admin | Both via the same `is_admin()` branch |

Evidence below is from repository files. SQL numbers refer to `supabase/migrations/`.

- `00001_initial_schema.sql:36-44,540` and `00109_admin_rls_select_policies.sql:14-16` define the columns and
  own/admin reads. `00592_is_admin_anon_safe.sql:33-47` accepts admin and super_admin. The other helpers are
  `00642_marketing_role_permissions.sql:53-69` and `00668_operator_role_base.sql:49-89`. They use
  `current_user_role()` and return false without a subject. Marketing is outside `is_ops_staff()`.
- `00663_marketing_wider_view.sql:41-97,163-171` defines the owner-read, security-barrier views and grants.
  `00668_operator_role_base.sql:185-236` rewrites both gates to admin OR marketing OR operator. The underlying
  tables' RLS is **not** the caller gate for those two views. Preserve those gates, the selected fields and
  the one-vehicle lateral limit. The new outer view runs as the invoker so its direct customer lookup still
  uses `users` RLS. A customer or driver with own-row access gets zero panel rides, even for their own phone.
  An anonymous caller gets no grant on the new view.
- `/users` already fetches `users.*` via `packages/api/src/services/admin.service.ts:238-246,465-471`,
  prints email in `apps/admin/src/app/users/page.tsx:99-106` and exports it at lines 69-76. The read-only
  record uses `packages/api/src/services/panel-read.service.ts:480` and
  `apps/admin/src/components/panel/UserDetailReadOnly.tsx:86`. The other record shows it at
  `apps/admin/src/app/users/[id]/page.tsx:333-334`. Part A lines 71-76 recorded column SELECT for
  `authenticated`. This plan made no live check. No role gains an email projection or a way to count matches
  outside its existing rows. A denied column must fail closed. Never retry with a privileged client.
- `/rides` already resolves the passenger and driver separately in
  `packages/api/src/services/panel-read.service.ts:411-422`. Use the same keys and fields in one relational
  read. `00001_initial_schema.sql:62-64,225-231` and `00438_round8_ride_delivery_insurance_sos.sql:24-26`
  distinguish a driver profile id from a user id. Search the account owning the ride as passenger, not
  guest contacts, shipment recipients, historical drivers or free-form notes. Never search email here.

## Implementation sequence and file map

Line numbers refer to this checkout before implementation. Start each step with its failing cases below.
New paths start at line 1. All work belongs to the same PR.

### 1. Protect text and implement Team and email

- `packages/utils/src/adminPanelAccess.ts:16-18`. Export the existing readonly `PANEL_ROLES` tuple through
  the already exported subpath (`packages/utils/package.json:13`). Do not change values, route lists or
  capabilities. Verify its exact membership in `packages/utils/src/__tests__/adminPanelAccess.test.ts:1-16,28-35`.
- `packages/api/src/services/_search.ts:3-34,36-43,54-55,63-96`. Keep `escapeLikePattern` and
  `postgrestQuote` as the primitives. Factor the common trimmed substring operand and the existing phone
  classification out of `driverSearch` without changing driver behavior. For every user-supplied ILIKE value
  inside `or`, trim once, skip blank input, escape backslash, `%` and `_` for LIKE, add the two surrounding
  `%` wildcards, then quote the **whole operand** with `postgrestQuote`. This doubles backslashes again
  and escapes double quotes. Commas, dots and parentheses remain inside quotes. Let supabase-js URL-encode
  once. Never splice raw input, identifiers or arbitrary operators into the filter. For a literal `*`,
  which PostgREST aliases to `%` in LIKE, use quoted `imatch` with every regex metacharacter escaped as
  literal text instead. Keep the regex for synthetic addresses below constant.
- `packages/api/src/services/admin.service.ts:78,98,230-259,465-471,803-815`. Distinguish the paged
  panel scope from the legacy `getUsers` lookup explicitly in `usersQuery`. In panel scope map `team` to
  `.in('role', PANEL_ROLES)`, keep single-role equality and no predicate for `all`. Never send `team` to
  the enum. Share the same scope, active flag, Havana dates and search builder between page and total.
  The legacy notification picker (`apps/admin/src/app/notifications/page.tsx:133-135`) keeps name and
  phone only, array result, original limit and no count. Give its existing text arms the same quoting.
- For the panel users query build a single OR over `full_name.ilike.VALUE`, `phone.ilike.VALUE` and
  `and(email.ilike.VALUE,email.not.imatch.GUARD)`. Quote the fixed guard with `postgrestQuote` too.
  Use the case-insensitive anchored expression `^[[:space:]]*phone_[0-9]+@tricigo[.]app[[:space:]]*$`.
  Exclude placeholders **only in the email arm** so their owners remain searchable by name and phone.
  The exclusion must precede range and count, even for a partial domain search. Use
  `packages/utils/src/validation.ts:258-271` (`realEmail`) in the paged row mapper at the service boundary
  so a stale placeholder returned on a name match becomes null before rendering, truncation titles or CSV.
  `00455_null_synthetic_emails_public_users.sql:16-18`, `00530_users_phone_empty_string_to_null.sql:86`
  and `00643_my_email_status.sql:31` explain why public data should normally already be clean. Do not use
  the caller-only status RPC, Auth data, verification status, or an entire-domain exclusion.
- `apps/admin/src/app/users/page.tsx:5-16,38-55,64-76,95-110,172,186-196,250-276`. Use the tab union
  `all | customer | driver | team` and `users.filter_team`. Keep role badges, role-independent filters,
  clear, debouncing and row links. Use `personLabel` from `apps/admin/src/components/data/PersonCell.tsx:21-23`
  for the primary label, then the sanitized email only if distinct. Build title text from those same values.
  Keep the separate phone and role columns. The card is already a link and the desktop row navigates
  (`DataTable.tsx:266-283,314-320,341-348,401-408` in that directory), so nesting `PersonCell`'s Link would
  create two navigation targets. Preserve full-name sorting. Verify the current-page CSV receives the sanitized
  rows. Remove obsolete inline copy for the touched description and search keys.

### 2. Add one bounded read path for ride search

- **New** `supabase/migrations/00776_panel_ride_search.sql:1`. The last master file is
  `00774_ride_exchange_rate.sql`; 00775 is taken by open PR #1541, so this plan uses 00776. Use `CREATE OR REPLACE VIEW public.panel_ride_search` with `security_invoker=true`
  and `security_barrier=true`, fully qualified relations and an explicit projection of the existing
  `panel_rides` fields from 00663:48-72 plus only the following four search fields.

  | Source | Join | Search columns |
  | --- | --- | --- |
  | `public.panel_rides r` | Driving row, already gated | `pickup_address`, `dropoff_address` and UUID `id` |
  | `public.users c` | LEFT JOIN on `c.id = r.customer_id` | `c.full_name AS passenger_name`, `c.phone AS passenger_phone` |
  | `public.panel_driver_profiles d` | LEFT JOIN on `d.id = r.driver_id` | `d.full_name AS driver_name`, `d.phone AS driver_phone` |

  Use the same three-helper gate as 00668:196 on the outer view too. Both joins are zero-or-one by id.
  An unassigned ride or a missing person survives an address match. No fan-out, `DISTINCT`, array aggregation,
  raw GPS, tracking token, email, plate, invoice, wallet or extra profile data. Never select `c.*` or `d.*`.
  Revoke all on the new view from PUBLIC, anon, authenticated and service_role, then grant only SELECT to
  authenticated and service_role in the same migration. No new table or policy. Assert view options, exact
  column list, grants and absence of writes. Keep DDL repeatable with short lock timeout and no data rewrite.
- **New** `supabase/tests/00776/run.sh:1`, `supabase/tests/00776/scaffold.sql:1` and
  `supabase/tests/00776/tests.sql:1`. Copy the runner from `supabase/tests/_template/run.sh:1-51` with
  executable mode. Replace template fixtures (`scaffold.sql:1-12`) and sample assertions (`tests.sql:1-18`).
  Model a non-superuser owner, auth subjects, helpers, actual users SELECT policies including the dynamic
  ones, restricted raw tables, owner-gated inner views and their grants. Keep the template's example
  migration out of the new directory. Use synthetic rows and run each role under `SET LOCAL ROLE authenticated`
  with its own subject. Record failures in `rehearsal._t_fail`, starting with a guarded missing-view check.
  Assert the matrix, denied anonymous SELECT, no writes for authenticated, subjectless gate, exact projection,
  parent cardinality and cases R1-R4 below. Include a fixture with an intentionally restricted customer row
  to prove the outer join obeys invoker RLS without losing the ride. Check that the original views are unchanged.
  Run without the migration and then with it twice using the runner. No remote database.
- `packages/api/src/services/panel-read.service.ts:23-27,44-93,137,317-321,366-389`. Build one plan from the
  trimmed search for both `getRidesPage` and `getRidesTotal`. Blank input and explicit codes keep the original
  `panel_rides` path. A text or bare-prefix search uses `panel_ride_search`. For its GET enumerate the existing
  `PanelRide` fields, with a compile-time key check against lines 44-93, so the four filter columns stay out
  of the response. For HEAD select only `id` with `exactHead`. Keep the original `PanelRide` result and the
  record readers unchanged. No extra browser request per row or preliminary person search.
- `packages/api/src/services/_search.ts:17-43,45-96`. Give `applyRideListFilters` an explicit panel-search
  mode, defaulting to existing address/code behavior for `admin.service.ts:821-837` and
  `panel-read.service.ts:374-389`. In the legacy paths retain the code-only range for recognized prefixes
  and quote both address operands. For panel text, OR the two addresses, two names and two phones. For
  phone-like input with at least three digits and only digits, whitespace, `+().-`, use the digits-only
  substring for both stored phones, retaining the original text on addresses and names. Other input uses the
  original quoted substring on every field. A bare eight-hex-digit prefix also adds one
  `and(id.gte.LOW,id.lte.HIGH)` arm in that same OR. Only `rideCodePrefix` may supply the normalized hex.
  An explicit `#F1A2B3C4` uses the existing standalone range
  `f1a2b3c4-0000-0000-0000-000000000000` through `f1a2b3c4-ffff-ffff-ffff-ffffffffffff`, inclusive.
  Keep the outer filters ANDed with the whole union. Never filter a fetched page.
- **While 00776 is absent**, only a missing new relation (`PGRST205` or `42P01` on that new GET) retries once
  through the old `panel_rides` builder with quoted address/code search and identical advanced filters,
  order and range. Mark the result `limitedSearch: true`, including an empty page. Keep the failed HEAD
  unknown. Never combine a full-search count with fallback rows, even during a schema cache refresh.
  `packages/api/src/pagination.ts:1-5` adds that optional result flag. `apps/admin/src/hooks/usePanelList.ts:65-66,77-93,130-138`
  surfaces it only for the current query and suppresses the total and mismatch retry for limited pages.
  `apps/admin/src/app/rides/page.tsx:64-66,389-397` shows the localized scope notice above results or empty
  state. Clear it with the next normal result. No persistent feature cache. Leave permission, parser and
  network errors on the normal error/retry path. A HEAD failure alone never downgrades GET.

### 3. Derive filters and show the distance warning

- `apps/admin/src/app/rides/page.tsx:5-25,30-42,62-81,95-105,107-129,150-154,233-239,293-353`.
  Build options from `SERVICE_TYPE_LABEL` and `PAYMENT_LABEL` in `apps/admin/src/lib/labels.ts:27-48`
  with `labelFor`, as used by the table and `apps/admin/src/lib/rideType.ts:10-14`. Preserve the translated
  All option, the mode selector, city, status/day URL initialization, dates, assist gate and page-only CSV.
  Use the new placeholder with the existing 300 ms debounce. Remove the stale comment at lines 324-325.
- `packages/api/src/services/_search.ts:45-60,63-82,95-96` and the paged panel builder at
  `panel-read.service.ts:317-321`. Keep filter mapping independent of whether a text term is present.
  All seven vehicle slugs from `packages/types/src/enums.ts:33-41` use `service_type=eq.<slug>` and can
  intersect a chosen `ride_mode`. For `mensajeria` use the fixed group
  `or=(ride_mode.eq.cargo,service_type.eq.mensajeria)`. Keep `triciclo_cargo` a distinct vehicle
  (`packages/utils/src/delivery.ts:25-40`, `00733_create_ride_with_delivery.sql:94`). Choosing Mensajería
  clears mode in the same filter patch. Choosing an explicit mode while it is selected clears that preset.
  Guard the builder against stale contradictory mode values. Clearing a select restores the empty sentinel
  (`undefined` for mode). Keep independent OR groups as separate ANDed predicates, preserving both values
  of the repeated `or` parameter in GET and HEAD. Test with `getAll('or')`.
- `packages/types/src/enums.ts:27` and the payment map have six stored methods. Group by translation **key**
  so `stripe` and `tropipay` share one Card option. Use a UI-only group value mapped to
  `payment_method=in.(tropipay,stripe)` derived from the matching map entries. Pass the validated group of
  payment methods as a typed panel-only filter to the service, never send a made-up enum value or import UI
  labels into the API. Other options use single-value equality, including `mixed` and `corporate`. Clear the
  group when switching or resetting. Keep single-value legacy callers unchanged.
- `apps/admin/src/app/rides/page.tsx:27-42,134-149,214-231`. Add a local pure predicate for **completed**
  rides with finite positive `actual_distance_m` and `actual_duration_s`. Flag only when
  `actual_distance_m * 3.6 > 180 * actual_duration_s`, strictly above 180 km/h average before display rounding.
  This conservative review threshold avoids labeling ordinary detours and slow trips. It is an anomaly
  heuristic, not a finding about a driver. The row already carries both fields (00663:67,
  `00744_ride_real_duration.sql:5-8,26-37,155-160`). Never divide by zero, pair an estimate with an actual,
  use time since creation or retrieve locations. Keep the existing km value, estimate marker and missing
  state. Show a short visible localized warning beside the distance with a localized explanation, accessible
  without hover or color. Also expose it in the route cell at the medium breakpoint where the table hides
  distance, without duplicating the warning on cards or wide screens (`DataTable.tsx:23-34,237,337-363`).
  Do not alter sort, totals, CSV numbers, charges or records.

### 4. Preserve TG-146 and localize

`packages/api/src/pagination.ts:15-30,38-60` keeps the independent abortable exact HEAD and the inclusive
extra row. `apps/admin/src/hooks/usePanelList.ts:8,18-35,53-121,130-139` keeps role/query identity, stale
response rejection, eight-second metadata deadline, one inconsistent-count retry and reset to page zero
on filter, sort or size change. Keep `apps/admin/src/components/data/DataTablePagination.tsx:37-53,64-72,95-107`
and the existing DataTable wiring (`users/page.tsx:250-276` and `rides/page.tsx:390-431` under
`apps/admin/src/app/`). No local sorting, slicing before matching, eager exact count on GET, or fake zero
on failure. Keep sort allowlists, default `created_at.desc.nullslast,id.asc`, sizes 20/50/100 and the Havana
half-open day interval. Use stable service callbacks.

Change these three files at the same current lines, in namespace `admin`. Use neutral Cuban Spanish in tú,
no em dash or punctuation hyphen. Keep matching defaults or omit defaults on these keys.

- `packages/i18n/src/locales/es/admin.json:584,658,777,819,828`
- `packages/i18n/src/locales/en/admin.json:584,658,777,819,828`
- `packages/i18n/src/locales/pt/admin.json:584,658,777,819,828`

| Anchor and key | es | en | pt |
| --- | --- | --- | --- |
| 584 add `rides.distance_warning` | Revisa la distancia | Check distance | Confira a distância |
| 584 add `rides.distance_reason` | La velocidad media supera los 180 km/h. | Average speed exceeds 180 km/h. | A velocidade média supera 180 km/h. |
| 658 update `rides.search_address_placeholder` | Busca por dirección, código, nombre o teléfono | Search by address, code, name or phone | Busque por endereço, código, nome ou telefone |
| 658 add `rides.search_limited` | Por ahora solo puedes buscar por dirección o código del viaje. | For now, you can only search by address or ride code. | Por enquanto, você só pode buscar por endereço ou código da viagem. |
| 777 replace `users.filter_admin` with `users.filter_team` | Equipo | Team | Equipe |
| 819 `users.page_description` | Aquí aparecen los pasajeros, los conductores y el equipo de TriciGo. | See riders, drivers and the TriciGo team. | Veja passageiros, motoristas e a equipe da TriciGo. |
| 828 `users.search_placeholder` | Busca por nombre, teléfono o correo | Search by name, phone or email | Busque por nome, telefone ou email |

Leave the unrelated address key at line 180 alone. Reuse existing options at lines 569, 604-608, 671-678,
716 and 725 in each file. Keep the table's `Envío · Moto` for a cargo motorcycle.

## Acceptance and tests

Use independent synthetic fixtures for each case. Prove failures on the baseline before implementing each behavior.
Use the HTTP requests as evidence of filter construction and the database rehearsal as evidence of SQL behavior.

| Case | Input and expected outcome |
| --- | --- |
| U1 | One row per user role, only the operator inactive. All = 6, Team = 4 with exactly admin, super_admin, marketing, operator, Team + inactive = 1, customers = 1, drivers = 1. With the admin row removed Team = 3. No new staff actions. |
| U2 | For each panel caller, `  N15+QA@EXAMPLE.INVALID  ` finds only `n15+qa@example.invalid`, including on Team when that row is marketing. `+qa@exam` also gives total 1. A non-panel subject cannot find another user's address by row or count. No Auth requests. |
| U3 | Seed ` PHONE_55550100@TRICIGO.APP `, null, blank and `phone_test@example.invalid` with distinct names. `@tricigo.app` and the full placeholder give zero. `phone_` finds only the last real email. A name match on the first returns the account, no placeholder in text, title, card or CSV. Empty name + no phone + no real email falls back to `12345678…` for an id starting with those digits. |
| T1 | On both lists try `Pérez, Ana`, `el "Flaco"`, `A%_,(")`, `C:\Uno`, `Hotel (Nacional)`, `a.b`, `*` and whitespace. For each literal put one matching row and one near miss in the fixture. Expect one match, no 400, no extra OR arm, and no text predicate for whitespace. For `A%_,(")` the decoded ILIKE operand is `"%A\\%\\_,(\")%"`, matching the existing receipt test at `panelPaging.test.ts:181-195`. |
| R1 | Ride A has passenger `Luz Prueba`, `+5355550100`, driver profile P owned by a different user D named `Sol Prueba`, `+5355550200`. B has no driver and pickup `Hotel, Nacional`. C has both parties named `Luz Prueba`. `Luz` returns A and C once each, `Sol` only A, `+53 5555-0200` only A, `Hotel, Nacional` only B. A dropoff-only match also survives. Searching the driver's email alone gives zero. |
| R2 | Add a ride with UUID prefix `55550100` and no matching phone. `55550100` finds that code and A's phone, total 2. `#55550100` finds only the code, total 1. ` #F1A2B3C4 ` hits both inclusive bounds and excludes neighboring prefixes. A ride matching multiple arms counts once. |
| R3 | Independent rows (service, mode, payment) are `(moto_standard,cargo,mixed)`, `(moto_standard,passenger,mixed)`, `(auto_standard,cargo,cash)`, `(mensajeria,passenger,cash)` and `(triciclo_cargo,passenger,cash)`. Mixto = 2, Mensajería = 3, combined = 1, Moto + cargo = 1. Add a party term on only the second row and the combined count becomes 0. Explicit passenger after Mensajería clears the preset. Two card rows, one per processor, appear under one Tarjeta option. |
| R4 | On each list seed 61 rows with 21 matches beyond the first 20 unfiltered rows, with tied sort values. From page 2 apply a term. GET offset 0, limit 21 renders `1 a 20 de 21`, next offset 20 renders `21 a 21 de 21`, no duplicate id. HEAD uses same predicates, no range/order. Sort by name or estimated fare, resize to 50 then 100, preserve filters and id tie-break. Test status `completed`, a fixed fixture city and Jan 10 2026 in Havana, UTC `[05:00 Jan 10, 05:00 Jan 11)`. |
| R5 | Delay old results, change term or role, then finish the old requests. Only current rows/count render. At 8,000 ms without HEAD show `1 a 20` and allow Next from lookahead. Missing view returns address/code results with notice and unknown total, even for zero rows or a late successful HEAD. A 403 never falls back. After the view returns, retry restores full search and exact total. |
| D1 | Completed `15,001 m / 300 s` shows `15.0 km` with warning. `15,000 / 300` (exactly 180), `4,000 / 600`, zero or missing duration, a non-completed ride and estimate-only `30,000 m` show no warning. Check the same rule on cards and table, including widths 390, 900 and 1280 px. |

### Test files to change

- `packages/utils/src/__tests__/adminPanelAccess.test.ts:1-16,28-35` checks the exported tuple, rejected
  non-panel roles and unchanged access to `/equipo`.
- `packages/api/src/services/__tests__/panelPaging.test.ts:10-63,81-115,137-149,181-195`. Extend the
  chain tests for both page/total pairs, assert exact operands, role set, both UUID bounds, view choice,
  selected fields, no per-person calls, combined predicates, optional count errors, fallback and abort.
  Keep the existing no-search contract. Compare calls directly to fixed expected values.
- `packages/api/src/services/__tests__/admin.test.ts:463-497,778-798` and
  `packages/api/src/services/__tests__/panel-read.test.ts:54-90,167-191`. Replace the three legacy
  unquoted expectations, assert safe text with no new legacy email/person arms, unchanged range, codes,
  array results and driver phone classification.
- **New** `apps/admin/src/screens/__tests__/panelLists.screen.test.tsx:1` for U1-D1. Follow
  `apps/admin/src/screens/__tests__/panelPaging.screen.test.tsx:1-34,42-106,114-129,173-199`.
  Use `@tricigo/screen-test` DOM helpers, `tr` in the admin namespace, `installFakeSupabase`, signed-in
  synthetic subjects, mocked navigation and role provider, real pages, services, hook, i18n and table.
  Type through `getField`, advance 299 ms then 1 ms, operate tabs, selects, clear, sort, retry and pagination.
  Inspect both decoded requests including `Prefer: count=exact`, both layouts, links and the CSV payload.
  Use `apps/admin/src/screens/__tests__/pagingFixture.ts:7-16,34-55,57-61` as-is for helpers and deferred
  responses. For search supply test-local handlers that require the expected query before returning canned
  matching ids, sorted and paged after filtering. The generic fixture does not evaluate these ORs.
  Restore timers and role per test. Prove no stale notice or count leaks to other lists.
- SQL rehearsal files are specified in step 2. Also compare the two search predicates against a disposable
  PostgREST instance with synthetic identities outside this sandbox before release. Confirm 200 responses
  and exact Content-Range for U2, U3, T1, R1-R4, including the fixed negative regex, repeated OR groups and
  a broad term matching 1,001 people. Check that a second ordinary account sees zero other-user matches.
  Compare plans for row fetch and count with `EXPLAIN (ANALYZE, BUFFERS)` on disposable data, especially
  the driver view join. Record timings and investigate an eight-second count timeout before release.
  Fake HTTP does not parse PostgREST grammar or enforce RLS. SQL alone cannot validate REST serialization.

## Verification commands for the reviewer

These root-level PowerShell checks work on the current checkout before implementation.

```powershell
rg -n 'PANEL_ROLES|/users|/rides|SUPER_ADMIN_ROUTES' packages/utils/src/adminPanelAccess.ts
rg -n 'users_select_own|users_admin_select|users_select_marketing|c_gate_new|_select_operator' supabase/migrations -g '00001*' -g '00109*' -g '00642*' -g '00668*'
rg -n 'panel_rides|panel_driver_profiles|security_barrier|actual_duration_s' supabase/migrations/00663_marketing_wider_view.sql
rg -n 'usersQuery|getUsersPage|getUsersTotal|ridesQuery|getRidesPage|getRidesTotal|postgrestQuote|rideCodePrefix' packages/api/src/services -g 'admin.service.ts' -g 'panel-read.service.ts' -g '_search.ts'
rg -n 'filter_admin|usePanelList|rideMode|actual_distance_m|paymentMethod|search_address_placeholder' apps/admin/src/app/users/page.tsx apps/admin/src/app/rides/page.tsx
rg -n 'PAYMENT_LABEL|SERVICE_TYPE_LABEL|mensajeria|mixed' apps/admin/src/lib/labels.ts
rg -n 'range|exactHead|hasMore|8000|page: 0' packages/api/src/pagination.ts apps/admin/src/hooks/usePanelList.ts
```

Run the following targeted checks outside a read-only review sandbox. The first three commands cover
existing files today. Run them again after implementation along with the new screen test.

```powershell
# From packages/utils
node ../../node_modules/vitest/vitest.mjs run src/__tests__/adminPanelAccess.test.ts
# From packages/api
node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/panelPaging.test.ts src/services/__tests__/admin.test.ts src/services/__tests__/panel-read.test.ts
# From apps/admin
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/panelPaging.screen.test.tsx src/screens/__tests__/panelPagination.screen.test.tsx src/screens/__tests__/panelLabels.screen.test.tsx src/components/data/__tests__/PersonCell.test.tsx
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/panelLists.screen.test.tsx
# From the repository root after implementation
node node_modules/typescript/bin/tsc --noEmit -p packages/utils
node node_modules/typescript/bin/tsc --noEmit -p packages/api
node node_modules/typescript/bin/tsc --noEmit -p apps/admin
node scripts/check-i18n-parity.mjs
node scripts/check-migration-grants.mjs
node scripts/review-areas.mjs --base origin/master
git diff --check
```

Coordinator only, from the root against the disposable rehearsal database. Expect exit 1 with a named
`FAIL` in the first run and exit 0 after the runner applies the file twice in the second.

```sh
bash supabase/tests/00776/run.sh none
bash supabase/tests/00776/run.sh supabase/migrations/00776_panel_ride_search.sql
```

## Review, release and rollback

Use `docs/review/general.md` and **access, money, dispatch, schema** for implementation
(`docs/review/areas.json:140,159-162,171,207-212,229`). The admin service triggers money even though this
changes no monetary decision. The users page, role module and both services touch access. The rides page
and migration touch dispatch, and every migration touches schema. No native or Edge Function area.
The plan alone is ignored by the path classifier. Record executed evidence for the implementation review,
including regressions on the shared hook and legacy service callers.

Keep one PR. Prefer the additive view before the panel release, after the number check and rehearsal.
The previous client ignores the new relation. Roll back the panel independently if necessary. Leaving the
read-only view in place avoids breaking a client still using it. Any later removal needs a separate reviewed
migration after all consumers have stopped using it. Never edit a migration already on master.

## Plan review

Work id `tg145c-plan`. Codex: **APROVADO_COM_RESSALVAS**. Its only reservation, R1, is pre-existing and
out of scope: `havanaDayRangeUtc` in `packages/utils/src/date.ts` shifts one hour on a daylight-saving
transition day. Not fixed here; a separate ticket will.

Implementation (branch `claude/tg145c-panel-lists-impl-u46s9s`): steps 1 to 4 done. The migration number
moved from 00775 to 00776 (00775 is open PR #1541). Commands and results are in
`2026-12-17-tg145c-evidence.md` in this directory. Left for the coordinator or later:

- The disposable PostgREST comparison (live 200s, Content-Range, `EXPLAIN (ANALYZE, BUFFERS)`, a broad
  term over 1,001 people) was not run: no PostgREST here and no remote access allowed.
- The rehearsal ran locally on PostgreSQL 16 without PostGIS (the view needs none). Removing only the
  outer three-helper gate from the view is not observable in SQL, because both inner views already gate;
  the gate stays as defense in depth.
- R4 (61 rows, 21 matches beyond the first page, sorts and sizes with a search) and the R5 delayed-response
  and 8,000 ms cases are covered by the existing shared-hook tests (`panelPaging.screen.test.tsx`) and the
  API contract tests, not by new search-specific screen cases. D1 checks table and cards in jsdom; the
  390, 900 and 1280 px widths need a browser check.
- The cross-review (`cross-review-tricigo`) and the PR are still to do.
