# TG-143: test accounts and test rides out of the panel numbers, and marked

Date: 2026-12-18. Ticket: TG-143 (panel audit 2026-12-08, finding N8). App: admin panel (`apps/admin`),
`packages/api`, one migration (00777).
Status: plan only, for the opposite-model plan review (`cross-plan-tricigo`) before anyone writes code.
This document changes no application code or database object.
Review areas of the implementation: `schema` (the migration), `money` (`admin.service.ts`, `/earnings`,
`/wallet`), `access` (`admin.service.ts`, two `security_invoker = false` views, RPC bodies). Check with
`pnpm review:areas` once the branch has the code.

## Goal

Every number the panel shows about the business leaves out test accounts (`users.is_test`) by default and says
so in its text, with the one rule `/launch-pulse` already uses. Every row the panel lists that belongs to a test
account (rides, reviews, receipts, drivers) carries the «Prueba» chip the assist page already shows.

## The rule (one rule, reused)

`/launch-pulse` (`admin_launch_pulse`, `supabase/migrations/00621_launch_pulse_and_driver_outreach.sql:99`)
decides with two predicates:

- **A person** is real when `NOT u.is_test` (`00621:129`, `:195`, `:209`). `users.is_test` is
  `boolean NOT NULL DEFAULT false` (`00488_collusion_review_soft.sql:16`), so no `coalesce` is needed in new
  code (00621 has it from before; keep it where it is).
- **A ride** is real when its **customer** is real (`00621:134-137`: `JOIN users u ON u.id = r.customer_id
  WHERE NOT coalesce(u.is_test, false)`). The driver does not decide. Since 00685 a test customer's ride is
  only offered to test drivers, so in practice a test ride has a test customer.

This plan writes those two predicates once each:

1. **Rides, in SQL:** a new inlinable SQL function `public._panel_real_rides()` (migration 00777, §M1) that
   returns the rows of `public.rides` whose customer is not a test account. Every RPC below reads
   `public._panel_real_rides() r` where it read `rides r`. It is `LANGUAGE sql STABLE`, not
   `SECURITY DEFINER`, with **no** `SET` clause, so the planner inlines it into the caller and the
   `created_at`/`status` filters still reach the `rides` indexes (a `SET search_path` would stop the inlining;
   names are schema-qualified instead).
2. **People, in SQL:** `NOT u.is_test` on the `users` row being counted.
3. **In PostgREST reads:** the two `panel_*` views get boolean columns (`customer_is_test`, `driver_is_test`
   on `panel_rides`, `is_test` on `panel_driver_profiles`); other reads embed `users.is_test` through their
   existing FK embed.

**The «Prueba» mark** on a ride is `customer_is_test OR driver_is_test` (wider than the count rule, so a real
customer assigned by hand to a test driver is still visibly flagged). On a review: reviewer **or** reviewee is
a test account. On a receipt: its `user_id` is a test account. On a driver: the driver's user is.

## What each reader does today, and what it will do

Line numbers are this worktree (master `670a6522e`). "Latest body" means the body prod runs: several of these
functions were patched in place after their last `CREATE`, so the md5 named is the one the last patching
migration asserts; the implementer re-reads `md5(prosrc)` in prod (read-only) before writing 00777 and stops if
it differs.

| # | Page and reader | Today | Latest body (md5 of `prosrc`) | Change |
|---|---|---|---|---|
| R1 | `/reviews` stats, `apps/admin/src/app/reviews/page.tsx:82-111` | three direct reads of `reviews` (total, today, every rating for the average) | n/a | each read embeds `reviewer:users!reviews_reviewer_id_fkey!inner(is_test)` and `reviewee:users!reviews_reviewee_id_fkey!inner(is_test)` with `.eq('reviewer.is_test', false).eq('reviewee.is_test', false)`. Card subtitle «Sin cuentas de prueba». |
| R2 | `/reviews` list, `reviews/page.tsx:124-131` | embeds `full_name` of reviewer and reviewee | n/a | add `is_test` to both embeds (not `!inner`: the list keeps test rows); `TestChip` when either is true. |
| R3 | `/earnings` and `/reports` ranking, `adminService.getTopDrivers` `packages/api/src/services/admin.service.ts:2283` → `get_top_drivers` | body `00352_gate_residual_data_rpcs.sql:76`, gate patched by 00642 then 00668 | `b3b7bfa483c01f678c53b05fb35d2942` (`00668:296`) | `LEFT JOIN rides r ON r.driver_id = dp.id` → `LEFT JOIN public._panel_real_rides() r ON r.driver_id = dp.id`; `WHERE dp.status = 'approved'` → `WHERE dp.status = 'approved' AND NOT u.is_test`. Both targets occur once. |
| R4 | `/reports` forecast and trend, `getRidesByDay` `admin.service.ts:2243` → `get_rides_by_day` | `00479_admin_metrics_havana_tz.sql:155`, gate by 00668, zone by 00670 | `d3797fe1337d92a0d36baed6efc1746f` (`00670:73`) | `LEFT JOIN rides r ON` (once) → `LEFT JOIN public._panel_real_rides() r ON`. The forecast (`reports/page.tsx:184`) reads this, so it no longer leans on QA days. |
| R5 | `/reports` by service, `get_rides_by_service_type` | `00479:182` + 00668 + 00670 | `9da58ac98cc6d61f46cb541a24b61bc1` (`00670:75`) | `FROM rides r` (once) → `FROM public._panel_real_rides() r`. |
| R6 | `/reports` by payment, `get_rides_by_payment_method` | `00479:209` + 00668 + 00670 | `b193b4680be7c6099f4f7f2a24ee48e5` (`00670:74`) | same as R5. |
| R7 | `/reports` peak hours, `get_peak_hours` | `00654_gate_panel_analytics_rpcs.sql` + 00668 + 00670 | `4e78381d356c0814062a0dfa49a3a7ce` (`00670:71`) | `FROM rides r` (once) → real rides. |
| R8 | `/reports` utilization, `get_driver_utilization` | `00654` + 00668 | `1f4c8030ad426c728d47008afe6567fb` (`00668` list) | `FROM driver_profiles dp WHERE dp.status = 'approved'` (once) → add `AND NOT EXISTS (SELECT 1 FROM users tu WHERE tu.id = dp.user_id AND tu.is_test)`. The two `busy` subqueries stay (a real driver on any ride is busy). |
| R9 | `/earnings` commission, `getPlatformEarnings` `admin.service.ts:926` → `get_platform_earnings` | `00479:79` + 00670 | `b1acbc03666c0abc6fc106e399bd3a9a` (`00670:72`) | the three `JOIN rides r ON r.id = rps.ride_id` (count 3) → `JOIN public._panel_real_rides() r ON r.id = rps.ride_id`. **`platform_balance` is not touched**: it is the real balance of the platform wallet (decision E4). Read-only: no ledger or wallet write anywhere. |
| R10 | home KPIs, bell, `/reports` KPI cards: `getDashboardMetrics` `admin.service.ts:476` → `get_admin_dashboard_metrics` | `00737_panel_home_counts.sql:57`, no later patch | read in prod; 00737 guards the body before it (`a8928a91…`) | rewritten whole in 00777 from the 00737 text (same signature and return type, so `CREATE OR REPLACE`), with only these changes: `total_rides_today`, `completed_today`, `canceled_today` read `public._panel_real_rides()`; `commission_today` and the legacy `total_revenue_today` join `public._panel_real_rides()`; `online_with_signal` and the legacy `online_drivers` count only drivers whose user is not a test account (a separate `SELECT` for `v_online`). **Unchanged, test accounts included:** `active_rides`, `searching_rides`, `open_incidents`, `drivers_to_review`, `unfinished_signups`, `pending_businesses`, `open_tickets`, `pending_poi_submissions` (work queues, decision E5). The function comment and the 00737 header rule "counts include test accounts" become "business counts exclude them; work queues include them". `vehicles_to_review` (`ops_vehicles_to_review`) is a work queue: unchanged. |
| R11 | `/funnel`, `apps/admin/src/app/funnel/page.tsx:59-83` | five head counts on `panel_rides` | n/a | each adds `.eq('customer_is_test', false)` (new view column, §M3). Description «Pedidos de los últimos 30 días, sin cuentas de prueba». |
| R12 | `/segments`, `/campaigns` and real campaign sends: `_campaign_segment_user_ids` (`00707_campaign_segments_never_rode_missed_lapsed.sql`), read by `admin_segment_counts`, `admin_segment_users`, `campaign_recipient_ids` (send-campaign) and `admin_campaign_audience_count` (00735) | `all`, `new_users`, `power_users` (both audiences), `inactive` (both), `by_city` keep test accounts; `never_rode`, `missed_ride`, `lapsed` already exclude them | `40a0f3820dcfe1d42edcf151cdc1bf44` (`00707` assert) | patch in place: `u.role::text = v_audience AND u.is_active` (count **5**: all, new_users, inactive×2, by_city) → `u.role::text = v_audience AND u.is_active AND NOT u.is_test`; `WHERE u.is_active GROUP BY r.customer_id` (once) → `WHERE u.is_active AND NOT u.is_test GROUP BY r.customer_id`; `WHERE u.is_active AND COALESCE(dp.total_rides_completed` (once) → `WHERE u.is_active AND NOT u.is_test AND COALESCE(dp.total_rides_completed`. The four callers delegate, so they change with it and are not redefined. The ride counting inside the segments is **not** changed (see "Real people do not move"). |
| R13 | `/wallet/receipts`, `receiptsQuery` `admin.service.ts:309-318`, `RECEIPT_COLUMNS` `:295-299`, `getReceiptSums` `:439` | lists every receipt; sums every receipt | n/a | rows: embed adds `is_test`, chip on the row. `mode === 'money'` (the sums) selects `usd_charged,tc_credited,user:users!wallet_receipts_user_id_fkey!inner(is_test)` and adds `.eq('user.is_test', false)`; the sum cards say «Sin cuentas de prueba». The list total (`getReceiptsTotal`) and PDF total keep test rows, since the list shows them (decision E3). |
| R14 | `/rides` list, `panelReadService.getRidesPage` `packages/api/src/services/panel-read.service.ts:368` (`ridesQuery` `:317`) on `panel_rides` | no mark | n/a | `PanelRide` gets `customer_is_test`, `driver_is_test`; the route cell (`apps/admin/src/app/rides/page.tsx:139`) shows `TestChip`. New URL filter `tests=hide` (`useUrlFilter('tests', ['hide'], …)` next to `:76-77`) maps to `PanelRideFilters.tests = 'hide'`, applied in `ridesQuery` as `.eq('customer_is_test', false)` (not in `applyRideListFilters`, `_search.ts:73`, which also serves the `rides` table, where the column does not exist). Rides CSV gets a «Prueba» column. |
| R15 | home «Viajes recientes», `apps/admin/src/app/page.tsx:59` → `adminService.getRides({}, 0, 6)` (`admin.service.ts:821`, table `rides`) | no mark | n/a | read `panelReadService.getRides({}, 0, 6)` instead (`panel_rides` has every column the row uses: `id`, `status`, `pickup_address`, `dropoff_address`, `created_at`; all three panel roles read it). The row (`page.tsx:249-276`) shows `TestChip`. `adminService.getRides` stays for `/live-map`. |
| R16 | home KPI links, `page.tsx:106`, `:114`, `:123`, `:131` | `/drivers?connection=online`, `/rides?day=today[&status=…]` | n/a | append `&tests=hide`, so the number and its list still agree (the 00737 promise). `/drivers` gets the same filter (`drivers/page.tsx:97-98`), applied in `driversQuery` (`panel-read.service.ts:323`) as `.eq('is_test', false)`, and the chip on its rows. Queue links (`waitingQueues.ts`) unchanged. |
| R17 | `/reports` CSV, `reports/page.tsx:237` | `panel_rides` rows | n/a | adds `customer_is_test` and a «Prueba» column; keeps all rows (export of a list). |
| R18 | `/reports` health strip, `reports/page.tsx:85-93` | raw counts for "is the system up" | n/a | unchanged (operational, not a business number). |

`/launch-pulse` itself is the reference and does not change.

### Who can read what (unchanged by this plan)

| Reader | admin / super_admin | operator | marketing | Authority |
|---|---|---|---|---|
| `get_admin_dashboard_metrics` | yes | yes | yes (`commission_today` NULL) | 00737 gate |
| `get_platform_earnings` | yes | no | no | admin gate; listed as a money function in the 00671–00674 autochecks |
| `get_top_drivers`, `get_rides_by_*`, `get_peak_hours`, `get_driver_utilization` | yes | yes | yes | 00642 + 00668 gates |
| `admin_segment_counts`, `admin_segment_users`, `admin_campaign_audience_count` | yes | no | yes | 00707, 00735 |
| `campaign_recipient_ids` | service_role only | | | 00707 |
| `panel_rides`, `panel_driver_profiles` | yes | yes | yes | views gated by 00668 |
| `reviews`, `wallet_receipts`, `users.is_test` embeds | per existing RLS | | | 00109, 00642, 00663, 00668 |

New columns expose only booleans the same roles can already read from `users.is_test` (`users_select_marketing`,
operator policy in 00668). None is in the 00663 hidden list (`00663_marketing_wider_view.sql:505`), and none
ends in `_location/_lat/_lng/_lon/_coords`. `_panel_real_rides()` is `REVOKE ALL … FROM PUBLIC, anon,
authenticated, service_role`; only its owner (`postgres`, owner of every caller above) runs it. No gate changes,
no new caller of `is_operator`/`is_ops_staff` (the 00674 caller whitelist at `00674:678` stays valid), no money
function names the operator.

### Real people do not move (marketing segments)

Segments send real campaigns. The change may only **remove** test accounts; it must not add or remove any real
account. Guaranteed by construction (only `AND NOT u.is_test` on the account row itself; ride counts inside
`power_users` and `inactive` are not filtered, because a real customer's rides are real and a real driver's
counter is the maintained `total_rides_completed`) and checked twice:

- rehearsal (A12): for every segment and both audiences, `new = old EXCEPT test_ids` and `old EXCEPT new ⊆ test_ids`;
- prod, read-only, before applying (V4): the same comparison against the live function, run in a block that
  creates the candidate as `pg_temp` and ends in `RAISE EXCEPTION` (no DDL survives).

A campaign already scheduled computes its recipients at send time, so it stops reaching test accounts once
00777 is applied. Test accounts can no longer receive a segmented campaign at all (decision E8).

## Migration 00777 (one file, one rehearsal)

`supabase/migrations/00777_panel_numbers_without_test_accounts.sql`. 00775 is PR #1541 and 00776 is TG-145 part
C; re-check both lists (`git ls-tree origin/master supabase/migrations/` and every open PR's files) before
writing the file and again before pushing.

Header: `SET lock_timeout = '500ms';` (half of prod `deadlock_timeout`, as 00668) so a lock cycle with the app
makes the migration yield and roll back whole; re-run on 55P03/40P01.

- **M1** `CREATE OR REPLACE FUNCTION public._panel_real_rides() RETURNS SETOF public.rides LANGUAGE sql STABLE
  AS $$ SELECT r.* FROM public.rides r WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id =
  r.customer_id AND u.is_test) $$;` + `REVOKE ALL … FROM PUBLIC, anon, authenticated, service_role;` +
  `COMMENT` naming 00621 as the rule's source. Accepted advisor warning: `function_search_path_mutable` (a
  `SET` would block inlining; every name is schema-qualified).
- **M2** In-place patches, one `DO $patch$` per function, pattern of CLAUDE.md "Patch in-place": read
  `pg_get_functiondef` live; `CONTINUE` if `md5(prosrc)` is already the new one; abort if it is neither the old
  md5 of the table above nor the new one; assert each target's occurrence count (`(length(src) -
  length(replace(src, t, ''))) / length(t)`) equals the number stated; `EXECUTE replace(...)`; assert the new
  `md5(prosrc)`. Functions: `get_top_drivers`, `get_rides_by_day`, `get_rides_by_service_type`,
  `get_rides_by_payment_method`, `get_peak_hours`, `get_driver_utilization`, `get_platform_earnings`,
  `_campaign_segment_user_ids`. The new md5s are computed offline (the same `replace` in Python over the live
  body) and written into the file before it is applied; the rehearsal proves them.
- **M3** `get_admin_dashboard_metrics`: guarded `CREATE OR REPLACE` (abort unless the live md5 is the 00737 one
  or the 00777 one), full body per R10, same `REVOKE/GRANT` as `00737`.
- **M4** Views, from the live `pg_get_viewdef` with `search_path = pg_catalog` (as `00668:203`), guarded by the
  md5s 00668 left (`panel_rides` `8c6989cdaa84779f548e7efe0ebe2ce4`, `panel_driver_profiles`
  `552b909c14c563224028f51856b8694f`): insert the new columns **at the end of the select list** (immediately
  before the single ` FROM public.rides r` / ` FROM public.driver_profiles dp`, count asserted 1):
  `panel_rides`: `EXISTS (SELECT 1 FROM public.users cu WHERE cu.id = r.customer_id AND cu.is_test) AS
  customer_is_test, EXISTS (SELECT 1 FROM public.driver_profiles xdp JOIN public.users du ON du.id =
  xdp.user_id WHERE xdp.id = r.driver_id AND du.is_test) AS driver_is_test`;
  `panel_driver_profiles`: `EXISTS (SELECT 1 FROM public.users tu WHERE tu.id = dp.user_id AND tu.is_test) AS
  is_test` (if the live view already joins `users`, use that alias instead; the implementer reads it).
  `CREATE OR REPLACE VIEW … WITH (security_barrier = true, security_invoker = false)`; the gate at the end is
  untouched; assert the new viewdef md5. Grants are kept by `CREATE OR REPLACE VIEW`; assert them anyway.
- **M5** Strip `chr(13)` from every body (block as `00707` §5).
- **M6** Asserts: every function's `md5(prosrc)` and every view's `md5(pg_get_viewdef)`; `_panel_real_rides`
  not executable by `anon`, `authenticated`, `service_role`; the privileges of each patched function and view
  equal the ones read before (`has_function_privilege` / `has_table_privilege` matrix for `anon`,
  `authenticated`, `service_role`); `panel_rides` has `customer_is_test` and `driver_is_test` as its last two
  columns and `panel_driver_profiles` has `is_test` last; no `prosrc` of the eight patched functions contains
  `FROM rides r` or `JOIN rides r` any more. `NOTIFY pgrst, 'reload schema';`.

The migration writes no row in any table; no ledger, wallet, payment or ride write.

## Rehearsal `supabase/tests/00777/`

Copy `supabase/tests/_template/`. `scaffold.sql`: the live bodies of the eight functions and the dashboard
(copied byte for byte from prod with `pg_get_functiondef`, md5-checked in the scaffold, as 00708's
`live-bodies.sql`), the two views from their live `pg_get_viewdef`, minimal `users`, `driver_profiles`,
`rides`, `ride_pricing_snapshots`, `wallet_accounts`, `platform_config`, `cities`, `user_devices`, the role
helpers (`is_admin`, `is_marketing`, `is_operator`, `is_ops_staff`) and `cuba_tz` as in `supabase/tests/00737/`.

Fixture (all times "today" in Cuba unless stated):

- users: `R1` real customer, `R2` real customer, `T1` test customer, `RD` real driver user, `TD` test driver
  user; `RD` and `TD` have approved `driver_profiles`, both `is_online` with a heartbeat 1 minute old.
- rides: `R1→RD` completed, `final_fare_cup 1000`, final snapshot `commission_amount 150`; `R2→RD` canceled;
  `T1→TD` completed, `final_fare_cup 5000`, commission `750`; `T1` searching (no driver); `R1→TD`
  completed `2000`, commission `300` (hand-assigned edge case).
- `R1` has 11 extra completed rides with `RD` 10 days ago, `final_fare_cup 100` each; `T1` has 11 with `TD`
  (power users); `T2` (test, role customer)
  created today with no rides.
- reviews and receipts are not in SQL scope (PostgREST reads, covered by screen tests).

Acceptance (`tests.sql`, each must fail with `run.sh none`):

| Id | Check | Expected |
|---|---|---|
| A1 | `get_rides_by_day(1)` today: total / completed / canceled / revenue | 3 / 2 / 1 / 3000 (R1→RD, R2→RD, R1→TD; T1's two rides out) — before: 5 / 3 / 1 / 8000 |
| A2 | `get_top_drivers(10)` | one row, `RD`, rides_count 12, revenue 2100; `TD` absent (before: `TD` first with 13 rides) |
| A3 | `get_platform_earnings()` earnings_today | 450 (150 + 300); `platform_balance` equal before and after |
| A4 | `get_admin_dashboard_metrics()` as admin: total_rides_today / completed_today / canceled_today / commission_today / online_with_signal | 3 / 2 / 1 / 450 / 1 |
| A5 | same: active_rides / searching_rides | include `T1`'s searching ride (before = after) |
| A6 | same as marketing | `commission_today` NULL, other values as A4 |
| A7 | `get_rides_by_service_type`, `get_rides_by_payment_method`, `get_peak_hours` | totals equal A1's completed and total |
| A8 | `get_driver_utilization()` online | 1 (TD out) |
| A9 | `panel_rides` `customer_is_test`, `driver_is_test` for `T1→TD`, `R1→TD`, `R1→RD` | (t,t), (f,t), (f,f) |
| A10 | `panel_driver_profiles.is_test` | TD true, RD false |
| A11 | `admin_segment_counts()` new_users / power_users / inactive | `T2` and `T1` absent; `R1` in power_users |
| A12 | for each segment in `all,new_users,power_users,inactive,by_city,never_rode,missed_ride,lapsed` × `customer,driver`: candidate set vs pre-00777 set | `new = old EXCEPT test_ids` (the pre-00777 body is kept in the scaffold as `pg_temp` copy) |
| A13 | privileges | unchanged matrix; `_panel_real_rides` closed to clients |
| A14 | `EXPLAIN` of `get_rides_by_day` inner query | no `Function Scan on _panel_real_rides` (inlined) |
| A15 | applied twice, and from a CRLF copy | GREEN both times, same md5s |
| A16 | negative: scaffold body with a different md5 | migration aborts |

## Panel and API file map

- New `apps/admin/src/components/ui/TestChip.tsx`: the classes of `apps/admin/src/app/rides/[id]/assist/page.tsx:237`,
  text `t('test_accounts.chip')`. Assist page and `SupportWaitingBanner.tsx:129` keep theirs (not touched).
- New `apps/admin/src/components/ui/TestAccountsNote.tsx`: one muted line «Sin cuentas de prueba» for number pages.
- `packages/i18n/src/locales/{es,en,pt}/admin.json`: `test_accounts.chip` («Prueba»), `test_accounts.excluded`
  («Sin cuentas de prueba»), `test_accounts.filter_hide` («Sin cuentas de prueba» for the list filter), and the
  changed funnel and receipts descriptions.
- `packages/api/src/services/panel-read.service.ts`: `PanelRideFilters` (`:137`) becomes
  `RideListFilters & { tests?: 'hide' }`; `PanelDriverFilters` (`:146`) gets `tests?: 'hide'`; `PanelRide` and
  `PanelDriverRow` get the booleans; `toListItem` passes `is_test`; `ridesQuery` (`:317`) and `driversQuery`
  (`:323`) apply the filter.
- `packages/api/src/services/admin.service.ts`: `RECEIPT_COLUMNS` (`:295`), `ReceiptRow` (`:270`),
  `receiptsQuery` money mode (`:313`). `getTopDrivers`, `getRidesByDay`, `getPlatformEarnings`,
  `getDashboardMetrics` need no code change (same RPC shapes).
- Pages: `app/page.tsx` (R15, R16, note on «Viajes hoy» cards), `app/rides/page.tsx` (R14), `app/drivers/page.tsx`
  (R16 filter and chip), `app/reviews/page.tsx` (R1, R2), `app/funnel/page.tsx` (R11), `app/reports/page.tsx`
  (note on KPI cards and charts, R17), `app/earnings/page.tsx` (note), `app/segments/page.tsx` and
  `app/campaigns/page.tsx` (note), `app/wallet/receipts/page.tsx` (R13).

## Implementation sequence

1. Read prod, read-only: the md5 of each function in the table and of the two views (V1); stop on any mismatch.
2. Measure the ticket's numbers before (V2) and record them in the PR.
3. Rehearsal red: scaffold + `tests.sql`, `run.sh none` fails on A1–A12, A14.
4. Write 00777; rehearsal green (A1–A16).
5. Prod probe of the segments (V4) and of the whole migration in a reverted block (V5).
6. API tests red, then service changes.
7. Screen tests red, then page changes.
8. `pnpm review:areas`, area reviewers (money, access, schema), then `cross-review-tricigo`.

## Tests to add (red first)

- `supabase/tests/00777/` as above.
- `packages/api/src/services/__tests__/testAccounts.test.ts`: `getRidesPage({filters:{tests:'hide'}})` sends
  `customer_is_test=eq.false`; without it, no such filter; `getDriversPage` likewise with `is_test=eq.false`;
  `getReceiptSums` sends `user.is_test=eq.false` and `users!inner`; `getReceiptsPage` selects `is_test` and has
  no `is_test` filter.
- `apps/admin/src/screens/__tests__/testAccounts.screen.test.tsx` (fake backend, `@tricigo/screen-test`):
  `/rides` row with `customer_is_test` shows «Prueba», a real one does not; `/rides?tests=hide` request carries
  `customer_is_test=eq.false`; home recent rides read `/rest/v1/panel_rides` and show the chip; home KPI hrefs end
  in `tests=hide`; `/reviews` three stats requests carry `reviewer.is_test=eq.false` and
  `reviewee.is_test=eq.false` and the average of fixtures 5 (test) and 3 (real) shows «3.0»; `/funnel` five
  requests carry `customer_is_test=eq.false`; `/wallet/receipts` test row shows «Prueba» and the USD sum card
  excludes it; each number page shows «Sin cuentas de prueba».
- Each new test is shown failing on master before the change (state the command and the FAIL line in the PR).

## Verification commands for the reviewer

```bash
# From repository root
pnpm --filter @tricigo/api test -- testAccounts
pnpm --filter @tricigo/admin test -- testAccounts
pnpm check-types
bash supabase/tests/00777/run.sh none; echo "exit $?"           # 1, with FAIL lines
bash supabase/tests/00777/run.sh supabase/migrations/00777_panel_numbers_without_test_accounts.sql; echo "exit $?"  # 0
pnpm check:migration-grants
pnpm review:areas
```

Prod, read-only (MCP `execute_sql`, no DDL):

- **V1** `SELECT p.oid::regprocedure, md5(p.prosrc) FROM pg_proc p WHERE p.proname IN ('get_top_drivers',
  'get_rides_by_day','get_rides_by_service_type','get_rides_by_payment_method','get_peak_hours',
  'get_driver_utilization','get_platform_earnings','get_admin_dashboard_metrics','_campaign_segment_user_ids')
  AND p.pronamespace = 'public'::regnamespace;` and, with `SET search_path = pg_catalog`,
  `md5(pg_get_viewdef('public.panel_rides'::regclass))`, same for `panel_driver_profiles`.
- **V2** the ticket's numbers, before and after: reviews `count(*)` and test count (expected 18 / 11);
  `count(*)` of rides in 30 days vs those with a real customer (188 / ~129); power users customer with and
  without test (6 / 3); receipts with a test user (5 of 5); `get_top_drivers` top 3 (demo driver, QA Auto,
  QA Moto before; none after); the "829 vs 828" home count — identify which count it is (users total vs real)
  and record it.
- **V4** segments: for each segment and audience, `cardinality(old)`, `cardinality(new)`,
  `cardinality(old EXCEPT new)` and whether every id in `old EXCEPT new` has `is_test` (must be true).
- **V5** whole migration inside `DO $probe$ BEGIN EXECUTE $mig$…$mig$; … RAISE EXCEPTION 'PROBE %', … END $probe$;`
  with the md5 of the migration text checked first (CLAUDE.md "Ensayar y aplicar"), printing A1–A4 equivalents
  on real data.

## Review areas

`schema` (migration, views, CI grants), `access` (two `security_invoker = false` views gain columns; RPC bodies;
`_panel_real_rides` privileges; no gate change), `money` (`admin.service.ts`, `/earnings`, `/wallet/receipts`,
`get_platform_earnings`; read-only, `platform_balance` untouched). Not `dispatch`: no dispatch function reads
`_panel_real_rides`.

## Release and rollback

1. Apply 00777 in prod (MCP, after V5), verify by object (V1 new md5s, columns present).
2. Then merge (the panel reads the new columns; without 00777 `/funnel`, `/rides?tests=hide` and the receipt
   sums fail with 42703). An old panel tab works with 00777 applied (same RPC shapes, appended columns).
3. No app or OTA impact: admin only. Deploy is the normal admin deploy.

Rollback: a migration 00777b that re-applies the old bodies (they are in the rehearsal scaffold, md5-checked)
and `DROP FUNCTION _panel_real_rides`. The view columns stay (harmless booleans; dropping them needs
`DROP VIEW` and re-grant). Panel rollback is a revert PR, after the SQL rollback only if the columns are dropped.

## Out of scope

`get_admin_wallet_stats` and every wallet balance (real money, including test accounts' wallets); `ReviewsReadOnly`
and driver review summaries in records; `admin_signup_code_stats` / `/code-performance`; `/live-map`; `/users`
counts; the `/reports` health strip; the app and web.

## Decisions for Eduardo

- **E1** A «Mostrar cuentas de prueba» switch on number pages? Default in this plan: no switch; numbers always
  exclude them and say so; lists show them marked.
- **E2** Lists: show test rows marked (this plan, as the ticket says) or hide them by default?
- **E3** `/wallet/receipts` sums: exclude test receipts (this plan)? If a test account paid with a real card the
  money is real.
- **E4** `/earnings` «Saldo de la plataforma» is the real platform wallet and includes commission from test
  rides; keep it as is with a note (this plan) or show it adjusted?
- **E5** Work queues (active and searching rides, incidents, tickets, drivers to review, vehicles) keep test
  accounts (this plan) so nothing waiting is hidden?
- **E6** A ride counts as test when its customer is (this plan, = `/launch-pulse`), or also when only its driver is?
- **E7** Leave the system accounts (`…0001`, `…0099`) as they are (this plan), or exclude them too, as
  `get_product_failures` (00663) does?
- **E8** Test accounts stop receiving segmented campaigns; is that wanted, or should QA have another way to see one?
