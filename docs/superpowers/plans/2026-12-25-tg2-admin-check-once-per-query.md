# TG-2: the admin check, once per query (00850)

**Status:** written and rehearsed. Not applied.

## What was wrong

Row level security asks `is_admin()` on every row a query looks at. It is a plpgsql function that
reads the caller's role, about 6 µs each time. With 676 rides nobody notices; with 50,000 rows the
panel's first page of rides takes 0.6 s, and a passenger's read of a table without an index on its
owner pays for everyone else's rows.

Production, 2026-12-25: 88 policies of `public` call it bare. This change covers the 23 of the
thirteen tables that are read or grow the most. `is_marketing()` and `is_operator()` were already
inside a `SELECT` on all thirteen; `is_ops_staff()` is in none of their policies.

## What 00850 does

1. In those 23 policies, `is_admin()` becomes `(SELECT is_admin())`, which Postgres runs once per
   query. `ALTER POLICY`, no `DROP`. The new expression is the live one with that call replaced, so
   nothing else can change. If a policy is not the one read from production (md5 of its expression)
   or the one this migration leaves, the migration stops and changes nothing.
2. Indexes on `created_at DESC` for `users`, `rides` and `driver_profiles`: `/users`, `/rides` and
   `/drivers` list the newest twenty.

| Table | Policies |
|---|---|
| `users` | `users_admin_select`, `users_select_own` |
| `rides` | `r_admin_select`, `r_select_customer`, `r_update` |
| `driver_profiles` | `dp_admin_select`, `dp_select_own`, `dp_update_own` |
| `driver_documents` | `dd_admin_insert`, `dd_admin_select`, `dd_select`, `dd_update` |
| `notifications` | `notification_insert`, `notification_select`, `notification_update` |
| `ledger_transactions`, `ledger_entries`, `wallet_accounts` | `lt_select`, `le_select`, `wa_select` |
| `ride_location_events`, `ride_offers`, `ride_messages` | `rl_select`, `ro_select_driver`, `rm_select` |
| `support_tickets`, `audit_log` | `st_admin_select`, `al_select` |

`rl_select` (00703) goes from md5 `28b58323f44773f4d490722cffcd736c` to
`8199420e67e158c12c5edc4272a0a0de`. A migration that changes it later starts from the second one.
Two migrations that are already applied check these texts: run again after 00850, 00703 stops at
`rl_select` ("unknown expression") and 00814 at `r_update`. A migration that copies the check of
00814 has to accept the new text.

## Nobody sees or writes anything different

`supabase/tests/00850/run.sh` has the 45 policies and the grants of the thirteen tables as they are
in production (same md5). It records, before and after, what thirteen kinds of caller see, update,
delete, insert and hand to somebody else: no session, a session without a user, a deleted account, two passengers, two
drivers, an unfinished driver, marketing, operator, admin, super admin and the service role. Widening
or narrowing one policy on purpose (ten tries) changes that record and makes it fail.

## Measurements

`supabase/tests/00850/bench.sh`: 50,000 made-up rows per table, Postgres 16, median of 5, in ms.

| Read | Before | Only the wrapped call | With the indexes |
|---|---|---|---|
| Admin, newest 20 users | 327 | 4.2 | < 0.1 |
| Admin, page 50 of users | 327 | 3.7 | 0.1 |
| Admin, newest 20 drivers | 689 | 29.8 | 0.1 |
| Admin, newest 20 rides | 603 | 291 | 0.1 |
| Admin, count of rides | 744 | 286 | 280 |
| Admin, count of notifications | 481 | 15.1 | 15.1 |
| Admin, count of trail points | 411 | 2.7 | 2.9 |
| Passenger, own notifications (no index on the owner in the test) | 402 | 16.4 | 13.8 |
| Operator, newest 20 rides | 343 | 358 | 0.1 |

Counting rides stays at 280 ms with 50,000 rows: `r_select_driver` looks for a live offer for each
ride. It is not touched here.

## Applying it

- It took 57 ms with 50,000 rows per table. It locks the thirteen tables for that time.
- It takes the thirteen locks at once or none (`NOWAIT`), and tries again every 0.1 s, 50 times. With
  `lock_timeout` alone it could hold some tables while it waited for another, and a rehearsal made the
  app the victim of a deadlock. If 5 s are not enough it fails with 55P03, changes nothing, and is run
  again. A second run takes no lock that blocks the app.
- A driver's heartbeat writes some 200 bytes more, the entry of the new index.
- No app or panel change goes with it, so the order against the merge does not matter.
- Afterwards: `SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND (qual LIKE
  '%SELECT is_admin()%' OR with_check LIKE '%SELECT is_admin()%')` grows by 23.

## The blog

`apps/web/src/lib/sanitize.ts` no longer lets `style` through. `class` goes too: our own
`.modal-overlay` covers the page the same way. On 2026-12-25 none of the 15 posts and neither of the
2 legal documents uses either.

## Left out

- The other 65 policies that call `is_admin()` bare: small tables.
- `notification_select`, `notification_update`, `rm_insert` and the policies of `support_tickets`
  call `auth.uid()` bare. It is a cheap SQL function; same fix if it ever shows.
