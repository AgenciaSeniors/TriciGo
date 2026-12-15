# TG-146 B: server pagination, ordering, filters and summaries in the admin panel

## Goal and scope

Make `/rides`, `/users`, `/drivers`, `/wallet/gifts`, `/wallet/receipts`,
`/settings/pricing` and both lists on `/wallet` query the complete authorized result set
before pagination. Show `1 a 20 de N` when an exact total is available. Keep rows and
navigation usable when totals or summaries fail or take too long.

This is a repository-only draft, dated 2026-12-14. No application code, migration,
production query, dependency installation or network operation belongs to this task.
Production table sizes, installed indexes, query plans and PostgREST settings are unknown.

Part A (PR #1527, branch `claude/tg146a-panel-tables`) is a prerequisite. The checkout this
draft was written on is `origin/master` and still has no `DataTable.pageSizes` forwarding
(`apps/admin/src/components/data/DataTable.tsx:85` and `:406`). Implementation starts from
master after #1527 merges; if it has not merged yet, the branch first merges
`origin/claude/tg146a-panel-tables`. Extend Part A's final files; do not recreate its layout changes.

## Coordinator decisions (2026-12-14)

Claude (coordinator) settled the open questions below before the plan review. They
override anything later in this plan that leaves them open.

Production facts, read-only on 2026-12-14: `rides` 599 rows, `users` 3,162,
`driver_profiles` 1,563, `ledger_transactions` 1,838, `wallet_transfers` 14,
`wallet_receipts` 5, `wallet_recharge_requests` 0, and `pricing_rules` exactly 20, which is
the audit's empty next page case. The `authenticator` role has no
`pgrst.db_aggregates_enabled` setting, so PostgREST aggregate functions are disabled.
`authenticated` has `statement_timeout=8s`.

1. **Receipt money sums, no migration.** Aggregates are off. One GET selects only
   `usd_charged,tc_credited` with the same search predicate, no embeds, `count: 'exact'` and a
   fixed `range(0, 999)`. PostgREST returns those rows and their count from the same statement,
   so they describe one snapshot. Sum them with decimal-safe arithmetic only when that
   response's own count is present, is at most 1,000 and equals the number of rows received.
   A missing count, a count above 1,000, a short or long response, an error or the 8-second
   deadline show «Total no disponible» for the two money cards. The separate HEAD count only
   feeds the receipt count card; it never proves that a sum is complete (a receipt inserted
   between two requests could otherwise make a subset look whole). A server aggregate RPC is
   a separate task only if receipts ever pass 1,000.
2. **Fare sort.** Keep `estimated_fare_cup` as the server sort key, as the header already
   declares, with the `rides.sort_estimated_fare` hint. No view change.
3. **Metadata deadline.** Abort counts and summaries after 8 seconds, matching the
   `authenticated` statement timeout, not 2 seconds: the panel is also used over slow links.
4. **One PR.** Deliver steps 2 to 6 as commits of a single PR, so the sensitive service files
   go through one code review. The step order stays as written.
5. **Performance.** With the table sizes above, exact counts and the unindexed orders are
   cheap today. The index risks stay recorded; no index migration belongs to this task.

Read `CLAUDE.md:63`, `:101`, `:3179`, `:3205`, `:3221`, `:3265`, `:3314`, `:3997`,
`:4993` and `:5662`, plus `docs/review/general.md`, `access.md` and `money.md`.
Services `admin.service.ts` and `panel-read.service.ts` touch access; admin wallet routes
and `admin.service.ts` touch money in `docs/review/areas.json`. `/rides` also touches
dispatch, so its checklist applies if implemented. Claude/coordinator reviews this draft
and obtains the opposite-model plan review before implementation. This task does not
run that review or create its artifacts outside this worktree.

Out of scope: design changes, CSV behavior or new export capabilities, routes outside
the seven above, money writes, fare computation, role/policy changes, deployment,
applying migrations and native/mobile changes. Preserve existing CSV actions and their
current loaded-row scope; do not expand them into full-dataset exports.

## Repository investigation

References below describe the inspected checkout, not a claim about deployed definitions.
All eight current row queries use ordinary `select` without `count`; none returns a total.

### Page-to-service map and current client work

| Route | Current request and database query | Work incorrectly limited to a page, or pagination gap |
| --- | --- | --- |
| `/rides` | `apps/admin/src/app/rides/page.tsx:103` calls `panelReadService.getRides(filters, page, 20)` at `:117`. `packages/api/src/services/panel-read.service.ts:302` reads `panel_rides`, `select('*')`, `order('created_at', { ascending: false })`, inclusive `range(page * size, page * size + size - 1)`. `_search.ts:73` applies status, service, ride mode, payment method, Havana dates, code/address search and city. | `page.tsx:133` sorts only received rows. Sort keys are status (`:232`), estimated fare (`:268`) and creation date (`:301`). `:492` uses `rows.length === 20` for Next and `:497` ignores the selected size. No client monetary total. |
| `/users` | `apps/admin/src/app/users/page.tsx:60` calls `adminService.getUsers(page, 20, filters)` at `:71`. `packages/api/src/services/admin.service.ts:564` reads `users`, `select('*')`, creation descending, inclusive range (`:579`). Role, escaped name/phone search, Havana dates and active state are already server filters (`:585`). | `page.tsx:87` sorts only received rows, by name (`:156`) or creation date (`:200`). Footer at `:326` has no total and handler at `:331` drops size. There is no Fare column on this page; the audit's fare case belongs to rides. Do not invent one for users. |
| `/drivers` | `apps/admin/src/app/drivers/page.tsx:124` calls `panelReadService.getDrivers(page, 20, filters)` at `:140`. `panel-read.service.ts:320` reads flat `panel_driver_profiles`, creation descending and inclusive range. `:329` applies status, phone/name/plate search, minimum rating, city/province, vehicle, connection, completed-trip and registration filters. | `page.tsx:155` invokes `useSortableTable`, which sorts locally (`apps/admin/src/hooks/useSortableTable.ts:15`). Headers at `page.tsx:355`, `:363`, `:371` sort status, rating and creation date. `:161`/`:162` count under-review and online drivers on this page only. Custom footer at `:515` has no total; Next is `length === 20` at `:158`. |
| `/wallet/gifts` | `apps/admin/src/app/wallet/gifts/page.tsx:52` calls `adminService.listGifts(20, page * 20)`. `admin.service.ts:2183` reads `wallet_transfers`, explicitly embeds sender/recipient `users` via their named FKs, orders creation descending and ranges by offset. Separate `getGiftStats()` at `:2202` calls `get_gift_stats`; frozen sender enrichment is best effort (`page.tsx:60`). | `page.tsx:77` filters gift/reversed tabs and sorts creation locally. `:314` guesses Next from the unfiltered page. An empty filtered page can hide the shared footer. Cards at `:273` already use a global RPC, not page reductions: retain that correction. Their initial zeros at `:42` can misrepresent an unavailable summary. |
| `/wallet/receipts` | `apps/admin/src/app/wallet/receipts/page.tsx:68` calls `adminService.getRecentReceipts(page, 50, search)`. `admin.service.ts:2350` reads `wallet_receipts`, explicitly embeds `user:users!wallet_receipts_user_id_fkey(...)`, orders creation descending and ranges; `:2365` searches receipt number or legacy `stripe_payment_intent_id`. | `page.tsx:96` reduces USD and TriciCoin and counts PDFs/emails from loaded rows. Four cards at `:129` show count, USD, TriciCoin and PDFs. There are no status tabs in this checkout; preserve the search form rather than adding speculative tabs. `:267` renders both navigation buttons only when the page has exactly 50 rows, so Previous disappears on a short last page. |
| `/settings/pricing` | `apps/admin/src/app/settings/pricing/page.tsx:176` calls `adminService.getPricingRules(page, 20)`. `admin.service.ts:803` reads `pricing_rules`, `select('*')`, `order('service_type')`, inclusive range. Zone names are separately loaded at `page.tsx:173`. | `page.tsx:194` filters service type locally. `:318` assumes another page whenever 20 rows arrive, including exactly 20 rules in the database. No sort controls or client sums currently exist; retain service type ascending as the server order. |
| `/wallet` | `apps/admin/src/app/wallet/page.tsx:113` calls `getPendingRecharges(page, 20)` or `getAdminTransactions(page, 20)`. `admin.service.ts:1681` reads `wallet_recharge_requests` with requester `users!wallet_recharge_requests_user_id_fkey!inner(full_name)`, pending status, creation descending and inclusive range. `:736` reads `ledger_transactions` with `ledger_entries(amount)`, creation descending and inclusive range. | `page.tsx:135` sorts received rows; recharge amount/date are sortable (`:223`, `:231`), ledger date is sortable (`:280`). Both footers (`:387`, `:422`) guess Next and ignore size. Ledger has no filters. Circulation is already a global `get_admin_wallet_stats` RPC (`:102`). Ledger row amount is a presentation reduction of positive entry legs in the service (`admin.service.ts:754`), not a table column. |

### Shared components and state

- `DataTable.tsx:32` defines `{ columnId, direction }`; `:82` accepts controlled sort;
  `:139` maps the declared `sortKey` to the callback. It does not query or sort rows itself.
  `:86` accepts controlled pagination. Keep the original server order in `rows`.
- `DataTablePagination.tsx:5` already accepts zero-based `page`, `pageSize`, optional
  numeric `total` and fallback `hasMore`; `:38` prefers the total. `:61` emits both size
  and `page: 0`. Consumers must retain both values. `:24` defaults to sizes that omit 20.
  Use the Part A `pageSizes` path with `[20, 50, 100]`, defaulting to 20 except receipts (50).
- `DataTable.tsx:406` currently hides pagination for zero rows. Render it also when
  `page > 0`, so an empty page after deletions/filter changes still offers Previous.
  For an empty first page, show the localized empty summary without inventing `1 a 0`.
- `DataTablePagination.tsx:33` currently calculates an end offset from size/total,
  rather than actual row count; `:41` hardcodes Spanish. Extend its input with optional
  `rowCount`, and localize its summary, size label and accessible button labels. Retain
  compatible defaults for unrelated consumers. For known totals use
  `min(page * pageSize + rowCount, total)`; an empty result displays `Sin resultados`.
- `FilterBar.tsx:9` accepts optional tab counts, `:19` controlled tab/search callbacks
  and additional filter children. Supply metadata counts; do not derive counts from
  `rows`. It owns no database pagination or ordering.
- Drivers, receipts and pricing use custom tables. Reuse `DataTablePagination` below
  them without converting their table/card layouts. Drivers keeps `SortableHeader`
  (`apps/admin/src/components/ui/SortableHeader.tsx:4`) with a server-sort callback and
  stops using the local sorting hook on this route. Leave that hook's other consumers alone.
- `apps/admin/src/hooks/useUrlFilter.ts:3` reads allowed deep-link parameters once after
  mount. Rides currently supports `status` and `day=today` (`page.tsx:79`), drivers
  `status` and `connection` (`page.tsx:104`). Preserve these links and stale-response guards.

### RLS, view gates, embedded relations and roles

The actual panel roles are `admin`, `super_admin`, `marketing`, `operator`
(`packages/utils/src/adminPanelAccess.ts:16`); the initial enum is in
`supabase/migrations/00001_initial_schema.sql:15`, extended by
`00641_marketing_role_enum.sql:10` and `00667_operator_role_enum.sql:9`.
No separate support or finance role was found. Do not create roles or map these job titles
to invented database privileges. `is_admin()` includes only admin/super_admin in its last
recorded replacement (`00592_is_admin_anon_safe.sql:33`, especially `:45`).

| Read surface | Recorded authorization and latest relevant changes | Consequence for counts/order |
| --- | --- | --- |
| `panel_rides`, `panel_driver_profiles` | Last full definitions: `00663_marketing_wider_view.sql:46` and `:77`. Both use `security_barrier = true, security_invoker = false`; column projections omit sensitive fields, and the WHERE gate admits admin/marketing. Last gate patch: `00668_operator_role_base.sql:193`, `:195`, `:224`, `:231`, adding operator while preserving options. SELECT-only grants/revokes: `00663:163` and `:170`. | These are owner-executed views, not invoker views. Exact counts follow their explicit gate and projection, not base-table RLS. Marketing can intentionally see panel rows that raw rides/driver RLS hides. Count the same view as rows; never replace it with raw tables or a definer count RPC. Driver name/phone/vehicle fields are flat view columns (`00663:85`), so order/filter them there rather than embedding raw users/vehicles. |
| `users` | RLS enabled at `00001_initial_schema.sql:515`; `users_select_own` at `:540` allows own row or admin. Marketing SELECT is added dynamically by `00642_marketing_role_permissions.sql:215`, `:223`, `:241`; operator SELECT by `00668_operator_role_base.sql:163`, `:175`. | All four panel roles intentionally read the list. Other authenticated users keep their own-row scope. Name ordering and exact counts use this same relation/client. |
| `wallet_transfers`, `wallet_receipts` | Own-party transfer SELECT policies: `00009_user_levels_p2p.sql:31`. Own receipt SELECT: `00235_wallet_v2_receipts.sql:66`. Last admin read policies replace ALL policies in `00627_admin_money_through_rpcs.sql:59` and `:64`. Operator reads added for both by `00668_operator_role_base.sql:165`. | Admin/super_admin see all; operator has server read access even though the panel denies `/wallet/gifts`. Marketing has no full money-list policy. A non-panel user may see their own rows; a count must remain equally restricted. Do not open gifts to the operator just because RLS permits reads. |
| `wallet_recharge_requests` | `00008_wallet_recharge_requests.sql:17`, `:23` provides own/admin SELECT. `00627_admin_money_through_rpcs.sql:54` removes admin ALL; `:71` retains narrowly scoped rejection UPDATE. `00668_operator_role_base.sql:166` adds operator SELECT. | Count the pending parent list with the same requester `!inner` relationship as the row query. A count on only the parent would disagree if the embedded requester were hidden. No new write path. |
| `ledger_transactions`, `ledger_entries` | RLS enabled at `00001_initial_schema.sql:524`. `lt_select` (`:576`) is creator/admin; `le_select` (`:577`) is own-wallet/admin. `00627_admin_money_through_rpcs.sql:77` revokes raw money writes and keeps reads. `00668_operator_role_base.sql:165` adds SELECT on both to operator. | Count parent transactions, not embedded entry legs. Keep the left embed for row amounts. Parent and child visibility are separate; never infer missing legs as authorization to fetch via a privileged client. |
| `pricing_rules` | `00001_initial_schema.sql:522`, `:569`: SELECT allows active rules or admin. `00292_platform_config_super_admin_tier.sql:85` removes admin ALL, preserves SELECT (`:97`), and restricts writes to super_admin. | Admin/super_admin counts include inactive rules. Other callers can count active rules only. Marketing/operator do not open settings through panel routing; do not widen their policies. |

Route rules are a separate boundary: `adminPanelAccess.ts:138` admits admin/super_admin,
marketing's list includes rides/drivers/users (`:33`), operator's includes wallet (`:72`)
but excludes gifts (`:87`), and settings is not in either restricted role's allowlist.
Receipts inherits operator's `/wallet` access. Preserve all existing capability checks.

Use only the injected authenticated shared panel client (`CLAUDE.md:3221`), never a service
key. `count: 'exact'` on a SELECT neither bypasses RLS nor expands a gated view. This is a
design property, not executed production evidence. Same client, relation, filters and
join semantics must be shared by row and count builders. Unprivileged direct queries
must never reveal a bigger total than their authorized SELECT could return.

Sender/recipient and receipt-user embeds use explicit named FKs (`admin.service.ts:2190`,
`:2361`). They are left embeds and may be null under users RLS; their absence must not drop
parents or crash rendering. No embedded field is currently a sortable column. Keep new
sort allowlists on parent/flat-view columns; ordering inside an embedded relation does
not order parents. Recharges intentionally uses `!inner`, and count must reproduce it.
Do not add raw `vehicles` joins to the driver list: the gated view already supplies them.

### Existing sums, aggregate limits and the migration boundary

1. **Row counts and conditional counts:** `select(..., { count: 'exact', head: true })`
   is sufficient. Use a fresh unpaged builder with the same filters. A HEAD request returns
   a count, not rows or monetary sums. Count does not become zero when unavailable.
2. **Gift cards:** `get_gift_stats` has a single recorded definition in
   `00346_gift_stats_rpc.sql:10`. It is SECURITY DEFINER, sets search_path (`:14`), checks
   admin/super_admin (`:20`), revokes PUBLIC/anon EXECUTE and grants authenticated (`:38`).
   It returns global original-gift count, reversed-original count, active volume, seven-day
   count and distinct senders (`:25`). It accepts no filters. Retain it for global cards,
   mark their scope as all gifts, and request gift-tab counts separately. Its `reversed`
   metric is not the count of the reversed tab, which also includes reversal rows.
3. **Wallet circulation:** `get_admin_wallet_stats` last full replacement is
   `00349_gate_sensitive_data_rpcs.sql:53`, with later gate patches in
   `00642_marketing_role_permissions.sql:306`, `:325` and
   `00668_operator_role_base.sql:267`, `:288`. The resulting gate includes admin,
   marketing and operator; do not copy the obsolete admin-only condition. It sets
   search_path and aggregates wallet circulation, not filtered ledger transaction
   magnitudes. Keep the circulation card global and independent of ledger filters.
4. **Receipt cards:** no existing migration defines a receipt aggregate RPC/view for
   filtered USD or TriciCoin sums. `wallet_receipts` stores both as numeric(10,2)
   (`00235_wallet_v2_receipts.sql:23`, `:26`). Exact HEAD counts can supply receipt count
   and count with a PDF; add the search predicate to each. Keep unused email counts out
   of the implementation unless a retained UI actually displays them.
5. **Receipt sums (decision 1):** PostgREST aggregates are disabled in production, so no
   `.sum()` select. One GET of `usd_charged,tc_credited` with the identical search predicate,
   no embeds, `count: 'exact'` and `range(0, 999)`; sum with decimal-safe arithmetic (the
   columns are numeric(10,2)) only when that same response's count is present, at most 1,000
   and equal to the rows received. `supabase/config.toml:18` caps responses at 1,000 rows
   locally, which is why the bound is 1,000.
6. **Fallback:** a missing count, more than 1,000 matches, a row count different from the
   response's own count, an error or the deadline make the two money cards show «Total no
   disponible», while rows, the HEAD count and the PDF count continue independently. Never
   substitute page sums, zero, or a sum validated against a count from another request.
7. **Ledger amounts:** retain the existing per-row positive-credit-leg reduction
   (`admin.service.ts:758`), including multi-leg transactions. Summing every signed entry
   would yield zero for balanced bookkeeping. The UI currently has no global ledger
   amount card or amount sort: do not add either. Server sorting by this computed gross
   amount would require a separately evaluated aggregate relation/RPC. Counts must remain
   counts of transactions, regardless of the number of entry legs.

### Index evidence and performance assumptions

Search all migration `CREATE INDEX` statements, including multiline statements, inline
PRIMARY KEY/UNIQUE constraints, subsequent drops and name collisions. The entries below
are candidate support found in source, not an assertion that the planner uses them.
Security barriers, joins, predicate selectivity and offsets can change the plan. An exact
count can scan all matching rows even when the page has only 20 rows.

| Relation / chosen order and filters | Existing candidate support | Unindexed or uncertain work to record as a risk |
| --- | --- | --- |
| `panel_rides` over `rides`: creation, status, estimated-fare sort; existing filters | UUID PK at `00001_initial_schema.sql:226` supports code-prefix range. `idx_rides_customer_status` and `idx_rides_driver_status` at `00065_performance_indexes.sql:2`/`:3` start with customer/driver, useful only when those leading fields are constrained. City index: `00067_multi_city_architecture.sql:40`. Cargo partial composite: `00326_phase_b_delivery_hardening.sql:204`. | No general creation-date, estimated-fare, status-only, service-type, payment-method or address-substring index found. Customer/driver composites do not provide global creation order. Cargo index cannot cover passenger lists. `00065:4` tries to create `idx_rides_searching` on status/date, but `00001:258` already creates the same name as a GiST pickup-location index; IF NOT EXISTS is not proof of date-order support. `00239_rides_drop_duplicate_indexes.sql:34` drops the older customer/driver duplicates, not the `_status` indexes. |
| `panel_driver_profiles`: creation/status/rating sort; current driver filters | Driver UUID PK and UNIQUE user_id (`00001:63`/`:64`) and users PK (`:37`) support joins. City index `00067:41`; online-only heartbeat index `00081_driver_heartbeat.sql:8`; vehicle FK index `00201_add_missing_fk_indexes.sql:38`. | No general creation/status/rating/province/completed-trip index or name/phone/plate substring index found. Heartbeat partial index only covers an online predicate, not all active/inactive-seven-day queries. `00065:7` tries to redefine the preexisting online index name from `00001:81`; do not assume the status-leading variant exists. Latest vehicle selection is a lateral query (`00663:90`); the active-vehicle UNIQUE driver index at `00745_multi_vehicle_drivers.sql:304` helps lookup but not global list ordering. |
| `users`: creation/name sort; role, active, dates, name/phone search | UUID PK `00001:37`; city index `00129_users_city_id.sql:12` and signup-code partial index `00619_signup_acquisition_codes.sql:91` are unrelated to these filters. | No creation/name/role/active or substring-search index found. PK is only a deterministic tie-breaker; it does not make name/date sorting indexed. |
| `wallet_transfers`: creation sort; gift/reversal predicates | PK `00009_user_levels_p2p.sql:18`; sender and recipient indexes `:27`/`:28`; users PK supports embeds. | No global creation/kind/reversed_at index found. Sender/recipient indexes do not supply the unfiltered order or tab predicates. |
| `wallet_receipts`: creation sort; receipt/payment-ID substring search and PDF presence | PK and UNIQUE payment_intent_id/receipt_no `00235_wallet_v2_receipts.sql:18`/`:20`/`:21`; user-plus-created index `:44`; payment-intent index `:47`. | User-leading index does not provide global date order. UNIQUE receipt number does not cover `%term%` ILIKE. No global creation/PDF or substring index found; sums must read matching rows. |
| `pricing_rules`: service_type ascending; service_type filter | PK `00001:148`; city index `00067:43`. | No service_type index found for the selected order/filter. |
| `wallet_recharge_requests`: creation/amount sort; pending status | PK `00008_wallet_recharge_requests.sql:7`; user FK index `00201:46`; users PK supports inner embed. | No creation/amount/status index found. User FK does not satisfy pending-first list access. |
| `ledger_transactions`: creation sort; type, transaction status, dates, reference filters | Transaction PK `00001:182` supports exact transaction identity; entry transaction FK index `:204` supports amount embed. Entry account/date index `:203` helps account-specific entry reads. | No transaction creation/type/status/reference_id index found. Entry indexes cannot satisfy parent creation order or a parent count. |

Start with bounded row lookahead, abortable metadata and no automatic count retry loop.
Keep optional counts/summaries off the row-loading critical path; do not claim indexes
or acceptable latency without a representative non-production EXPLAIN/performance check.
Index additions would be separate migrations requiring numbers/rehearsals and approval;
this plan's no-migration implementation accepts their documented performance risk.

## Decisions and acceptance criteria

### One state model and one service result

Choose **page-local React state**, managed by a shared admin hook, for page, pageSize,
sort and filters. The current screens already use this model; extending it avoids a
new router/Suspense/history synchronization layer across seven routes. Preserve existing
one-time URL filter inputs from home/bell, but do not persist table interactions to the
URL. Refreshing or navigating away resets to the defaults; this is an explicit tradeoff.

Use `PanelListState<Filters, SortKey>` with zero-based page, permitted size, allowlisted
sort direction/key, and typed route filters. A single state transition resets page to 0
when filters, committed search, sort or size changes. Retain current debounce/submit
semantics. Normalize invalid size/page/sort inputs in services too. Keep Havana day
boundaries via `havanaDayRangeUtc` and current phone/code escaping in `_search.ts:25`, `:73`.

Add a shared API `PanelPageResult<Row>` interface with `rows: Row[]`,
`total: number | null`, and `hasMore: boolean`. `null` means unknown, never zero.
All new paged service methods return it. Keep legacy array-returning methods compatible:
`adminService.getUsers` is also used by notifications (`apps/admin/src/app/notifications/page.tsx:145`),
and raw `adminService.getRides` by home/live map (`apps/admin/src/app/page.tsx:59`,
`apps/admin/src/app/live-map/page.tsx:176`). Do not change those routes or their return contracts.

Expose additive `getRidesPage`/`getRidesTotal` and `getDriversPage`/`getDriversTotal` on
`panelReadService`, with corresponding `getUsersPage`, `getGiftsPage`, `getReceiptsPage`,
`getPricingRulesPage`, `getPendingRechargesPage`, `getAdminTransactionsPage` and their
`...Total` methods on `adminService`. Share private builders for each row/count predicate
pair, including the recharge inner embed. No new privileged read endpoint is needed.

Rows and metadata load progressively:

1. A page method fetches no count, using stable server order then inclusive
   `.range(from, from + pageSize)` to request one extra row. For page 1, size 20 that
   is `[20, 40]`, not the old `[20, 39]`. Return at most 20 rows and derive `hasMore`
   from the 21st row. This is bounded lookahead, not local dataset pagination.
2. The shared hook concurrently starts the separate unpaged exact HEAD total method.
   Page methods immediately return `total: null`; the hook merges a successful total
   into its `PanelPageResult` state. Row rendering never awaits this request. Count
   can arrive before or after rows; both orders must preserve the same query's result.
3. Give metadata an 8-second abort deadline (decision 3); failures,
   malformed/missing counts and aborts yield `null`. Do not fail the row query or retry
   indefinitely. Abort/ignore obsolete metadata, and ignore row responses using the
   existing request guard pattern. Clear old totals on filter/size/refresh/role changes.
4. Pass `total ?? undefined` and `hasMore` to the shared footer. Next follows the lookahead
   only: it comes with the rows, so it is never older than them. The total feeds the label.
   When the total contradicts the rows (`hasMore` with `page * size + displayedRows >= total`,
   or no `hasMore` with `page * size + displayedRows < total`), drop it to unknown and
   request the count for that same query once more; never let a stale total disable Next.
   Previous
   depends only on `page > 0`, including zero/short last pages. Send both `next.page`
   and `next.pageSize` back into state. Keep the footer while an empty nonfirst page loads.
5. After approved mutations, refetch rows plus relevant metadata/global cards. If a
   deleted last row leaves an out-of-range page, move back to the last known valid
   page once, or one page back when total is unknown. No repeated fetch/reset loop.
   Offset pagination is not a snapshot: inserts/deletes between requests can move rows;
   deterministic tie-breakers handle equal keys, not concurrent dataset changes.

### Server order/filter and summary contracts

| List | Allowed server order and default | Filter/count/summary behavior |
| --- | --- | --- |
| Rides | `created_at` descending default, `status`, `estimated_fare_cup`, asc/desc. Append `id` ascending as unique tie-breaker and use nulls last. | Reuse existing server filters unchanged; no local sort. Fare ordering uses the currently declared estimated-fare key. The renderer may show final fare (`page.tsx:239`); provide an i18n sort hint explicitly saying estimated fare, and settle the final-versus-estimated product question below before implementation. |
| Users | `created_at` descending default, `full_name`; append id. | Preserve role/search/date/active filters on both queries. No Fare or monetary total. |
| Drivers | `created_at` descending default, `status`, `rating_avg`; append id. | Preserve all existing filters. Get pending and online subtitle counts via independent HEAD queries over the same view and full active filter set, additionally intersected with `status=under_review` or online-plus-recent-heartbeat. An approved-only filter thus has zero under-review matches. Counts describe all matching rows, never the current page. Capture one time cutoff per request group for rows/counts. |
| Gifts | `created_at` descending default, asc/desc; append id. | Move existing predicates unchanged to the server: gift = kind gift AND reversed_at null; reversed = reversed_at not null OR kind gift_reversal. All tab retains the current transfer relation scope. Tab counts omit their own active-tab predicate, applying each tab predicate independently. Retain the global `get_gift_stats` cards with explicit global scope and unknown values on failure. |
| Receipts | `created_at` descending default, id tie-breaker. No new sort control required. | Keep submitted receipt/payment-ID search, properly escape LIKE and PostgREST boolean syntax using existing helpers. Count all search matches and search matches with PDF via HEAD. Monetary sums follow decision 1 (bounded fetch of the two amount columns, up to 1,000 matches). No local sum cards disguised as global values. |
| Pricing | `service_type` ascending, then id ascending. | Service-type filter runs before range; row/count queries share it. Exactly 20 rules yields 20 displayed rows and `hasMore=false` even if count fails. No added price-field sorting or editing behavior. |
| Pending recharges | `created_at` descending default, `amount`; append id. | Keep pending predicate and exact requester inner embed on rows/count. Preserve approval/rejection operations and capabilities. |
| Ledger | `created_at` descending default, asc/desc, then id. | Add server filters for enum type, transaction status, Havana from/to dates and exact reference UUID. Empty filters mean all authorized transactions. Invalid reference input shows localized validation without sending an invalid UUID query. No substring search across private metadata, no computed amount order. Preserve positive-credit-leg row amount. |

All sort keys map through a route allowlist, never directly from arbitrary column strings.
Never sort the received page again. Names use database collation, which may differ from
JavaScript `localeCompare`; define test fixtures with an unambiguous order.

### Localized visible and accessible text

Add matching keys to `packages/i18n/src/locales/{es,en,pt}/admin.json`. Reuse existing
keys for transaction type/status labels where available. Spanish uses neutral Cuban
tuteo; no em dash or standalone hyphen as punctuation in new text.

| Proposed key | es | en | pt |
| --- | --- | --- | --- |
| `table.range_total` | `{{from}} a {{to}} de {{total}}` | `{{from}} to {{to}} of {{total}}` | `{{from}} a {{to}} de {{total}}` |
| `table.range_unknown` | `{{from}} a {{to}}` | `{{from}} to {{to}}` | `{{from}} a {{to}}` |
| `table.no_results` | `Sin resultados` | `No results` | `Sem resultados` |
| `table.per_page` | `Por página` | `Per page` | `Por página` |
| `table.previous_page` | `Página anterior` | `Previous page` | `Página anterior` |
| `table.next_page` | `Página siguiente` | `Next page` | `Próxima página` |
| `table.total_unavailable` | `Total no disponible` | `Total unavailable` | `Total indisponível` |
| `gifts.summary_all` | `Todos los regalos` | `All gifts` | `Todos os presentes` |
| `rides.sort_estimated_fare` | `Ordenar por tarifa estimada` | `Sort by estimated fare` | `Ordenar por tarifa estimada` |
| `wallet_admin.filter_type` | `Tipo de movimiento` | `Transaction type` | `Tipo de movimento` |
| `wallet_admin.filter_status` | `Estado del movimiento` | `Transaction status` | `Estado do movimento` |
| `wallet_admin.filter_from` | `Desde` | `From` | `Desde` |
| `wallet_admin.filter_to` | `Hasta` | `To` | `Até` |
| `wallet_admin.filter_reference` | `Referencia` | `Reference` | `Referência` |
| `wallet_admin.invalid_reference` | `Introduce una referencia válida` | `Enter a valid reference` | `Insira uma referência válida` |

Unknown metadata displays the localized unavailable text (or the established unavailable
value with that accessible label); it must not look like a real zero. Known empty lists
use zero results. Do not expose database feature flags, raw PostgREST errors or migration
instructions in the product flow.

### Observable acceptance

- Changing size actually changes the backend range and displayed row budget on every list.
- Sorting rides by estimated fare with more rows than a page retrieves the global sorted
  page; users/name and drivers/rating behave similarly. Ties remain deterministic.
- Each supported filter runs on the server before limit/offset, including gift tabs and
  pricing service type. Clearing/changing a filter or sort returns to page 0.
- Normal results show `1 a 20 de N`; a partial last page shows its actual end. Empty first
  page shows `Sin resultados`. Previous is available on short or empty nonfirst pages.
- Exactly 20 pricing rules cannot navigate to an empty next page, with and without count.
- Driver subtitle and gift-tab counts cover their documented complete scopes. Global
  gift/circulation cards are independent of the current page and clearly scoped.
- Receipt count/PDF count cover all search matches. Receipt money totals cover all matches
  up to 1,000; above that, or when the sum fetch fails, the cards say the total is unavailable.
- Slow/failed count or summary never hides rows, blocks row rendering or disables valid
  Previous/Next navigation. Stale responses cannot overwrite a newer query's totals.
- Reads retain existing role/row boundaries, named FKs, money actions and legacy service
  contracts. No new migration is required for the core row/count work.

## Files to change during implementation

Only this plan is created now. Proposed implementation files, after plan approval:

| File | Purpose |
| --- | --- |
| `packages/api/src/pagination.ts` (new) | Common `PanelPageResult` and pure page-option/lookahead utilities; database builders and authorization-sensitive metadata reads stay in their already classified service files. |
| `packages/api/src/services/panel-read.service.ts` | Add gated-view paged reads/counts and driver summary counts; retain legacy array methods. |
| `packages/api/src/services/admin.service.ts` | Add six admin paged reads/counts, gift tab predicates, receipt summaries and ledger filters; retain legacy methods and money writes. |
| `packages/api/src/services/_search.ts` | Reuse escaping/day boundaries; extend only if shared safe receipt search needs it. |
| `packages/api/src/index.ts` | Export shared result/options types from the existing package root; `@tricigo/api/services/admin` already maps directly to `admin.service.ts` (`packages/api/package.json:21`), so no new barrel or package export is needed. |
| `apps/admin/src/hooks/usePanelList.ts` (new) | Shared page-local state/transitions and progressive rows/metadata with cancellation and stale-result guards. |
| `apps/admin/src/components/data/DataTable.tsx` | Forward optional row count/size data and estimated-fare sort hint; preserve footer on empty nonfirst pages and Part A behavior. |
| `apps/admin/src/components/data/DataTablePagination.tsx` | Actual range end, known/unknown/empty summaries, localized labels and reliable controls; compatible optional inputs. |
| `apps/admin/src/app/rides/page.tsx`, `users/page.tsx`, `drivers/page.tsx` | Consume server order/count/state; remove local list sorting and driver page-only subtitle counts. |
| `apps/admin/src/app/wallet/gifts/page.tsx`, `wallet/receipts/page.tsx`, `wallet/page.tsx` | Server tabs/search/counts, honest summary scope/fallback, ledger filters and durable shared footers. |
| `apps/admin/src/app/settings/pricing/page.tsx` | Server service-type filter and exact-boundary pagination. |
| `packages/i18n/src/locales/es/admin.json`, `en/admin.json`, `pt/admin.json` | All added visible and accessible copy. |
| `packages/api/src/services/__tests__/panelPaging.test.ts` (new), `panel-read.test.ts`, `admin.test.ts` | Query contracts, metadata fallback and legacy regression coverage. |
| `packages/api/src/services/__tests__/helpers/mockSupabase.ts` | Only if needed for independent count responses and abortable chains; preserve existing queued-result behavior. |
| `apps/admin/src/screens/__tests__/panelPaging.screen.test.tsx` (new) | Rides/users/drivers/pricing regressions through real services and fake HTTP backend. |
| `apps/admin/src/screens/__tests__/walletPaging.screen.test.tsx` (new) | Gifts/receipts/recharges/ledger regressions and summary failure cases. |

`FilterBar.tsx`, `useSortableTable.ts`, `useUrlFilter.ts`, `adminPanelAccess.ts`, migrations
and screen-test infrastructure are investigated dependencies, not planned edits. Bind
their existing APIs or use fixture helpers local to the new screen tests. Resolve exact
barrel paths against Part A/current checkout before editing.

## Implementation steps and delivery order

Deliver **one PR** (decision 4); steps 2 to 6 are its commits, in this order. Every step
includes a failing regression first. No
step ships a displayed sort/filter that still operates only on the loaded page.

1. **Prerequisites.** Recheck Part A interfaces after #1527 (or merge its branch). The fare
   and receipt-sum decisions are settled above. Obtain the opposite-model plan review. Do not
   implement a new migration or settings change.
2. **PR 1, shared contracts and rides.** Add service query-contract cases plus the >20-row
   fare-order, page-size, exact-total and slow-count screen cases. Implement the common
   result, progressive hook, lookahead and compatible shared footer behavior; wire rides
   end to end. Existing consumers remain on old contracts until their own steps.
3. **PR 1, users and drivers.** Add global name/rating sort and filtered subtitle-count
   cases; wire their additive methods and page state. Preserve home/bell URL filter cases
   and legacy service tests. Run the targeted PR 1 checks before handing off for review.
4. **PR 2, pricing.** Add exactly-20, count-failed and service-type-on-a-later-page cases.
   Implement server filter and shared footer under the existing layout.
5. **PR 2, gifts and receipts.** Add later-page gift/reversal matches, short-last-page
   Previous, tab counts, global gift stats and receipt sums/counts cases. Move predicates
   to server; keep global RPC cards; implement the bounded receipt sum of decision 1 with its
   unavailable fallback. No browser full-table reductions.
6. **PR 2, wallet.** Add filtered ledger type/status/Havana-range/reference cases and
   recharge amount order/size cases. Implement the server filters and pagination without
   changing approvals, rejection rules, ledger sign semantics or circulation scope.
7. **Each PR, finish.** Add all locale keys, verify targeted API/screen/type checks and
   record red/green evidence. The coordinator runs broader lint/types/tests/i18n and area
   reviews outside this task; code cross-review follows before opening/updating the PR.
   An approval of PR 1 does not cover PR 2's later changes to sensitive service files.

## Tests

No tests are written or executed for this documentation-only task. Suggested tests below
belong to implementation and must fail without the corresponding behavior change.

### Service tests

Use the current query-chain patterns (`panel-read.test.ts:12`, `admin.test.ts:1`) while
keeping independent row and metadata responses. Assert actual operations, not just that
methods were called:

- Every new page method: page 0/1, sizes 20/50, stable primary order and id tie-breaker,
  correct view/table/embeds, `.range(from, from + size)`, sentinel trimming and `hasMore`.
  For page 1 size 20 assert `[20, 40]`; 20 returned rows without a sentinel means false.
- Every paired total: `.select(..., { count: 'exact', head: true })`, no range/order,
  all identical filter predicates, recharge inner join preserved, parent transaction count.
  Validate `count=0`, null/malformed count, permission/network error and abort => unknown.
- Snapshot driver connection time once for rows/subtitle totals; preserve completed-trip
  counter, Havana inclusive end-day conversion, escaped phone/address/code search.
- Gifts: exact AND/OR predicates for each tab; reversed-tab count includes reversal rows
  while global RPC reversed metric retains its original definition. Zero is a valid count.
- Receipts: safe search with `%`, `_`, comma, quote and parentheses; the sum fetch
  selects only `usd_charged,tc_credited` with the same predicate, no embeds, `count: 'exact'`
  and `range(0, 999)`; the sum is shown only when that response's count is at most 1,000 and
  equals its rows; a receipt inserted between the HEAD count and the sum fetch (also at the
  1,000 boundary) yields either the full sum of the fetched snapshot or unavailable, never a
  subset accepted because its size matches the older HEAD count; decimal results and
  empty-set semantics; a failed sum fetch does not erase a successful row/count.
- Paging: a total that contradicts the lookahead (an insert between the count and the page)
  keeps Next enabled when the 21st row arrived, drops the total to unknown and asks for it once
  more.
- Ledger: type/status/date/reference predicates and validation, multi-leg positive-credit
  amount retained, no `.order('amount')` against a nonexistent transaction column.
- Legacy array methods keep their old return shapes and ranges; no accidental count
  requests are added to home/live-map/notification lookup contracts.

### Screen tests through `installFakeSupabase`

Follow `apps/admin/src/screens/__tests__/panelHome.screen.test.tsx:9`, `:60`:
real service and Supabase client, fake `/rest/v1/...` and RPC HTTP responses, mocked
Next navigation and panel providers only. `packages/screen-test/src/fakeSupabase.ts:26`
exposes method, path and headers. Use `json` with `Content-Range` for known totals and
bodyless `new Response(null, ...)` for HEAD. The fixture must inspect and apply requested
filters/order/offset/limit (including the extra row), rather than always returning a
pre-sorted page. It must reject missing/wrong ordering or predicates so local sorting
cannot make the test pass. Assert `Prefer: count=exact`, HEAD and order/range query params.
Keep response helpers local to the test files; no network and no real personal data.

| Case | Fixture and observable regression |
| --- | --- |
| Global fare sort and total | At least 41 rides, largest/smallest estimates outside the original first 20, unique amounts, some equal estimates for id ties. Click fare sort, assert backend estimate order, correct global first/second page and `1 a 20 de 41`. Separate final/estimate-mismatch case makes chosen semantics explicit. |
| Page size | Change 20 to 50 from a nonfirst page; assert offset 0, limit 51, 50 rendered rows and the correct summary. Parameterize the other lists, including receipts' default 50. |
| Exactly 20 rules | Return exactly 20 matching rules plus count 20; Next disabled. Repeat with HEAD failure and no 21st row: still disabled, rows remain. Add zero and 21-rule controls. |
| Previous on last page | Gifts with 21 matches and receipts with 51 matches: move to the short final page, assert Previous visible/enabled and returns to page 0. Include empty nonfirst page after data removal. |
| Server filters | Gift match exists only beyond the initial raw page; select gift/reversed and see it on page 0. Pricing service-type match initially lies outside its first page. Assert queries and complete counts, not local empty results. |
| Driver subtitles | At least 25 under-review drivers with active filters, with only 20 loaded; subtitle uses 25. Include stale-heartbeat online rows and different filters to prove the same signal definition and count intersection. |
| Global cards | Gift RPC values deliberately exceed the loaded page; stay unchanged across page/tab changes, accurately labeled global. RPC rejection displays unavailable, not initial zero. Circulation similarly remains independent of ledger filters. |
| Filtered receipt totals | At least 51 matching receipts with different later-page amounts and PDFs. Assert total/PDF counts and sums cover all matches; change search, assert new predicates and totals. Above 1,000 matches, a failed or slow sum fetch, or a length mismatch keep rows and counts and show unavailable money totals; assert no `.sum()` select is ever sent. |
| Ledger filters | Select type/status, Havana date interval and a fabricated reference UUID; assert server predicates and new filtered parent count. Clear filters resets page. Invalid UUID sends no invalid query. |
| Progressive failure and races | Hold HEAD unresolved while GET succeeds: rows and working navigation render immediately. Release count before rows in another case. Fail/abort HEAD; render remains usable. Resolve an older filtered count/row last: it cannot overwrite the newer view. |
| Role/read boundaries | As marketing, row and count requests both target panel views; driver vehicle remains a flat-view read. Fake hidden embeds as null; rows remain safe. Verify operator receipt access and preserved denial of gifts/settings using existing routing checks. HTTP fixtures prove client request behavior, not database RLS enforcement. |

Prove red/green by running each new focused test before its implementation and after it.
During review, mutations such as dropping server order, using `length === size`, removing
the recharge inner embed from count or substituting a page subtotal must fail the relevant
case. Do not use destructive git commands to collect this evidence.

## Risks and open questions

1. **Part A baseline:** the shared component API comes from #1527; recheck it before code work.
2. **Receipt sums:** settled by decision 1 (bounded exact sum up to 1,000 matches, otherwise
   unavailable). Above 1,000 the full sum objective is not met, and the page says so.
3. **Fare semantics:** the header displays the final fare when charged (`rides/page.tsx:239`)
   but sorts by `estimated_fare_cup` (`:268`). Decision 2 keeps the estimated key with an
   explicit hint; sorting the conditional displayed amount would need a view change and is
   out of scope.
4. **Performance:** every proposed order/filter without a matching index is listed above.
   Table sizes and actual index definitions are unknown; the migration name collisions
   make assumed index coverage particularly unsafe. Bound metadata time and never wait
   on it to render rows. Representative EXPLAIN and latency checks remain external work.
5. **Authorization evidence:** repository policy/view history supports the design, but
   fake Supabase does not execute RLS and migration files do not prove deployed grants.
   Before rollout, an authorized reviewer must verify the same row/count/aggregate reads
   on a representative local or non-production database as admin, super_admin, operator,
   marketing and an unrelated authenticated user, including hidden embeds. This task has
   no database/service access; no production probe is authorized.
6. **Metadata consistency:** separate requests are not one snapshot. Refresh counts after
   mutations and ignore stale results; tolerate a temporarily stale total without hiding
   recovery navigation. Counts/summary failure must not become false zero or unhandled rejection.
7. **Legacy contracts and shared footer:** notifications/home/live map and unrelated admin
   tables use existing methods/components. Additive APIs and optional props limit scope;
   rerun their focused existing regressions if a shared behavior changes. No CSV expansion.
8. **Offset scale:** deep pages may still be expensive. Cursor pagination, new indexes,
   server aggregation migrations and response-cap changes are separate decisions, not
   hidden prerequisites claimed to be solved here.

## Verification commands for the reviewer

Documentation-only author checks (worktree root):

```sh
git diff --check
git status --short
```

During implementation, from `packages/api`, run only the named focused files:

```sh
node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/panelPaging.test.ts
node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/panel-read.test.ts
node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/admin.test.ts
```

From `apps/admin`, after the corresponding new test file exists:

```sh
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/panelPaging.screen.test.tsx
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/walletPaging.screen.test.tsx
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/panelHome.screen.test.tsx
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/rideCharge.screen.test.tsx
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/triciCoinKpis.screen.test.tsx
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/panelApproveDestructive.screen.test.tsx
```

From the worktree root, only for packages actually changed:

```sh
node node_modules/typescript/bin/tsc --noEmit -p packages/api
node node_modules/typescript/bin/tsc --noEmit -p apps/admin
node node_modules/typescript/bin/tsc --noEmit -p packages/i18n
node scripts/review-areas.mjs --base origin/master
git diff --check
```

Coordinator-only broader checks outside this sandbox, after implementation:

```sh
pnpm lint
pnpm check-types
pnpm test
pnpm check:i18n
```

No application tests or type checks establish behavior for the present plan-only diff.
Database RLS per role, deployed indexes and hidden embeds can only be shown on a database
with the real policies; HTTP fixtures prove request behavior, not RLS. Production facts in
"Coordinator decisions" were read once, read-only, on 2026-12-14.
No migration rehearsal command is specified because no migration number was supplied
and no migration is planned here. Never run `supabase db push`.
