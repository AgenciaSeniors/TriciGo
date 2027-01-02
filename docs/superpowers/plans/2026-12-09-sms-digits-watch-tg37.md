# SMS routes, after delivery 2: Digits' time limit, balance watch and +536 login watch (TG-37) Implementation Plan

> **For agentic workers:** Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** close the open items that TG-37 lists as "done when" and that do not need Digits' delivery webhook. A Digits send is not cut at 10 s. The balance of Digits Cloud is watched and emails the team. The `+536` numbers, which go out through Digits first, get their own login watch, separate from the one that watches D7.

**Architecture:** the time limit is two commits already on this branch (`sendTimeoutMs` per provider; Digits 20 s). A new Edge Function `check-digits-balance` reads `GET /api/Account/Balance` and reuses the pure level and alert functions of `_shared/sms-balance.ts`. A new SQL function `check_sms_digits_logins()` copies the `+536` login codes into a lock table and reports when the last two numbers never typed theirs. Migration 00730 seeds the settings and schedules both. The panel lists the new settings.

**Tech stack:** Deno Edge Functions tested with vitest (`packages/api/vitest.config.ts`), a SQL rehearsal in `supabase/tests/00730/` (run by CI, and locally in WSL: Postgres 18 with the `rehearsal` cluster on port 5433), the admin panel's `KNOWN_KEYS`.

Jira: TG-37. Delivery 1: `2026-11-29-sms-routes-tg37-delivery-1.md` (#1310). Delivery 2: `2026-12-05-sms-digits-tg37-delivery-2.md` (#1378). Delivery 3 (Digits' delivery webhook, the move on a failed DLR and on a resend) stays open, see "Not in this plan".

---

## What was measured (production, 2026-12-09 ~05:30 UTC, read-only)

- Since Digits went live (2026-12-06 01:37 UTC): **4 `+536` numbers asked for a code and the 4 got in** (before: 1 of 45 in 72 h). Every other number: 113 asked, 102 got in (90.3 %).
- Digits was called 6 times, all to `+536`, all `Entregado` in its portal at $0.01. **Two of the six were cut by the 10 s limit** (2026-12-06 12:08 and 2026-12-07 19:51, log `[digits] timed out`): Digits delivered them anyway (the person got in within a minute), and the same code also went out through D7 (`un_delivered`), so each was paid twice and `sms_deliveries` shows only the D7 row.
- Total code traffic fell from 842 numbers a day (2026-11-26) to 30 to 50 a day. `+536` numbers ask 0 to 2 times a day.
- Balances: D7 $60.83 (`sms_balance_status = ok`), Digits $10.39.
- `check_sms_login_flow` (00710) still excludes `+536` (`sms_login_watch_exclude_prefixes = ["+536"]`).

## Decisions

- **Digits gets 20 s to accept, D7 keeps 10 s** (commits `fix(sms): give Digits Cloud 20 s…` and `docs(sms): free text…`, written 2026-12-06, never reviewed: their cross-review stopped on a 403 from Codex's backend). Worst case for a login: 20 s + 10 s, inside the apps' 120 s for an Edge Function. Unchanged here.
- **`+536` stays in `sms_login_watch_exclude_prefixes`.** The ticket said to remove it once `+536` had a route. It would make the D7 watch weaker: `check_sms_login_flow` is `ok` as soon as one code was verified, so one `+536` login through Digits would hide a D7 outage on every other number, and a Digits outage would never show under the other numbers' logins. Each route gets its own watch instead. The panel's help text for that setting changes to say so.
- **A separate login watch for the `+536` route: `check_sms_digits_logins()`**, every 15 min.
  - **Unit: one login code, not one request window** (plan review P1-02, rounds 1 and 2). `rate_limits` cannot give the request time: `check_rate_limit` rounds the window start down to 10 min, so a login at 10:03 looks later than a request at 10:09. `sms_deliveries` cannot correlate a send to a request either: its insert is best-effort, so the code's row can be missing and an earlier message in the window would be taken instead, and `process-sms-dlr` replaces `raw_dlr` when D7's receipt arrives, which erases the `event_type: 'otp'` tag. The code itself is the reliable record: every `send-sms-otp` send stores or repeats one `otp_codes` row (`created_at` when the code is issued, `expires_at` moved to send time + 10 min on every send, `verified_at` when it is typed). A code issued after a login cannot be "used" by that login.
  - **"Got in" is the code being typed: `otp_codes.verified_at`** (set by `verify_cuba_otp`, 00213, which `verify-otp` and `link-phone` both call). Nothing else counts (plan review round 2, P1-02): a resend repeats the same row, so any account event (`last_sign_in_at`, `phone_confirmed_at`) compared with the row's `created_at` can come before the resend, and a Google login after a code that never arrived is exactly the failure to report. A typed code proves that one of its sends arrived, whichever.
  - **Persisted, because `otp_codes` is pruned 2 h after a code expires** (hourly job, 00063) and these numbers ask once or twice a day. New table `public.sms_digits_login_codes` (`otp_id uuid` PK = `otp_codes.id`, `phone`, `created_at`, `expires_at`, `verified_at`), a lock table: RLS on without policies, every privilege only to `service_role`; only the SECURITY DEFINER function writes it. Each run copies (upsert) the `otp_codes` rows of phones starting with one of `sms_digits_login_watch_prefixes` (`["+536"]`) created in the last 6 h, refreshing `expires_at` and keeping the first non-null `verified_at`, and deletes rows created more than `window_hours + 24 h` ago (8 days by default). It stores the phone for at most that long, less than `rate_limits` keeps it (30 days).
  - **A code is judged once it expired** (`expires_at < now()`) **or as soon as it was typed**: after expiry nobody can resend or type it, and a typed code stays typed, so `verified_at` is final either way (a code repeated on resends lives up to ~30 min). No grace setting and no copy of the 10-minute TTL in SQL. (Changed while implementing, see "Plan review": the reviewed plan judged a typed code only after it expired.)
  - Per phone, its newest judged code created in the last `sms_digits_login_watch_window_hours` (**168**, 7 days) **plus 1 h** (plan review round 2, P1-01: the window counts back from the run that judges, and the second code is judged up to ~30 min of resends plus one 15-min run interval after it was created). The newest `sms_digits_login_watch_min_phones` (**2**) such phones: `failing` when none of their codes was typed; `ok` when at least one was; otherwise the previous status stays (too few codes to say anything).
  - **Detection time** (plan review P1-01): two `+536` numbers whose codes were created less than 7 days apart and never typed are reported at the first run after the second code expired, at most ~45 min after that code was created. At the observed pace (4 numbers in 3 days; 0 to 2 a day) that is within about a day of the first failure. One number alone in 7 days is not reported: one person who asks and leaves is not a route failure. A Digits that refuses everything (no balance, revoked key) is also reported by the balance watch and by `check_cron_http_failures`. If the watch stops running for more than ~2 h, the codes of that gap are missed (they are pruned before it copies them); `check_cron_sql_failures` reports a run that fails.
  - Email on `failing` (and on the way back to `ok`) to `business_notification_email`, through `cron_http_post` with the label `sms-digits-login-alert`, with the same "was it delivered" bookkeeping as 00712 (an alert all of whose emails failed is sent again, at most every 10 min). Counts only, never a phone number.
  - Two people in a row who ask and leave give a false alert; the next typed code sends the recovery. A code that no provider accepted also counts as "not typed": for the person it is the same failure, and the cron watchdog does not see it (the send function answers 502 to the app, not to a cron).
- **Digits' balance: new Edge Function `check-digits-balance`**, cron at :20 and :50 (`cron_http_post`, `verify_jwt = true`, service key as `apikey`, like `check-sms-balance`). Its own function, not a branch of `check-sms-balance`: a Digits failure cannot stop D7's watch, and `check_cron_http_failures` names which one is failing.
  - `GET /api/Account/Balance`, signed with the HMAC of the empty body (public spec). The balance is `data.spendableCredit` (number or numeric string), what is left to spend; a send that costs more is refused.
  - Levels from `assessBalance()` with no samples: `ok`, `low` (≤ `sms_digits_balance_alert_usd`, 3: 300 codes at $0.01) and `empty` (≤ `sms_digits_balance_empty_usd`, 0.2). No runway: at $0.01 a code there is nothing to project yet.
  - Alerts with `decideBalanceAlert()`: escalation, recovery and reminders (every `sms_balance_realert_hours` for `low` and `sms_balance_urgent_realert_hours` for `empty`, the same settings as D7).
  - **Top-ups are detected** (plan review P2-01): the previous reading (`sms_digits_balance_usd` at `sms_digits_balance_at`) is passed to `isTopUp()` as the one earlier sample. After a partial top-up (`empty`, then `low`), `low` becomes the baseline without an email and the reminder clock restarts, so a new drop to `empty` is an escalation, as with D7.
  - State in `platform_config`, the same shape as D7's: `sms_digits_balance_usd`, `sms_digits_balance_at`, `sms_digits_balance_status`, `sms_digits_balance_detail`, `sms_digits_balance_error`, `sms_digits_balance_alerted_at`, `sms_digits_balance_alerted_status`. `sms_digits_balance_usd` and `sms_digits_balance_error` join `sms_balance_usd`/`sms_balance_error` in `_platform_config_is_telemetry` (00730 redefines it, refusing a body that is neither 00710's, md5 `bb8657470b9dfeec9165a0805b905204` read in production on 2026-12-09, nor its own), so a balance that changes every run never writes `admin_actions` (00606). Only changed values are audited, so `_status` writes a row only when the level changes.
  - Without `DIGITS_PUBLIC_KEY`/`DIGITS_SECRET_KEY`: 503 and nothing written. A balance that cannot be read: the error goes to `sms_digits_balance_error`, the status stays, 502. Both reach `check_cron_http_failures`.
- **The "only sms.ts sends through Digits" guard looks at the send endpoints, not the host.** Today `sms.test.ts` fails on any file but `sms.ts` that imports `digits.ts` or contains `api.totp.digits-cloud.com`. The balance reader needs the host. As with D7 (the guard looks for D7's send URL, so `d7-balance.ts` is allowed), the guard now fails on an import of `digits.ts` or on `/api/Otp/` or `/api/Message/`. The HMAC signer moves to `_shared/digits-auth.ts`, imported by `digits.ts` (which re-exports it) and by the new `_shared/digits-balance.ts`.
- **Settings in the panel** (`KNOWN_KEYS` and es/en/pt help texts), like the 00710 ones.

## Tasks

- [ ] 1. `_shared/digits-auth.ts` (`digitsSignature`, moved from `digits.ts`, re-exported there); `_shared/digits-balance.ts` (`fetchDigitsBalance(publicKey, secretKey, timeoutMs = 12_000)`: `{ balance, error }`, never the keys in the error) with `digits-balance.test.ts`; the guard in `sms.test.ts` on the send endpoints, with cases for the balance reader and for a raw call to `/api/Message/Send`.
- [ ] 2. `supabase/functions/check-digits-balance/index.ts` and `index.test.ts` (fake supabase-js and fetch, as `check-sms-balance/index.test.ts`): 401 without the service key, 503 without the Digits keys, 502 with the error in `sms_digits_balance_error` and the status kept, `ok` without email, `low` escalation to every recipient and the stamp, no stamp when every email failed, reminder after the interval, recovery, and `empty` → partial top-up to `low` (no email, baseline `low`) → `empty` again (escalation). `config.toml` (`verify_jwt = true`) and the vitest `include`.
- [ ] 3. Migration `00730_sms_digits_watch.sql`: the settings (`ON CONFLICT DO NOTHING`), `_platform_config_is_telemetry` with the two new keys (md5 guard), the lock table `sms_digits_login_codes` (RLS, `GRANT … TO service_role` only, `REVOKE` from `anon`/`authenticated`), `check_sms_digits_logins()` (SECURITY DEFINER, `search_path` fixed, EXECUTE only for `service_role`), the two crons, a self-check at the end. Rehearsal `supabase/tests/00730/` (scaffold with the live helpers it uses, md5 checked against production: `_sms_cfg_num`, `_sms_cfg_int`, `_html_escape`, `cron_http_post`, `_platform_config_is_telemetry` with the 00710 body; plus `cron_http_calls`, `net._http_response`, `get_service_role_key` and `otp_codes`; RED with `none`). Cases: two untyped codes 24 h apart → `failing` at the run after the second expires; two codes 167 h 55 min apart, judged 25 min after the second → still `failing` (the window edge); a code repeated on a resend with an account login before the resend and never typed counts as not typed; a typed code counts; a code not yet expired is not judged; one number alone keeps the status; numbers outside the prefixes are ignored; the copy keeps `verified_at` after the `otp_codes` row is pruned and is deleted after 8 days; recovery email; the email is not sent twice; `anon`/`authenticated` cannot read the table or run the function.
- [ ] 4. Panel: `KNOWN_KEYS` for the five new settings, help texts es/en/pt, and the new help text of `sms_login_watch_exclude_prefixes`.
- [ ] 5. CLAUDE.md: the TG-37 section (pending list, the two watches, why `+536` stays excluded) and the 00710 line that says to remove `+536`.
- [ ] 6. `pnpm review:areas`, zone reviewers, cross-review, PR with the template.

## Rollout (after the merge, each step with the owner's OK)

1. Deploy `check-digits-balance` (new; files `index.ts`, `_shared/digits-balance.ts`, `_shared/digits-auth.ts`, `_shared/sms-balance.ts`, `_shared/service-key.ts`, `verify_jwt = true`) and redeploy `check-sms-balance` (the failed config read), from an LF export of master, comparing every file with `functions download --use-api`. The function goes before the migration: the migration's cron calls it at :20 and :50, and a 404 there makes `check_cron_http_failures` send a false alarm.
2. Redeploy `send-sms-otp`, `send-sms` and `send-bulk-sms`: the 20 s limit is live only then. All three now also bundle `_shared/digits-auth.ts` (`sms.ts` → `digits.ts` → `digits-auth.ts`): an MCP redeploy with the file list of delivery 2 fails to resolve it.
3. Apply 00730 as `00730_sms_digits_watch`. The function body has a `DELETE FROM`, so an MCP apply waits for the approval in the app; if it does not come, the SQL Editor, followed by the CLAUDE.md block that strips the `\r` of a paste from Windows. The login watch starts on its own.
4. Check: the first `check-digits-balance` run writes `sms_digits_balance_status = ok` with the balance in `_detail`; `check_sms_digits_logins()` writes `sms_digits_login_status`; the bodies have the md5s CLAUDE.md lists.

## Verification commands for the reviewer

Run from the worktree root (`pnpm install` already done).

- The suites the change extends pass today (178 tests on 2026-12-09):
  `pnpm --filter @tricigo/api exec vitest run ../../supabase/functions/_shared/sms.test.ts ../../supabase/functions/send-sms-otp/index.test.ts ../../supabase/functions/_shared/digits.test.ts ../../supabase/functions/check-sms-balance/index.test.ts`
  Without `pnpm` in the PATH, the same from `packages/api`: `node ../../node_modules/vitest/vitest.mjs run <the same four paths>`. `sms-balance.test.ts` (the level and alert functions this plan reuses) the same way: 30 tests.
- The two commits already on the branch (the 20 s limit): `git log --oneline origin/master..HEAD` and `git diff origin/master...HEAD -- supabase/functions/_shared/sms.ts`.
- Why `+536` stays excluded: `check_sms_login_flow` is `ok` with one verified code, `sed -n 354,375p supabase/migrations/00710_sms_watchdogs_credit_balance_logins.sql`.
- Why the unit is the `otp_codes` row: every send sets `expires_at = now + 10 min` on the row it issues or repeats (`sed -n 380,425p supabase/functions/send-sms-otp/index.ts`); the rows are pruned every hour once expired for 2 h (`sed -n 18,23p supabase/migrations/00063_otp_codes_table.sql`); `process-sms-dlr` replaces `raw_dlr` with D7's receipt (`grep -n "raw_dlr: payload" supabase/functions/process-sms-dlr/index.ts`); the `sms_deliveries` inserts are best-effort (`sed -n 110,131p supabase/functions/_shared/d7.ts`).
- The guard to change: `sed -n 658,691p supabase/functions/_shared/sms.test.ts`, and the D7 one it mirrors, which allows `d7-balance.ts`: `sed -n 616,656p supabase/functions/_shared/sms.test.ts`.
- Telemetry keys (only changed values are audited, and keys ending in `_at`/`_detail` are skipped when written without a JWT): `sed -n 100,123p supabase/migrations/00710_sms_watchdogs_credit_balance_logins.sql` and `sed -n 119,133p supabase/migrations/00606_admin_actions_skip_watchdog_heartbeats.sql`.
- The levels and alert decision to reuse: `supabase/functions/_shared/sms-balance.ts` (`assessBalance`, `decideBalanceAlert`) and how `check-sms-balance/index.ts` calls them.
- Digits' balance endpoint, from the public spec: `curl -s https://api.totp.digits-cloud.com/openapi/v1.json | node -e "const d=JSON.parse(require('fs').readFileSync(0));console.log(JSON.stringify(d.paths['/api/Account/Balance']),JSON.stringify(d.components.schemas.BalanceResume))"` (needs network).
- Next free migration number: `git ls-tree origin/master supabase/migrations/ | tail -3` (00727 is the last on master; open PRs hold up to 00728).

## Not in this plan

- **Delivery 3.** Digits' delivery webhook needs from Digits how a notice is signed, every `status` value and the retries. The move on a resend, as the ticket words it ("the repeated code goes out through the next provider"), would send a `+536` resend through D7, which never reaches them: it needs a rule that does not leave the route that delivers (for example, the next provider only after a failed DLR from the current one). Both go to their own plan.
- Lowering `sms_balance_alert_usd` when D7 becomes the backup: only when the order is inverted.

## Risks

- The `+536` login watch needs 2 distinct numbers within 7 days to say `failing`; at 0 to 2 `+536` requests a day, an outage shows within about a day, and with a single number in a week it does not show. The balance watch and the cron watchdog cover a Digits that refuses everything (no balance, revoked key).
- A person who asks and leaves counts as "did not get in". Two in a row without any login is a strong enough signal for a route that delivered 6 of 6; a false alert is followed by the recovery email at the next login.
- A person who logs in with one code and asks for another that they never type counts as "did not get in" with the second one, and so does one who gives up and signs in with Google. Both err toward a false `failing`, never toward hiding one.
- A new table holds `+536` phone numbers for up to 8 days. It is a lock table (no client access), and the same numbers already sit in `rate_limits` keys for 30 days. The window, which sets that retention, is capped at 720 h whatever the setting says (access review P3-4), so a typo keeps them at most 31 days.
- Anyone without a session can ask for codes for two `+536` numbers and never type them: the alert goes out (access review P3-3). An outage alert is not repeated until a recovery, so that is at most one alert per real `+536` login. Accepted, as for the D7 watch.
- A run that fails at the alert (no service key in the vault) rolls back its copy of the codes too. `check_cron_sql_failures` reports the failing run; if it lasts more than ~2 h, the codes of that gap are lost (schema review P3-2). Accepted: a missing vault key stops every cron that calls an Edge Function.

## Plan review

Work id `sms-digits-watch-tg37-plan` (Codex reviews, areas access, edge-functions, schema).

- **Round 1: `BLOQUEADO`.**
  - P1-01: with 3 numbers in 48 h, one failure a day was never reported.
  - P1-02: the `rate_limits` window start is rounded down to 10 min, so a login before the request could count.
  - P2-01 (reservation): no top-up detection for the Digits balance.
  - Fixed in the plan: a 7-day window and 2 numbers; the numeric previous balance with `isTopUp()` (and `sms_digits_balance_usd`/`_error` as telemetry).
- **Round 2, first attempt:** an operational error (the runner refused the answer's shape), not a round. It confirmed P1-01 and showed that taking the send time from `sms_deliveries` could still pick an earlier message when the code's row is missing. Checking that, `process-sms-dlr` also turned out to replace `raw_dlr`, which erases the `otp` tag. The plan moved to one `otp_codes` row per code, copied into a lock table.
- **Round 2: `FIX_NAO_CONFIRMADO`.**
  - P1-01: codes near the 7-day edge left the window before being judged.
  - P1-02: a resend reuses the `otp_codes` row, so an account login between the code's creation and the resend counted.
  - Fixed here without a third round, as `cross-plan-tricigo` says for this verdict:
    - "got in" is only `verified_at` (the code was typed), so no account event can be matched to the wrong send;
    - the window counts 1 h more than the setting, so two codes created less than 7 days apart are always both in it when the second is judged.
  - The rehearsal cases for both are in task 3. The code review (`cross-review-tricigo`) sees the implementation.
- **Changed while implementing (2026-12-09), for the code review to check:**
  - A typed code is judged at once, not only after it expired. With the reviewed rule, a person who typed a new code still counted as a failure, by an older untyped code, until the new one expired (up to ~30 min), and with a second untyped number that sent a false alert and its recovery. `verified_at` never goes back, so judging it early changes nothing else. Rehearsal W18 (a live new code does not hide an older untyped one) and W19 (a typed new code counts at once).
  - The migration is 00730, not 00729: the TG-6 plan (`2026-12-09-multi-vehicle-2-choose-vehicle.md`, same day) took 00729 for `00729_multi_vehicle_drivers.sql`. Neither was in a PR; this one moved.
- **Zone reviews of the code (2026-12-09), fixed before the cross-review:**
  - Schema P2: the "was it delivered" check was the 00710 form, which 00712 replaced. It now is the 00712 one (rehearsal W21, W22).
  - Edge Functions P2-1: a failed `platform_config` read wrote a false status and alert baseline and answered 200, in `check-digits-balance` and in `check-sms-balance`, where it came from. Both answer 502 `config_unavailable` and write nothing.
  - Edge Functions P2-2 and access P3-1: the rollout order above, and the redeploys the 20 s needs.
  - `sms_digits_balance_error` (readable with the publishable key) keeps only the HTTP status and Digits' `message`, never the rest of the answer (the customer id); a stalled body is a timeout.
  - The window cap (720 h), a prefix saved as a jsonb number, the self-check over every table privilege (the scaffold now grants new tables like production did, so the `REVOKE` is tested: N4), a guard on the signer's importers, and tests for one number asking twice (W23) and for the lost state and baseline writes.

## Code review

Work id `sms-digits-watch-tg37` (Codex reviews, areas access, edge-functions, money, schema).

- **Two failed attempts**, not rounds: both ended `BLOQUEADO` with no blocker, because the default sandbox runs as another Windows user and cannot see the WSL distribution that holds the only Postgres on this machine. Each still found a P2, fixed before the round:
  - 02f02a0b: a numeric string too long for a double (`spendableCredit: "999…"`) read as `Infinity`, so the balance looked unlimited. `amount()` now requires a finite number.
  - b450c490: after a first low-balance alert whose emails all failed, the next run took the previous status as already told, and sent a recovery for an alert nobody got (or a reminder instead of the alert). With no record of an alert, `check-digits-balance` now counts nothing as told. D7 keeps its fallback, which its rows from before 00710 need.
- **Round 1: `APROVADO_COM_RESSALVAS`** on b450c490, run with full access on a disposable worktree of the commit (the owner chose it). Codex ran the rehearsal RED and GREEN (applied twice), lint, check-types, check:ef-types, the admin tests and build, the API suite, and a probe outside the author's list (`spendableCredit: true` is `unparseable_balance`). The only reservation is pre-existing: two corporate test files of `packages/api` time out under load (they pass alone, and the suite passes with 4 workers). This branch does not touch them.
