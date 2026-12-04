# SMS watchdogs: credit, balance runway and login flow (TG-29) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When D7 runs out of credit, or the route stops delivering, someone gets an email in minutes instead of nobody noticing for hours.

**Architecture:** Three independent signals, each with one writer and its own `platform_config` state.
(1) `process-sms-dlr` recognizes D7's failure statuses (`insufficient_credit`, `not_reachable`, `spam_content`) and, on `insufficient_credit`, calls the SQL function `alert_sms_insufficient_credit`, which emails at most once per cooldown.
(2) `check-sms-balance` runs every 30 min, keeps a sample history in a new lock table and projects the runway from the last hour's spend.
(3) A pure SQL watchdog, `check_sms_login_flow`, compares phones that were sent a code (`rate_limits`) with codes that were verified (`otp_codes.verified_at`).

**Tech Stack:** Postgres 17 (pg_cron, pg_net via `public.cron_http_post`), Deno Edge Functions tested with vitest (`packages/api/vitest.config.ts`), rehearsal runner `supabase/tests/<n>/run.sh`.

---

## What was measured (2026-11-28, prod, read-only)

- **The 25-11 outage** ran from 21:02 UTC on 25-11 to 02:35 UTC on 26-11 (`Insufficient_credit` in D7's panel). Then, until about 04:55 UTC, D7 reported `delivered` and the codes did not arrive.
  - `sms_health_status` (00556) stayed `ok`: D7 accepted every send, so nothing was refunded.
  - `sms_delivery_status` (00566) stayed `ok`: the DLRs never said `un_delivered`.
  - `process-sms-dlr` logged `keep=sent ignored=unknown` 2239 times. The status D7 posted was not in its list, the raw string was not logged and the 2239 rows are still `sent`.
- **D7's docs** (https://d7networks.com/docs/sms/get-status/) list `delivered`, `sent`, `scheduled`, `un_delivered`, `not_reachable`, `spam_content` and `insufficient_credit` (lowercase). The DLR page lists only the first four. The panel shows `Insufficient_credit`. So the match has to ignore case.
- **Balance**: the cron runs every 6 h (`17 */6`). Today `sms_balance_status` is `low` ($13.47) and the last reminder was at 00:17 UTC. On 25-11 the status was already `low`, so the drop to zero sent nothing new: the reminder repeats only every 24 h.
- **Login signal backtest** over 29 days. Requests come from the `send-sms-otp:phone:*` rows of `rate_limits` with `count >= 1`. Logins come from phone-user sessions with `amr = password`, the proxy available for history; live, the watchdog reads `otp_codes.verified_at`. `+536…` numbers are excluded because D7 has no route to them (TG-37): 18 of 287 delivered in a week.

  | Rule (evaluated every 10 min) | False episodes | First hit on 25-11 |
  |---|---|---|
  | ≥5 phones asked 60→10 min ago, 0 logins in 30 min | 4 | 21:40 (38 min) |
  | **≥5 phones asked 60→10 min ago, 0 logins in 45 min** | **1** (27-11 06:30, 1 a.m. in Cuba, people who asked and left) | **21:50 (48 min)** |
  | ≥5 phones asked 60→10 min ago, 0 logins in 60 min | 0 | 22:10 (68 min), misses the 03:15→04:55 phase |

  Chosen: 45 min of silence, 5 phones. The credit alert (1) covers the out-of-credit case within seconds of the first DLR. The login watchdog is the catch-all for "D7 says delivered and nothing arrives", which no other signal sees.

## Decisions

- **Own statuses, not `unknown`**: `insufficient_credit`, `not_reachable` and `spam_content` are final failures (rank 2, like `un_delivered`). The CHECK of `sms_deliveries.status` gets the three values. 00566's streak keeps counting only `delivered`/`un_delivered`: unchanged on purpose, the login watchdog covers the rest.
- **Unknown statuses are logged raw** (40 characters, control characters removed), so the next unknown value is visible in `function_logs`.
- **If the EF is deployed before the migration**, a new status would break the CHECK (23514). The EF retries once with `failed`, so D7 never gets a 500 for that.
- **Credit alert cooldown**: `sms_credit_alert_cooldown_min` (60). One `UPDATE … WHERE … RETURNING` on `sms_credit_alerted_at` picks one winner among concurrent DLRs, so 2000 DLRs send one email per hour.
- **Balance levels**, from least to most severe: `ok` < `low` (≤ `sms_balance_alert_usd`) < `short` (projected under `sms_balance_runway_alert_hours`, 6 h) < `empty` (≤ `sms_balance_empty_usd`, $0.50).
  - Email when the level gets worse than the last one emailed (`sms_balance_alerted_status`).
  - Email on recovery to `ok`.
  - Reminder every `sms_balance_realert_hours` (24) for `low` and every `sms_balance_urgent_realert_hours` (2) for `short`/`empty`.
- **Spend comes from samples**, not from the previous reading. With a 30-min cadence, the old "≥0.2 days since the last reading" rule would never compute a runway. Samples live in `sms_balance_samples` (lock table, service_role only, 8 days kept). Hourly spend uses the sample closest to 60 min ago (40-90 min); daily spend uses the run since the last top-up, at least 4.8 h long. A top-up (balance going up) breaks both.
- **`sms_balance_usd` stops being audited**: at 48 writes a day it would fill `admin_actions` (the 00606 class). It joins `_platform_config_is_telemetry`. A person's edit is still audited.
- **Login watchdog state is sticky**: a verification in the silence window means `ok`; ≥5 phones and none verified means `failing`; anything else keeps the previous state. So a long outage at night, when people stop trying, is not read as a recovery, and the recovery email goes out with the first real login.
- **No `EXCEPTION WHEN OTHERS`** in the cron functions (CLAUDE.md, 00640). Emails go through `public.cron_http_post` (labels `sms-credit-alert`, `sms-login-alert`).
- **Out of scope**: backfilling the 2239 `sent` rows, a synthetic probe SMS, partial degradation (the +536 range), changing `send-sms-otp`.

## Changes after the area reviews (2026-11-28)

The three read-only reviewers (schema, edge functions, access and money) found no P0 or P1. Fixed:

- The panel saves values as text: the prefixes are also read as comma-separated text (with or without brackets), and the numbers go through `_sms_cfg_int`, which rounds a decimal and falls back to the default.
- `alert_sms_insufficient_credit` only takes a UUID that is already in `sms_deliveries`, and checks the recipients and the vault key before spending the cooldown. Before, anyone who read the webhook secret in the logs could put text in the email or in a public row, or mute the real alert.
- The request window counts 10-min windows that ended 10 min ago or more (the `:x5` runs counted 5-minute-old requests). Re-measured every 5 min: 1 false episode, first hit 21:50.
- `sms_balance_error` is telemetry too. `sms_balance_alerted_status` is seeded from `sms_balance_status`.
- `check-sms-balance`: a partial top-up moves the baseline (so a second exhaustion warns early), a failed sample or stamp write is a 502, and the recovery email no longer claims "back above the threshold" after a `short`.
- `process-sms-dlr` logs neither the phone number nor a multi-line request id.
- The panel lists the nine tunables with help in es/en/pt, and the health-check query counts the new failure statuses.

## Changes after cross-review round 1 (Codex, 2026-11-28)

Round 1 blocked three P1s, all reproduced:

- **R1**: a made-up receipt sent twice passed the request_id check, because the webhook's own upsert creates the row the check looked for.
- **R2**: a receipt that arrives before the sender records the send lost the alert.
- **R3**: a store demo login (its code is stored without an SMS) counted as an entry.

Fix:

- The credit alert trusts nothing in the receipt. `process-sms-dlr` asks `sms_credit_alert_due()`, reads the balance from D7 with our token (`_shared/d7-balance.ts`), and calls `alert_sms_insufficient_credit(request_id, balance)`.
  - Above `sms_balance_empty_usd`: no email and no cooldown spent.
  - Empty: it alerts. Unreadable (null): round 2 showed that a 503 from the balance endpoint let a made-up receipt alert, so a null now sends nothing either; check-sms-balance's 502 and the login watchdog cover that case.
  - The request id only goes in the email, and only as a UUID.
- `check_sms_login_flow` counts a verification only when a real send (`send-sms-otp:phone:` with `count >= 1`) in the 50 minutes before backs it.

## Changes after cross-review round 3 (Codex, 2026-11-28)

Round 3 (new cycle `sms-watchdogs-tg29-replan-1`, authorized by Eduardo) answered `APROVADO_COM_RESSALVAS`: no P0/P1, R1 to R3 closed, one P2.

- OBS-01: concurrent receipts each read the D7 balance (40 receipts, 40 reads), because `sms_credit_alert_due` only reads the state and the claim comes later. Fixed in `process-sms-dlr`: after the due check, a receipt takes the minute's read slot through the shared rate limiter (`d7-balance-read:credit-alert`, 1 per 60 s), separate from the alert cooldown. Tests: a burst of 40 reads the balance once and alerts once; an unread balance does not stop an empty one the next minute; inside the cooldown no slot is taken (mutation: limiter before the due check fails it).
- The open PR #1304 took 00709 first, so the migration and its rehearsal moved to 00710 (number only).

## Changes after cross-review round 4 (Codex, 2026-11-28)

Round 4 (`sms-watchdogs-tg29-replan-2`, authorized by Eduardo) answered `APROVADO_COM_RESSALVAS`: no P0/P1, OBS-01 and the renumber confirmed, two P2 in `check_sms_login_flow`, both fixed on Eduardo's choice:

- R1-01: the excluded prefixes applied to the requests but not to the entries, so a +536 entry cleared an outage of the watched numbers. Now the entries skip them too. Rehearsal L13.
- R1-02: the state flipped to failing before any email went out, so with no recipients or a failed send the alert was never repeated. Now `sms_login_alerted_status` keeps what the team was last told, set only when at least one email was queued. An alert whose emails all answered with an error (cron_http_calls against net._http_response) is sent again, at most every 10 min; one with no answer yet or a pruned answer counts as sent; a recovery is not sent for an outage nobody was told about. Rehearsal L14. Seven mutations, each caught.

## Files

- Create `supabase/migrations/00710_sms_watchdogs_credit_balance_logins.sql`: CHECK, `alert_sms_insufficient_credit`, `check_sms_login_flow`, `sms_balance_samples`, telemetry predicate, tunables, crons (login every 5 min, balance every 30 min).
- Create `supabase/tests/00710/{run.sh,scaffold.sql,tests.sql}`.
- Modify `supabase/functions/process-sms-dlr/index.ts`, create `supabase/functions/process-sms-dlr/index.test.ts`.
- Create `supabase/functions/_shared/sms-balance.ts` and `sms-balance.test.ts` (pure: spend, runway, level, alert decision), and `_shared/d7-balance.ts` (reads the D7 balance; used by both functions).
- Modify `supabase/functions/check-sms-balance/index.ts`, create `supabase/functions/check-sms-balance/index.test.ts`.
- Modify `packages/api/vitest.config.ts` (include the two handler test folders).

## Tasks

### Task 1: process-sms-dlr knows D7's failure statuses
- [ ] Test (red): an `insufficient_credit` DLR (any case) is stored with that status and calls `alert_sms_insufficient_credit` with the request id. `not_reachable`/`spam_content` are stored as such. An unrecognized status logs its raw value and does not overwrite `sent`. `delivered` is never downgraded. A 23514 on the upsert retries with `failed`. A missing RPC (`PGRST202`) still returns 200.
- [ ] Implement, run `pnpm --filter @tricigo/api exec vitest run ../../supabase/functions/process-sms-dlr`, commit.

### Task 2: balance spend, runway and alert decision (pure)
- [ ] Test (red) `_shared/sms-balance.test.ts`: hourly spend from the sample closest to 60 min ago; a top-up in between breaks it; daily spend needs ≥4.8 h without a top-up; the four levels; the alert decision (escalation, no email on de-escalation, recovery, reminders 24 h / 2 h, missing `alerted_status` falls back to the previous status).
- [ ] Implement, run, commit.

### Task 3: check-sms-balance uses samples and the new levels
- [ ] Test (red) `check-sms-balance/index.test.ts`: inserts a sample and prunes the ones older than 8 days; a $5/h spend with $12 left reports `short` and emails; `alerted_status` is written only when an email went out; `sms_balance_detail` holds the spend.
- [ ] Implement, run, commit.

### Task 4: migration 00710 and its rehearsal
- [ ] Scaffold with the live bodies (`cron_http_post` md5 `15d9ded4…`, `_platform_config_is_telemetry` md5 `f9a57161…`), the CHECK as in prod and stubs for `cron`, `net` and the vault key.
- [ ] Checks (red without the migration):
  - L1: ≥5 phones, no verification, so `failing` and one email per recipient.
  - L2: a second run sends nothing.
  - L3: one verification, so `ok` and a recovery email.
  - L4: few requests keep the state.
  - L5: `+536` does not count.
  - L6: a paused OTP adds no requests.
  - C1: first credit alert emails; C2: a second one inside the cooldown does not; C3: after the cooldown it does.
  - S1: the new statuses pass the CHECK and a bad one does not.
  - S2: `sms_balance_samples` is service_role only.
  - S3: `sms_balance_usd` is telemetry and `sms_balance_alert_usd` is not.
  - G1: anon and authenticated cannot run the functions.
  - J1: crons scheduled.
  - E1: neither function has an `EXCEPTION` block.
  - Negative tests of the migration's own md5 guards.
- [ ] `run.sh none` exits 1, `run.sh <file>` exits 0 (twice, and from a CRLF copy). Commit.

### Task 5: verification and PR
- [ ] `pnpm check:migration-grants`, `pnpm --filter @tricigo/utils test` (tuteo guard), `pnpm check-types`, the vitest folders, `pnpm review:areas`.
- [ ] Rehearsal in prod inside one `DO` block that ends in an exception (nothing stays): apply the migration, run `check_sms_login_flow` with fake requests and no verifications, check that `net.http_request_queue` got the emails, run `alert_sms_insufficient_credit` twice.
- [ ] Cross review, PR with the template. Deploy order, each step with Eduardo's OK: migration, merge, then deploy `process-sms-dlr` (`verify_jwt=false`) and `check-sms-balance` (`verify_jwt=true`) from a LF export of master.

## Follow-up after #1305 (2026-11-29)

#1305 was merged and 00710 applied in prod (`20261129023933`) before the Edge Functions were deployed. The Codex bot left two P2 findings on it; both are fixed before the deploy, in a new PR.

### Task 6: a partial top-up restarts the balance reminders
- `decideBalanceAlert` returned `reminder` on the run that lowers the baseline whenever the last email was older than the new level's interval (an `empty` balance topped up into `low` with an old email). Now that run returns no email and `restartReminders: true`, and `check-sms-balance` stores `sms_balance_alerted_at` with the new baseline. The next email is the next time it gets worse, or the new level's reminder once its interval has passed since the top-up.
- Tests: `_shared/sms-balance.test.ts` (the quiet run, however old the last email is) and `check-sms-balance/index.test.ts` (no email on the top-up run nor 30 min later, the `low` reminder 24 h after the top-up, a lost stamp is a 502). Red before the change.

### Task 7: 00712, an outage alert that failed never announces its recovery
- `check_sms_login_flow` (00710) checked whether the last alert was delivered only once it was 10 min old. If every email of the outage alert failed at once and someone entered on the next run, it sent the recovery of an outage nobody had heard of and overwrote the failed alert's record.
- 00712 checks delivery on every run. The 10 min only hold back resending the same alert; when the status already changed, the failed alert is dropped at once. It refuses a body that is not 00710's (md5 `60d6485f…`, measured in prod) nor its own.
- Rehearsal `supabase/tests/00712/run.sh`: the scaffold is 00710's plus 00710 itself (the md5 is checked), and the tests are 00710's login checks plus G0, L15 and L16. `run.sh none` fails G0, L15 and L16; the migration passes twice, from a CRLF copy, and refuses an unknown body. Five mutations of the change (no brake, the 00710 gate, the brake inverted, a 5-min brake, a failed recovery read as `unknown`) each fail it.
- Order: 00712 does not depend on the Edge Functions. Each step still needs Eduardo's OK: push, PR, applying 00712, merge, deploying `process-sms-dlr` (`verify_jwt=false`) and `check-sms-balance` (`verify_jwt=true`) from a LF export of master.
