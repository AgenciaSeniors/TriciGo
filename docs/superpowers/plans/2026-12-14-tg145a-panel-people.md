# TG-145 part A: every panel row says whose it is, with a name and a link

Date: 2026-12-14. Ticket: TG-145 (panel audit 2026-12-08, N6). App: admin panel (`apps/admin`). Plan review:
`cross-plan-tricigo`, area `access` (the change adds reads of `public.users` through PostgREST embeds, under the panel
roles' RLS).

## Goal

Panel pages that show a cut id («2e000daa…») or nobody show the person instead: name (or a readable fallback), role
when useful, and a link to their record (`/users/<id>`, or `/drivers/<id>` on driver pages). Part A covers people only.
Part B (map and trail in `/rides/[id]`, rides and ledger in the records, searches) is another plan.

## Evidence (audit 2026-12-08, N6)

- `/audit`: the «Admin» column is a cut id.
- `/referrals`: referrer and referred without a name.
- `/fraud` and `/support`: the alert and the ticket do not say whose they are.
- `/rides/[id]` and `/cancellations/[id]`: rider and driver without a link.
- `/earnings` (ranking) and `/wallet` (ledger): rows do not say whose they are.
- `/validation`, `/notifications`, `/pois/submissions`: no name (only «client»).
- `/drivers`: rows are not links. `/users/[id]` and `/drivers/[id]`: no link from one record to the other.

## Design

1. **`PersonCell`** (new, `apps/admin/src/components/data/PersonCell.tsx`): initial in a circle, name, optional role
   under it; the whole cell links to the record. No name: the phone, else the email, else today's cut id, always as a
   link. No id (a platform row): a fixed label («Plataforma», or the one the page already uses), no link.
2. **Names through embeds.** Each query gets the name with a PostgREST embed over a foreign key that already exists, as
   `adminService.listGifts` already does (`from_user:users!wallet_transfers_from_user_id_fkey(id, full_name, phone)`).
   The embedded field is optional in the type (`?:`, may be `null`), and the page renders the fallback when it is.
3. **Never fail first (access).** Before adding an embed to `users` on a page, check which panel roles open that page
   (`packages/utils/src/adminPanelAccess.ts`: admin, super_admin, marketing, operator) and whether the `users` SELECT
   policies let each of them read those rows: `users_select_own` (`00001`), `users_admin_select` (`00109`),
   `users_select_marketing` (`00642:223`) and `users_select_operator` (created by the loop in `00668:163-175`, dynamic
   SQL, so a plain grep for `POLICY ... ON users` misses it). The PR records the resulting read matrix of `users` per
   role, saying which entries come from the repository and that none was checked against a live database (plan review
   R1). A row the
   role cannot read comes back as a `null` embed: that is fine, the cell shows the fallback. If the embed would make
   the query **error** for any role (for example an embed over a view without the relationship, or a `!inner` join),
   it is not added, and the page is listed under "Left out" with the exact reason.
4. **Pages that read `panel_*` views** (built for non-admin panel roles): no embed is added to a view; if the view
   already returns a name, use it; otherwise leave the page and list it under "Left out" (a view change needs a
   migration, out of scope).
5. **Links between records.** `/drivers`: each row links to `/drivers/<id>`. `/users/[id]`: «Ver ficha de conductor»
   when the person has a driver profile. `/drivers/[id]`: «Ver ficha de usuario». The driver record link uses
   `driver_profiles.id`; the user record link uses `user_id`. Marketing sees these records through separate read-only
   components (`apps/admin/src/components/panel/UserDetailReadOnly.tsx`, `DriverDetailReadOnly.tsx`, mounted at
   `users/[id]/page.tsx:642` and `drivers/[id]/page.tsx:1524`), which render their own headers: the links go there too
   (plan review R2).
6. **Copy**: new panel strings in `packages/i18n/src/locales/{es,en,pt}/admin.json`, in tú, no em dash.

## Read matrix of `users` per role (recorded after implementation, code review R1)

Which panel role opens each page comes from `packages/utils/src/adminPanelAccess.ts` (`MARKETING_ROUTES`,
`OPERATOR_ROUTES`; admin and super_admin open every page). Which `users` rows each role reads comes from the
repository policies cited in step 3 of Design. The last two columns are the production check described below.

| Page | Embed (parent table) | admin, super_admin | operator | marketing | Production rows / with person (super_admin · operator · marketing) |
| --- | --- | --- | --- | --- | --- |
| `/audit` | `actor` (`admin_actions.admin_id`) | opens; all users | does not open | does not open | 7,419/7,419 · 0/0 · 0/0 |
| `/fraud` | `user` (`fraud_alerts.user_id`) | opens; all users | opens; `users_select_operator` | does not open | 1/1 · 1/1 · 0/0 |
| `/support` | `requester` (`support_tickets.user_id`) | opens; all users | opens; `users_select_operator` | opens; `users_select_marketing` | 39/39 · 39/39 · 39/39 |
| `/referrals` | `referrer`, `referee` (`referrals`) | opens; all users | opens; `users_select_operator` | opens; `users_select_marketing` | 52/52 each, for all three |
| `/notifications` | `recipient` (`notification_log.target_user_id`) | opens; all users | opens; `users_select_operator` | does not open | 1,307/1,307 · 1,307/1,307 · 0/0 |
| `/wallet` (ledger) | `owner` (`ledger_entries` → `wallet_accounts` → `users`) | opens; all users | opens; `users_select_operator` | does not open | 3,317/3,305 · 3,317/3,305 · 0/0 |

The 12 ledger entries without a person belong to platform accounts (`wallet_accounts.user_id` is null): the
cell shows the platform label, as designed. Where a role cannot read a parent table, RLS returns no rows, so no
person is shown and nothing errors.

**Production check (2026-12-14, read-only).** All nine foreign keys named by the embeds exist with the expected
tables, and `authenticated` has `SELECT` on `users.id`, `full_name`, `phone`, `email` and `role`. Each embed was
then run as the equivalent `LEFT JOIN LATERAL` in a transaction with `SET LOCAL ROLE authenticated` and the JWT
claims of a real super_admin, operator and marketing account (no `admin` account exists today; its policies are
the super_admin ones). Every query answered without error and kept every parent row, with or without the
person. This emulates PostgREST's many-to-one embed; it is not a call through PostgREST itself.

## Files

- New: `apps/admin/src/components/data/PersonCell.tsx` and its test.
- Pages: `apps/admin/src/app/{audit,referrals,fraud,support,earnings,wallet,validation,notifications,drivers}/page.tsx`,
  `apps/admin/src/app/rides/[id]/page.tsx`, `apps/admin/src/app/cancellations/[id]/page.tsx`,
  `apps/admin/src/app/pois/submissions/page.tsx`, `apps/admin/src/app/users/[id]/page.tsx`,
  `apps/admin/src/app/drivers/[id]/page.tsx` (each only for the person cells and links), and the read-only record
  components `UserDetailReadOnly.tsx` and `DriverDetailReadOnly.tsx` (only the links).
- Services in `packages/api/src/services/` that those pages call, only to add the embed to the `select`; optional
  embedded fields in `packages/types`.
- Not touched: `DataTable.tsx`, `FilterBar.tsx`, `DataTablePagination.tsx` and the pages changed by the open PR #1527
  (`/rides` list, `/users` list, `/code-performance`, `/wallet/gifts`, `/wallet/receipts`, `/settings/pricing`, `/blog`,
  `/promotions`, `/reviews`, `/missed-rides`, `/incomplete-drivers`, `/launch-pulse`). No migrations, views, RPCs or
  policies.

## Risks

- A new embed on a table the role reads through a policy that does not cover `users`: the embed is `null`, not an
  error (PostgREST applies RLS per embedded row). Covered by the fallback and tested with a `null` embed.
- An embed name that does not match an existing FK makes PostgREST answer 400 (PGRST200) for every role. Mitigation:
  every embed uses the explicit FK name read from `supabase/migrations/`, and the service test asserts the `select`.
- Two FKs from the same table to `users` (rider and driver): the embed must name the FK, or PostgREST answers 300.
- Pages that marketing or the operator open read-only: no new action is offered; links point to pages the role may
  open (check `adminPanelAccess.ts`); a link to a page the role cannot open is not rendered for that role.

## Acceptance

1. On each page listed, the row shows the person's name and a link to their record (in jsdom with the fake backend), or
   the page is listed under "Left out" with the reason.
2. A row whose person could not be read (`null` embed) shows the fallback and the page renders.
3. `/drivers`, `/users/[id]` and `/drivers/[id]` have the links of design point 5.
4. `tsc` of the panel and of `packages/api` at 0, eslint without new errors, touched tests green, and the new tests fail
   on `origin/master` code.

## Tests

- `PersonCell`: with name; no name with phone; nothing (cut id); no id (platform); with role; the `href` in each case.
- Screen tests with the fake backend (`@tricigo/screen-test/fakeSupabase`, `installFakeSupabase`, models in
  `apps/admin/src/screens/__tests__/`) for at least `/audit`, `/support`, `/fraud` and `/rides/[id]`: name and link; with
  a `null` embed, the fallback.
- Links between records, both ways, with marketing (read-only components) and with a role that has the full record,
  including a user without a driver profile (no driver link).
- Services that change: the `select` asks for the embed with the explicit FK name
  (`packages/api/src/services/__tests__/`).

## Verification commands for the reviewer

```bash
# Who opens each page
sed -n 1,120p packages/utils/src/adminPanelAccess.ts
# users SELECT policies as they stand
grep -n "POLICY" supabase/migrations/*.sql | grep -i " ON \(public\.\)\?users\b"
# and the ones created by dynamic SQL (marketing, operator)
grep -n "users_select_marketing\|users_select_operator" supabase/migrations/00642_marketing_role_permissions.sql supabase/migrations/00668_operator_role_base.sql
# The existing embed pattern to follow
grep -n "users!wallet_transfers_from_user_id_fkey" packages/api/src/services/admin.service.ts
# The FKs to users the embeds would use
grep -n "REFERENCES \(public\.\)\?users" supabase/migrations/*.sql | head -80
# Current panel suite and types
(cd apps/admin && node ../../node_modules/vitest/vitest.mjs run --maxWorkers=1)
node node_modules/typescript/bin/tsc --noEmit -p apps/admin
```
