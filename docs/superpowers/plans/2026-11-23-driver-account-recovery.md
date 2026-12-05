# Driver Account Recovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop drivers from landing in an empty second account (new number or Google), let them recover their old account, let support move an account to a new number, and make email confirmation require the session.

**Architecture:** One migration (00706) adds a signup-conflict RPC, a one-carnet-per-profile trigger and an email-code table with issue/check functions (service role only). Two new Edge Functions (`email-code`, `move-driver-phone`) do the session checks, send mail and move numbers; the empty-account check and deletion live in a shared, testable module. The driver app calls the RPC before any onboarding SMS and adds a recovery screen and a code-based email confirmation; the panel gets a carnet check before approval, a duplicate warning and a "Pasar a otro número" button.

**Tech Stack:** Postgres 16 / Supabase (plpgsql, pgcrypto), Deno Edge Functions (tested with vitest from `packages/api`), Expo Router + React Native (driver app), Next.js 15 (admin panel), i18next.

Spec: `docs/superpowers/specs/2026-11-23-driver-account-recovery-design.md`.

**Nothing in this plan touches production.** No `apply_migration`, no function deploy, no OTA, no push, no merge. Each of those needs the owner's explicit OK later.

## Status and handoff (2026-11-25)

Every task below is implemented and committed on `feat/driver-account-recovery`; a code review ran and its findings were fixed (commits `62ba6c26`..`b5cbbd4a`). Pushed 2026-11-26 as PR #1289 (open, not merged). The PR gate waits for the cross-review line (`cross-review-tricigo`), which could not run on the machine that opened the PR: neither the personal `cross-review` runner nor the Codex CLI is installed there. The rest of the description passes the gate.

- **Renumbered 00699 -> 00706** (`ac3934a7`): master took 00699 (#1270, applied in prod) and 00700-00704 while the branch was open, and the open PR #1287 holds 00705. Only the number changed.
- **master merged in** (`84c9af91`, no conflicts). An OTA from this branch must include master, or it rolls back master's fixes on the phones.
- **Rehearsal runner** (`1908f0b9`): exits 2 when the database stops answering, so CI never takes a lost connection for the expected RED (the rule master adopted in #1279/#1281).
- **Verified after the merge:** `pnpm check-types` passes; vitest utils 1461, api 1878, driver 260, all green; rehearsal without the migration exits 1 with 32 FAIL lines, with it 44/44; `check:migration-grants`, `check:i18n` and `check:ef-imports` pass.
- **Decided 2026-11-26 (owner):** admins and operators can move any driver to another number, with or without a balance. No code change. To offset the risk, the support guide (`docs/SOPORTE_CUENTAS_CONDUCTORES.md`) asks for two checks first: contact the old number and get a photo holding the carnet.
- **Known gap in staff mode:** if `setPhone` fails after the empty account is deleted (`phone_move_failed`), retrying at once answers `number_not_verified`, because no account holds the number any more. It works again after the driver signs in once more with the new number. Since 2026-11-26 the panel text says exactly that (es/en/pt), and the dialog drops the preview so support starts again from "Revisar número".
- **Next steps, each with the owner's explicit OK:** for phone testing, apply 00706 (the carnet trigger last), deploy `email-code` and `move-driver-phone`, then the driver OTA and the panel. Test with the demo accounts.
- **Not done on purpose:** the passenger app and the web still confirm the email by link.

### Zone reviews and fixes (2026-11-27)

The five reviewer agents (access, dispatch, edge-functions, money, schema) ran on `8592f91a`. No P0. What they found, and what changed:

- **P1 (dispatch): a moved phone stayed online and kept its push token.** `_revoke_user_sessions` now also takes the driver offline (`is_online`, `auto_offline_at`, as 00629) and deletes the account's `user_devices`. Rehearsal R1.
- **P2 (edge-functions): the old number could never open an account again.** The account kept the login address `phone_<old>@tricigo.app`, so `verify-otp` answered `account_conflict` for that number forever. `setPhone` now moves a synthetic login address with the number, and falls back to the phone alone if GoTrue refuses it.
- **P2 (access and schema): carnet squatting and an unlimited "is this carnet taken?" check.** Owner decision: drafts (`pending_verification`) and rejected profiles hold no carnet. The trigger runs on `identity_number` and `status`, checks when a profile is submitted or its carnet changes, rejects a malformed carnet at submission, and never refuses a rejection. `_driver_identity_owner` and the signup check ignore drafts. Rehearsal T1–T13.
- **P2 (access): a failed sign-out did not stop the move**, and **P3: recover signed the old account out before a deletion that could still fail.** New order in both modes: delete the empty account, then sign out (fatal: `revoke_failed`), then set the number. Recover checks the caller's account before spending the code.
- **P2 (access and edge-functions): audit rows could fail without a trace.** The inserts check `{ error }` and log who moved whom.
- **P2 (access): the two functions were not in the review map's access area.** Added to `docs/review/areas.json`.
- **P2 (money): an operator, who has no money role, could move a driver with a balance to their own SIM and gift it away.** Owner decision: a move made by support freezes the account's gifts for 72 hours (`account_gift_freezes` + `trg_wallet_transfers_gift_freeze`), and both modes send an SMS to the old number. Rehearsal R2–R5.
- **P2 (dispatch): after a recovery on a bad connection, an approved driver landed in the registration form.** The screen uses `getProfileResilient`; on failure it drops the deleted account's draft and leaves the layout's spinner and retry to it. The cached profile is used only for its own account, an approved driver found in onboarding goes home, and the one-time sign-in is retried once.
- **P3, all fixed:** a driver on a trip (`driver_on_trip`) or blocked (`driver_blocked`) is never moved; an account with payments, a company or a block is not empty; wallets are checked one by one; prepare's refusals come back as their reason; two taps issue one code (advisory lock); confirmation codes capped per address; expired codes pruned; own-carnet upsert and the duplicate pairs' own carnet pass; `send_confirm` fails closed and caps lookups per account; delivery results are logged; untested checks got tests.
- **Left as accepted risks:** the ~100 ms race between the empty-account check and `prepare_account_deletion` (same as `admin-delete-pending-account`); recovery accepts a link-confirmed email (the passenger app and the web still confirm by link); the phone suffix in the signup check is returned even when the account is not recoverable (spec §1).
- **Codex round 1 did not finish (2026-11-27):** twice OpenAI's filter stopped the Codex CLI with "This content was flagged for possible cybersecurity risk" (after ~150k and ~184k tokens), with no verdict; an operational failure does not count as a round. Before that, the second try had run every suite and the rehearsal and was looking into a trip accepted between the Edge Function's trip check and the sign-out. Fixed: `_revoke_user_sessions` checks for a trip again under the driver row's lock and refuses with `driver_on_trip` before anything is signed out (rehearsal R0; panel and app show it).
- **Codex round 1, third try (2026-11-27, on `03201c3a`):** stopped again by the same filter (~178k tokens), no verdict. Before that it reproduced with two sessions that the row lock alone does not stop an accept in flight: `accept_ride_v2` locks the ride and the offer and reads the driver row without a lock, so the sign-out did not see the uncommitted trip and returned success. Fixed: `_revoke_user_sessions` first expires the driver's pending offers, then locks the driver row, then checks for a trip, the same lock order as an accept (ride, offer, then the driver row through `ride_offers_refresh_acceptance`). Rehearsal R0c (accept in flight: `driver_on_trip`), R0d (accept during the sign-out: no pending offer), R1b (only that driver's offers end). Without the expiry R0c and R0d fail; with the driver row locked before the offers, the accept dies in a deadlock.
- **Fourth try (2026-11-27, on `7279d5fb`, `--effort medium`):** stopped by the same filter after ~147k tokens, no verdict and no new finding (it had passed the 70 rehearsal cases and the suites, and was looking at the old session after a recovery). This block is a known Codex issue since 2026-11-01 (openai/codex#55202, #64217); Daybreak access is reported not to remove it (#53144). Next: Eduardo runs the round with his account.
- **Master merged in (2026-11-28 `9cc43750`, `cfe6b82a`, `7666d20b`; 2026-12-05 `03bdca2b`):** conflicts only in the panel's `admin.json`, the onboarding import and `packages/api/vitest.config.ts`, each kept from both sides. Master's new migrations (00705, 00707, 00708, 00709, 00710, 00712) redefine none of the functions 00706 creates. `raise_ride_fare` (00708) expires a ride's offers and re-dispatches it, locking the ride, then its offers, then the driver row (through `ride_offers_refresh_acceptance`), the same order as `accept_ride_v2`; `_revoke_user_sessions` never locks a ride, so a raise can make the sign-out wait but they cannot deadlock. A raise that commits before the sign-out reads the offers leaves the offer pending, and the sign-out expires it; one that re-arms it while the sign-out runs can leave it pending, and `accept_ride_v2` refuses it because the driver is offline (the residual already in CLAUDE.md); one that runs after the sign-out does not re-arm it. Not covered by the rehearsal (the scaffold has no `raise_ride_fare`). The single SMS sender (#1310) left the `send-sms` request as it was (`user_id`, `phone`, `body`, `event_type`), so `move-driver-phone`'s notice to the old number needs no change; 00709 (driver documents write-once) touches no upload this branch changes.
- **Verified:** rehearsal 70/70 with the migration, 50 FAIL without; removing either advisory lock makes T13 or E19 fail; `pnpm check-types`, `pnpm lint`, `check:i18n`, `check:migration-grants`, `check:ef-imports` pass; vitest api 121 files, utils 76, driver 31, all green; the two functions type-check with `tsc` (Deno is not installed).

---

## File map

| File | Responsibility |
|---|---|
| `supabase/migrations/00706_driver_account_recovery.sql` | RPC `check_driver_signup_conflicts`, trigger `trg_driver_profiles_unique_identity`, table `account_email_codes` + salt, `email_code_issue`, `email_code_check`, helpers |
| `supabase/tests/00706/{run.sh,scaffold.sql,seed.sql}` | Local rehearsal (RED without, GREEN with, x2, CRLF copy, negative self-check proofs) |
| `supabase/functions/_shared/empty-account.ts` (+ `.test.ts`) | Is an account empty, and delete it (prepare_account_deletion + storage + GoTrue) |
| `supabase/functions/_shared/code-mail.ts` (+ `.test.ts`) | HTML of the code email (escaped) |
| `supabase/functions/email-code/index.ts` (+ `index.test.ts`) | `send_confirm`, `verify_confirm`, `send_recovery` |
| `supabase/functions/move-driver-phone/index.ts` (+ `index.test.ts`) | `recover` and `staff` modes |
| `supabase/config.toml` | `[functions.email-code]`, `[functions.move-driver-phone]` |
| `packages/api/vitest.config.ts` | include the two new handler test folders |
| `packages/types/src/driver-recovery.ts` | `SignupConflicts`, `EmailCodeResult` types |
| `packages/utils/src/driverRecovery.ts` (+ test) | `signupConflictAction`, `emailCodeErrorKey` |
| `packages/api/src/services/driver.service.ts` | `checkSignupConflicts` |
| `packages/api/src/services/auth.service.ts` | `sendEmailCode`, `verifyEmailCode`, `sendRecoveryCode`, `recoverDriverAccount` |
| `packages/api/src/services/admin.service.ts` | `getIdentityDuplicates`, `moveDriverToPhone` |
| `apps/driver/src/components/SignupConflictModal.tsx` | The two blocking screens |
| `apps/driver/app/onboarding/recover-account.tsx` | Recovery with the email code |
| `apps/driver/src/components/EmailCodeSheet.tsx` | Code input for email confirmation |
| `apps/driver/app/onboarding/personal-info.tsx` | Call the check before `linkPhone` |
| `apps/driver/src/hooks/useEmailConfirmation.ts` | Codes instead of links |
| `apps/driver/app/(tabs)/index.tsx`, `(tabs)/profile.tsx`, `profile/edit.tsx`, `onboarding/review.tsx` | Open the code sheet |
| `apps/driver/app/(auth)/login.tsx`, `(auth)/email-login.tsx` | Prefill phone; honest copy |
| `packages/i18n/src/locales/{es,en,pt}/driver.json`, `common.json`, `admin.json` | Copy |
| `apps/admin/src/app/drivers/[id]/page.tsx` + `apps/admin/src/components/drivers/MoveDriverPhoneDialog.tsx` | Carnet check, duplicate warning, move button |

---

### Task 1: Local Postgres for rehearsals

There is no Postgres on this PC. CLAUDE.md § "En Windows, sin sandbox" describes the portable EnterpriseDB binaries (`postgresql-16.14-1-windows-x64-binaries.zip`, ~326 MB, from `get.enterprisedb.com`).

- [ ] **Step 1: Ask the owner before downloading** (file name, source, size). If declined, skip Tasks 2's run steps and record that the migration was not rehearsed.
- [ ] **Step 2: Download into the scratchpad and extract** `pgsql/bin pgsql/lib pgsql/share` with `tar.exe -xf`.
- [ ] **Step 3: Start a cluster on a free port**

```bash
SP="<scratchpad>"; BIN="$SP/pgsql/bin"
netstat -ano | grep LISTENING | grep -E ':54(3[3-9]|4[0-9]) ' || true   # pick a port not listed
"$BIN/initdb" -D "$SP/pgdata" -U pgtest -A trust -E UTF8 --no-locale
"$BIN/pg_ctl" -D "$SP/pgdata" -o "-p 5447 -c listen_addresses=127.0.0.1" -l "$SP/pg.log" -w start   # runs in background
"$BIN/pg_ctl" -D "$SP/pgdata" status
```

Expected: `server is running`. Confirm the PID on port 5447 is the first line of `pgdata/postmaster.pid`.

- [ ] **Step 4: Check pgcrypto is available**: `"$BIN/psql" -h 127.0.0.1 -p 5447 -U pgtest -d postgres -c "CREATE EXTENSION IF NOT EXISTS pgcrypto"` → `CREATE EXTENSION`.

---

### Task 2: Migration 00706 — check, trigger, email codes

**Files:**
- Create: `supabase/migrations/00706_driver_account_recovery.sql`
- Create: `supabase/tests/00706/scaffold.sql`, `supabase/tests/00706/tests.sql`, `supabase/tests/00706/run.sh`

- [ ] **Step 1: Re-check the number is free** (master + every open PR):

```bash
git fetch origin master
git ls-tree origin/master supabase/migrations/ | awk -F'\t' '{print $2}' | sort -r | head -3
for pr in $(gh pr list --state open --json number --jq '.[].number'); do gh pr view $pr --json files --jq '.files[].path' | grep supabase/migrations; done
```

Expected: newest on master `00698_…`, no open PR with `00706`. If taken, use the next free number everywhere in this plan.

- [ ] **Step 2: Capture the live bodies the migration depends on** into the scaffold, byte for byte (`pg_get_functiondef` via MCP `execute_sql`, read-only): `public._normalize_cuban_phone(text)`, `public._user_id_by_verified_phone(text)`, `public._user_mailable_email(uuid)`, `public.check_rate_limit(text,integer,integer)`. Plus minimal tables: `auth.users (id, phone, phone_confirmed_at, email, email_confirmed_at, banned_until)`, `auth.identities (user_id, provider, identity_data jsonb)`, `public.users (id, role text, is_active, email, email_verified_at, phone, full_name)`, `public.driver_profiles (id, user_id, status text, identity_number, created_at)`, `public.rate_limits` as in prod (`\d public.rate_limits`), roles `anon`, `authenticated`, `service_role`, a non-superuser owner `postgres`, `auth.uid()` reading `request.jwt.claim.sub`. Reuse `supabase/tests/00664/scaffold.sql` and `supabase/tests/00635/` pieces where they already match prod; add a header comment with the md5 of every copied body.

- [ ] **Step 3: Write the failing tests** in `supabase/tests/00706/tests.sql` (one `SELECT` per case, `run.sh` compares the output):

```sql
-- seed: D1 old driver (approved, phone +5355550171 confirmed, carnet 85010112345, email ok@x.com mailable),
--       N1 new empty account (phone +5355550134 confirmed), G1 google-only empty account (no phone)
-- C1 phone taken
SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub', :'G1', true);
SELECT (public.check_driver_signup_conflicts('+5355550171', NULL))->>'phone_taken';           -- true
-- C2 own number is not taken
SELECT set_config('request.jwt.claim.sub', :'N1', true);
SELECT (public.check_driver_signup_conflicts('+5355550134', NULL))->>'phone_taken';           -- false
-- C3 carnet taken, suffix, masked email, recoverable
SELECT r->>'identity_taken', r->>'phone_suffix', r->>'email_masked', r->>'recoverable'
FROM (SELECT public.check_driver_signup_conflicts(NULL, '85010112345') r) s;                  -- true|71|ok…@x.com|true
-- C4 own profile does not count
SELECT set_config('request.jwt.claim.sub', :'D1', true);
SELECT (public.check_driver_signup_conflicts(NULL, '85010112345'))->>'identity_taken';        -- false
-- C5 anon gets nothing
RESET ROLE; SET LOCAL ROLE anon;
SELECT has_function_privilege('anon', 'public.check_driver_signup_conflicts(text,text)', 'EXECUTE'); -- false
-- C6 11th call in an hour -> rate_limited
-- T1 trigger: N1 inserting a profile with D1's carnet -> ERROR DETAIL identity_number_taken
-- T2 trigger: existing duplicate pair re-saving its own carnet -> no error
-- T3 trigger: carnet change to a free one -> ok; to a taken one -> identity_number_taken
-- E1 email_code_issue(N1,'recover_account','85010112345') -> result issued, email ok@x.com, 6-digit code
-- E2 email_code_check(N1,'recover_account',<wrong>) x5 -> wrong_code(4..1) then locked
-- E3 issue again after 60 s cooldown (fake now via a fresh row) -> new code; check right code -> ok, target D1, row gone
-- E4 issue('confirm_email') for an account whose email is phone_…@tricigo.app -> no_email
-- E5 authenticated cannot execute email_code_issue / email_code_check; service_role can
-- E6 account_email_codes and its salt: RLS on, no policies, no privileges for anon/authenticated
```

Write each case in full in the file (seed `INSERT`s first). Expected values are the trailing comments.

- [ ] **Step 4: Write `run.sh`** following `supabase/tests/00664/run.sh` (same `ok/ko/val/fresh/apply_err` helpers, `PGBIN`/`PGPORT`/`PYTHON` overridable, `tr -d '\r'` on every psql output). Modes: `none` (scaffold + seed + tests, expect the 00706 cases to FAIL) and `<migration path>` (apply twice, then tests, then a CRLF copy into a fresh DB, then negative proofs: for each self-check in the migration, break its invariant in a fresh DB and expect the migration to abort).

- [ ] **Step 5: Run RED**: `PGBIN=$BIN PGPORT=5447 PYTHON=python bash supabase/tests/00706/run.sh none` → every 00706 case FAIL (functions missing).

- [ ] **Step 6: Write the migration**

```sql
-- 00706_driver_account_recovery.sql
-- Spec: docs/superpowers/specs/2026-11-23-driver-account-recovery-design.md
-- 1. public._identity_key, public._mask_email, public._driver_identity_owner (helpers)
-- 2. public.check_driver_signup_conflicts(text, text): authenticated, 10/h
-- 3. public.tg_driver_profiles_unique_identity + trigger (one carnet per driver profile)
-- 4. public.account_email_codes, public.account_email_code_salt (lock tables)
-- 5. public._email_code_hash, public.email_code_issue, public.email_code_check (service_role)
-- 6. Grants and self-checks

DO $guard$
BEGIN
  IF to_regprocedure('public._user_id_by_verified_phone(text)') IS NULL
     OR to_regprocedure('public._user_mailable_email(uuid)') IS NULL
     OR to_regprocedure('public.check_rate_limit(text, integer, integer)') IS NULL THEN
    RAISE EXCEPTION '00706: needs _user_id_by_verified_phone (00598), _user_mailable_email (00635), check_rate_limit';
  END IF;
  IF to_regprocedure('extensions.gen_random_bytes(integer)') IS NULL
     OR to_regprocedure('extensions.hmac(text, text, text)') IS NULL THEN
    RAISE EXCEPTION '00706: needs pgcrypto in schema extensions';
  END IF;
END
$guard$;

-- 1. Helpers ---------------------------------------------------------------------------
-- The carnet as digits; NULL unless it has exactly 11 (all 256 stored ones do, 2026-11-23).
CREATE OR REPLACE FUNCTION public._identity_key(p text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN length(d) = 11 THEN d END
  FROM (SELECT regexp_replace(coalesce(p, ''), '\D', '', 'g') AS d) s
$$;

-- 'ab…@domain' (one letter when the local part has two or fewer).
CREATE OR REPLACE FUNCTION public._mask_email(p text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN p IS NULL OR position('@' IN p) < 2 THEN NULL
    ELSE left(split_part(p, '@', 1), CASE WHEN length(split_part(p, '@', 1)) > 2 THEN 2 ELSE 1 END)
         || '…@' || split_part(p, '@', 2) END
$$;

-- The other driver profile holding this carnet: approved first, then the newest.
CREATE OR REPLACE FUNCTION public._driver_identity_owner(p_identity text, p_exclude_user uuid)
RETURNS TABLE (user_id uuid, driver_profile_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_catalog AS $$
  SELECT dp.user_id, dp.id
  FROM public.driver_profiles dp
  WHERE public._identity_key(p_identity) IS NOT NULL
    AND public._identity_key(dp.identity_number) = public._identity_key(p_identity)
    AND dp.user_id IS DISTINCT FROM p_exclude_user
  ORDER BY (dp.status::text = 'approved') DESC, dp.created_at DESC
  LIMIT 1
$$;

CREATE INDEX IF NOT EXISTS idx_driver_profiles_identity_key
  ON public.driver_profiles (public._identity_key(identity_number));

-- 2. Signup conflict check -------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_driver_signup_conflicts(p_phone text, p_identity text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_limit  record;
  v_holder uuid;
  v_owner  uuid;
  v_suffix text;
  v_mail   text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('error', 'not_authenticated');
  END IF;
  SELECT * INTO v_limit FROM public.check_rate_limit('signup-conflicts:' || v_uid::text, 10, 3600);
  IF NOT v_limit.allowed THEN
    RETURN jsonb_build_object('error', 'rate_limited');
  END IF;

  IF p_phone IS NOT NULL THEN
    v_holder := public._user_id_by_verified_phone(p_phone);
  END IF;

  SELECT o.user_id INTO v_owner FROM public._driver_identity_owner(p_identity, v_uid) o;
  IF v_owner IS NOT NULL THEN
    SELECT right(au.phone, 2) INTO v_suffix
    FROM auth.users au WHERE au.id = v_owner AND au.phone_confirmed_at IS NOT NULL AND au.phone <> '';
    v_mail := public._user_mailable_email(v_owner);
  END IF;

  RETURN jsonb_build_object(
    'phone_taken', v_holder IS NOT NULL AND v_holder <> v_uid,
    'identity_taken', v_owner IS NOT NULL,
    'phone_suffix', v_suffix,
    'email_masked', public._mask_email(v_mail),
    'recoverable', v_mail IS NOT NULL);
END;
$$;

-- 3. One carnet per driver profile -----------------------------------------------------
-- SECURITY DEFINER: the writer (a driver) cannot see other profiles through RLS.
CREATE OR REPLACE FUNCTION public.tg_driver_profiles_unique_identity()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $$
DECLARE
  v_key text := public._identity_key(NEW.identity_number);
BEGIN
  IF v_key IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND v_key IS NOT DISTINCT FROM public._identity_key(OLD.identity_number) THEN
    RETURN NEW;  -- existing duplicate pairs keep saving their own value
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('driver-identity:' || v_key));
  IF EXISTS (SELECT 1 FROM public.driver_profiles d
             WHERE d.id <> NEW.id AND public._identity_key(d.identity_number) = v_key) THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'Ese carnet ya está en otra cuenta de conductor. Escríbenos por WhatsApp y te ayudamos a recuperarla.',
      DETAIL  = 'identity_number_taken';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_driver_profiles_unique_identity ON public.driver_profiles;
CREATE TRIGGER trg_driver_profiles_unique_identity
  BEFORE INSERT OR UPDATE OF identity_number ON public.driver_profiles
  FOR EACH ROW EXECUTE FUNCTION public.tg_driver_profiles_unique_identity();

-- 4. Email codes -----------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.account_email_codes (
  requester_id   uuid NOT NULL,
  purpose        text NOT NULL CHECK (purpose IN ('confirm_email', 'recover_account')),
  target_user_id uuid NOT NULL,
  email          text NOT NULL,
  code_hash      text NOT NULL CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  attempts       smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  expires_at     timestamptz NOT NULL,
  sent_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (requester_id, purpose)
);
ALTER TABLE public.account_email_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_email_codes FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.account_email_codes TO service_role;

CREATE TABLE IF NOT EXISTS public.account_email_code_salt (
  id   smallint PRIMARY KEY CHECK (id = 1),
  salt text NOT NULL CHECK (salt ~ '^[0-9a-f]{64}$')
);
ALTER TABLE public.account_email_code_salt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_email_code_salt FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.account_email_code_salt TO service_role;
INSERT INTO public.account_email_code_salt (id, salt)
VALUES (1, encode(extensions.gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

-- 5. Issue and check -------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._email_code_hash(p_requester uuid, p_purpose text, p_code text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_catalog AS $$
  SELECT encode(extensions.hmac(p_requester::text || ':' || p_purpose || ':' || p_code, s.salt, 'sha256'), 'hex')
  FROM public.account_email_code_salt s WHERE s.id = 1
$$;

-- {result: issued, code, email, email_masked, expires_in_s} or {result: bad_purpose|not_found|
-- no_email|already_confirmed|cooldown|too_many_hour|too_many_day[, retry_after_s]}.
CREATE OR REPLACE FUNCTION public.email_code_issue(p_requester uuid, p_purpose text, p_identity text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $$
DECLARE
  v_target uuid;
  v_email  text;
  v_prev   public.account_email_codes;
  v_limit  record;
  v_bytes  bytea;
  v_n      bigint;
  v_code   text;
BEGIN
  IF p_purpose = 'confirm_email' THEN
    v_target := p_requester;
    SELECT u.email INTO v_email FROM public.users u WHERE u.id = p_requester;
    IF v_email IS NULL OR v_email ~ '@tricigo\.(app|system)$' THEN
      RETURN jsonb_build_object('result', 'no_email');
    END IF;
    IF EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_requester AND u.email_verified_at IS NOT NULL) THEN
      RETURN jsonb_build_object('result', 'already_confirmed');
    END IF;
  ELSIF p_purpose = 'recover_account' THEN
    SELECT o.user_id INTO v_target FROM public._driver_identity_owner(p_identity, p_requester) o;
    IF v_target IS NULL THEN
      RETURN jsonb_build_object('result', 'not_found');
    END IF;
    v_email := public._user_mailable_email(v_target);
    IF v_email IS NULL THEN
      RETURN jsonb_build_object('result', 'no_email');
    END IF;
  ELSE
    RETURN jsonb_build_object('result', 'bad_purpose');
  END IF;

  SELECT * INTO v_prev FROM public.account_email_codes
   WHERE requester_id = p_requester AND purpose = p_purpose;
  IF FOUND AND v_prev.sent_at > now() - interval '60 seconds' THEN
    RETURN jsonb_build_object('result', 'cooldown',
      'retry_after_s', greatest(1, ceil(extract(epoch FROM (v_prev.sent_at + interval '60 seconds' - now()))))::integer);
  END IF;
  SELECT * INTO v_limit FROM public.check_rate_limit('email-code-hour:' || p_requester::text, 3, 3600);
  IF NOT v_limit.allowed THEN
    RETURN jsonb_build_object('result', 'too_many_hour',
      'retry_after_s', greatest(1, ceil(extract(epoch FROM (v_limit.reset_at - now()))))::integer);
  END IF;
  SELECT * INTO v_limit FROM public.check_rate_limit('email-code-day:' || p_requester::text, 10, 86400);
  IF NOT v_limit.allowed THEN
    RETURN jsonb_build_object('result', 'too_many_day',
      'retry_after_s', greatest(1, ceil(extract(epoch FROM (v_limit.reset_at - now()))))::integer);
  END IF;

  -- Same unbiased draw as 00664.
  LOOP
    v_bytes := extensions.gen_random_bytes(4);
    v_n := (get_byte(v_bytes, 0)::bigint << 24) + (get_byte(v_bytes, 1)::bigint << 16)
         + (get_byte(v_bytes, 2)::bigint << 8) + get_byte(v_bytes, 3)::bigint;
    EXIT WHEN v_n < 4294000000;
  END LOOP;
  v_code := lpad((v_n % 1000000)::text, 6, '0');

  INSERT INTO public.account_email_codes
    (requester_id, purpose, target_user_id, email, code_hash, attempts, expires_at, sent_at)
  VALUES (p_requester, p_purpose, v_target, v_email,
          public._email_code_hash(p_requester, p_purpose, v_code), 0, now() + interval '10 minutes', now())
  ON CONFLICT (requester_id, purpose) DO UPDATE
    SET target_user_id = EXCLUDED.target_user_id, email = EXCLUDED.email, code_hash = EXCLUDED.code_hash,
        attempts = 0, expires_at = EXCLUDED.expires_at, sent_at = EXCLUDED.sent_at;

  RETURN jsonb_build_object('result', 'issued', 'code', v_code, 'email', v_email,
    'email_masked', public._mask_email(v_email), 'expires_in_s', 600);
END;
$$;

-- {result: ok, target_user_id, email} (the code is deleted: single use) or
-- {result: no_code|locked|code_expired|wrong_code[, attempts_left]}.
CREATE OR REPLACE FUNCTION public.email_code_check(p_requester uuid, p_purpose text, p_code text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $$
DECLARE
  v_row      public.account_email_codes;
  v_attempts integer;
BEGIN
  SELECT * INTO v_row FROM public.account_email_codes
   WHERE requester_id = p_requester AND purpose = p_purpose FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'no_code');
  END IF;
  IF v_row.attempts >= 5 THEN
    RETURN jsonb_build_object('result', 'locked');
  END IF;
  IF v_row.expires_at <= now() THEN
    RETURN jsonb_build_object('result', 'code_expired');
  END IF;
  IF coalesce(p_code, '') ~ '^[0-9]{6}$'
     AND public._email_code_hash(p_requester, p_purpose, p_code) = v_row.code_hash THEN
    DELETE FROM public.account_email_codes WHERE requester_id = p_requester AND purpose = p_purpose;
    RETURN jsonb_build_object('result', 'ok', 'target_user_id', v_row.target_user_id, 'email', v_row.email);
  END IF;
  UPDATE public.account_email_codes SET attempts = attempts + 1
   WHERE requester_id = p_requester AND purpose = p_purpose
  RETURNING attempts INTO v_attempts;
  IF v_attempts >= 5 THEN
    RETURN jsonb_build_object('result', 'locked');
  END IF;
  RETURN jsonb_build_object('result', 'wrong_code', 'attempts_left', 5 - v_attempts);
END;
$$;

-- 6. Grants and self-checks ------------------------------------------------------------
REVOKE ALL ON FUNCTION public._identity_key(text), public._mask_email(text),
  public._driver_identity_owner(text, uuid), public.check_driver_signup_conflicts(text, text),
  public.tg_driver_profiles_unique_identity(), public._email_code_hash(uuid, text, text),
  public.email_code_issue(uuid, text, text), public.email_code_check(uuid, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._identity_key(text) TO authenticated, service_role;  -- used by the index and the trigger
GRANT EXECUTE ON FUNCTION public.check_driver_signup_conflicts(text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.email_code_issue(uuid, text, text), public.email_code_check(uuid, text, text)
  TO service_role;

DO $check$
DECLARE v_fn regprocedure; v_tbl regclass;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY['public.account_email_codes', 'public.account_email_code_salt']::regclass[] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = v_tbl)
       OR EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = v_tbl)
       OR has_table_privilege('anon', v_tbl, 'SELECT') OR has_table_privilege('authenticated', v_tbl, 'SELECT') THEN
      RAISE EXCEPTION '00706: % must be a lock table', v_tbl;
    END IF;
  END LOOP;
  FOREACH v_fn IN ARRAY ARRAY['public.email_code_issue(uuid, text, text)', 'public.email_code_check(uuid, text, text)',
                              'public._email_code_hash(uuid, text, text)', 'public._driver_identity_owner(text, uuid)']::regprocedure[] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00706: % must not be callable by clients', v_fn;
    END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.check_driver_signup_conflicts(text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION '00706: anon must not call check_driver_signup_conflicts';
  END IF;
  IF (SELECT tgname FROM pg_trigger
      WHERE tgrelid = 'public.driver_profiles'::regclass AND NOT tgisinternal
        AND tgtype & 2 = 2 AND tgtype & 16 = 16
      ORDER BY tgname DESC LIMIT 1) IS DISTINCT FROM 'trg_driver_profiles_unique_identity' THEN
    RAISE EXCEPTION '00706: the carnet trigger must be the last BEFORE UPDATE trigger of driver_profiles';
  END IF;
END
$check$;
```

Note: `has_function_privilege` with `PUBLIC` revoked and `anon` lacking a grant covers the default `EXECUTE TO PUBLIC` of new functions. `pnpm check:migration-grants` must pass (both tables have `service_role`).

- [ ] **Step 7: Run GREEN**: `PGBIN=$BIN PGPORT=5447 PYTHON=python bash supabase/tests/00706/run.sh supabase/migrations/00706_driver_account_recovery.sql` → all PASS, `0 FAIL`.
- [ ] **Step 8: `pnpm check:migration-grants`** → passes. Also `pnpm test:migration-grants`.
- [ ] **Step 9: Copy guard** — `node -e` check that the file has no `\r` and that `copyTuteo` passes: `pnpm --filter @tricigo/utils test copyTuteo`.
- [ ] **Step 10: Commit**

```bash
git add supabase/migrations/00706_driver_account_recovery.sql supabase/tests/00706
git commit -m "feat(db): signup conflict check, one carnet per driver, email codes (00706)"
```

---

### Task 3: Shared module — empty account and its deletion

**Files:**
- Create: `supabase/functions/_shared/empty-account.ts`
- Test: `supabase/functions/_shared/empty-account.test.ts` (already covered by the `_shared/**` include)

The definition mirrors `admin-delete-pending-account` (blockers `system_account`, `is_staff`, `has_balance`, `has_rides`) plus `profile_submitted` (a driver profile past `pending_verification`).

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { accountBlockers, type AccountFacts } from './empty-account';

const empty: AccountFacts = {
  userId: 'u1', role: 'customer', driverStatus: 'pending_verification',
  walletBalance: 0, walletHeld: 0, ridesAsCustomer: 0, ridesAsDriver: 0,
};

describe('accountBlockers', () => {
  it('an untouched new account has none', () => {
    expect(accountBlockers(empty)).toEqual([]);
  });
  it('rides, money, staff, a submitted application and system accounts each block', () => {
    expect(accountBlockers({ ...empty, ridesAsDriver: 1 })).toEqual(['has_rides']);
    expect(accountBlockers({ ...empty, walletHeld: 5 })).toEqual(['has_balance']);
    expect(accountBlockers({ ...empty, role: 'operator' })).toEqual(['is_staff']);
    expect(accountBlockers({ ...empty, driverStatus: 'under_review' })).toEqual(['profile_submitted']);
    expect(accountBlockers({ ...empty, userId: '00000000-0000-0000-0000-000000000001' })).toEqual(['system_account']);
  });
  it('no driver profile is fine', () => {
    expect(accountBlockers({ ...empty, driverStatus: null })).toEqual([]);
  });
});
```

- [ ] **Step 2: Run it**: `pnpm --filter @tricigo/api test empty-account` → FAIL (module missing).
- [ ] **Step 3: Implement**

```ts
// ============================================================
// Empty account — can it be deleted to free its phone number? (00706)
//
// move-driver-phone deletes the account that holds the new number before giving
// that number to the old driver account. It only ever deletes an account that
// has nothing in it: same blockers as admin-delete-pending-account, plus a
// driver application that was already submitted.
//
// Pure decision + a thin loader and deleter over an injected client, so vitest
// runs it (no remote imports, no Deno).
// ============================================================
import { prepareAccountDeletion, type RpcClient } from './account-deletion.ts';
import { cleanUpAccountStorage, logAccountStorageCleanup, type StorageApi } from './account-storage-cleanup.ts';
import { isPanelRole } from './panel-roles.ts';

export const SYSTEM_USER_IDS = new Set([
  '00000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000099',
]);

export type AccountBlocker = 'system_account' | 'is_staff' | 'has_balance' | 'has_rides' | 'profile_submitted';

export interface AccountFacts {
  userId: string;
  role: string | null;
  driverStatus: string | null;
  walletBalance: number;
  walletHeld: number;
  ridesAsCustomer: number;
  ridesAsDriver: number;
}

export function accountBlockers(f: AccountFacts): AccountBlocker[] {
  const out: AccountBlocker[] = [];
  if (SYSTEM_USER_IDS.has(f.userId)) out.push('system_account');
  if (isPanelRole(f.role)) out.push('is_staff');
  if (f.walletBalance !== 0 || f.walletHeld !== 0) out.push('has_balance');
  if (f.ridesAsCustomer > 0 || f.ridesAsDriver > 0) out.push('has_rides');
  if (f.driverStatus !== null && f.driverStatus !== 'pending_verification') out.push('profile_submitted');
  return out;
}

/** Minimal PostgREST surface the loader needs (supabase-js satisfies it). */
// deno-lint-ignore no-explicit-any
export type AdminClient = RpcClient & { from: (t: string) => any; storage: StorageApi; auth: { admin: { deleteUser(id: string): Promise<{ error: { message: string } | null }> } } };

export async function loadAccountFacts(admin: AdminClient, userId: string): Promise<AccountFacts & { driverProfileId: string | null }> {
  const { data: user, error: uErr } = await admin.from('users').select('id, role').eq('id', userId).maybeSingle();
  if (uErr) throw new Error(`user_lookup_failed: ${uErr.message}`);
  const { data: dp, error: dErr } = await admin.from('driver_profiles').select('id, status').eq('user_id', userId).maybeSingle();
  if (dErr) throw new Error(`driver_profile_lookup_failed: ${dErr.message}`);
  const { data: wallets, error: wErr } = await admin.from('wallet_accounts').select('balance, held_balance').eq('user_id', userId);
  if (wErr) throw new Error(`wallet_lookup_failed: ${wErr.message}`);
  // 'canceled' (single L) is the enum label; canceled rides are not history.
  const { count: asCustomer, error: cErr } = await admin.from('rides')
    .select('id', { count: 'exact', head: true }).eq('customer_id', userId).neq('status', 'canceled');
  if (cErr) throw new Error(`customer_rides_lookup_failed: ${cErr.message}`);
  let asDriver = 0;
  if (dp?.id) {
    const { count, error: rErr } = await admin.from('rides')
      .select('id', { count: 'exact', head: true }).eq('driver_id', dp.id).neq('status', 'canceled');
    if (rErr) throw new Error(`driver_rides_lookup_failed: ${rErr.message}`);
    asDriver = count ?? 0;
  }
  const rows = (wallets ?? []) as { balance: number | null; held_balance: number | null }[];
  return {
    userId,
    role: (user?.role as string | undefined) ?? null,
    driverStatus: (dp?.status as string | undefined) ?? null,
    driverProfileId: (dp?.id as string | undefined) ?? null,
    walletBalance: rows.reduce((s, w) => s + Number(w.balance ?? 0), 0),
    walletHeld: rows.reduce((s, w) => s + Number(w.held_balance ?? 0), 0),
    ridesAsCustomer: asCustomer ?? 0,
    ridesAsDriver: asDriver,
  };
}

export type DeleteEmptyOutcome = { ok: true } | { ok: false; blockers: AccountBlocker[] } | { ok: false; error: string };

/** Re-checks the blockers, then deletes the same way admin-delete-pending-account does. */
export async function deleteEmptyAccount(admin: AdminClient, userId: string, tag: string): Promise<DeleteEmptyOutcome> {
  const facts = await loadAccountFacts(admin, userId);
  const blockers = accountBlockers(facts);
  if (blockers.length > 0) return { ok: false, blockers };
  const prepared = await prepareAccountDeletion(admin, userId);
  if (!prepared.ok) {
    console.error(`${tag} prepare_account_deletion refused for ${userId}:`, prepared.log);
    return { ok: false, error: prepared.error };
  }
  const cleanup = await cleanUpAccountStorage(admin.storage, { userId, driverProfileId: facts.driverProfileId });
  logAccountStorageCleanup(tag, userId, cleanup);
  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) return { ok: false, error: `auth_delete_failed: ${error.message}` };
  return { ok: true };
}
```

Before writing, open `admin-delete-pending-account/index.ts` and copy its `SYSTEM_USER_IDS` exactly (do not guess the ids), and check the parameter names of `cleanUpAccountStorage`.

- [ ] **Step 4: Run it**: `pnpm --filter @tricigo/api test empty-account` → PASS.
- [ ] **Step 5: Commit**: `git add supabase/functions/_shared/empty-account*.ts && git commit -m "feat(ef): shared empty-account check and deletion"`

---

### Task 4: Code email HTML

**Files:** Create `supabase/functions/_shared/code-mail.ts` and `code-mail.test.ts`.

- [ ] **Step 1: Failing test**

```ts
import { describe, expect, it } from 'vitest';
import { codeMailHtml, codeMailSubject } from './code-mail';

describe('code mail', () => {
  it('shows the code and the purpose, escaped', () => {
    const html = codeMailHtml({ code: '012345', purpose: 'recover_account' });
    expect(html).toContain('012345');
    expect(html).toContain('recuperar tu cuenta');
    expect(html).not.toContain('<script');
  });
  it('has a subject per purpose', () => {
    expect(codeMailSubject('confirm_email')).toBe('Tu código para confirmar tu correo en TriciGo');
    expect(codeMailSubject('recover_account')).toBe('Tu código para recuperar tu cuenta de TriciGo');
  });
  it('rejects anything that is not six digits', () => {
    expect(() => codeMailHtml({ code: '<b>1</b>', purpose: 'confirm_email' })).toThrow();
  });
});
```

- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**

```ts
// The e-mail that carries a 6-digit code (00706). Raw HTML through send-email's
// legacy path, like send-login-email-link: no template to register or redeploy.
export type CodePurpose = 'confirm_email' | 'recover_account';

export function codeMailSubject(purpose: CodePurpose): string {
  return purpose === 'confirm_email'
    ? 'Tu código para confirmar tu correo en TriciGo'
    : 'Tu código para recuperar tu cuenta de TriciGo';
}

export function codeMailHtml({ code, purpose }: { code: string; purpose: CodePurpose }): string {
  if (!/^[0-9]{6}$/.test(code)) throw new Error('code must be six digits');
  const what = purpose === 'confirm_email' ? 'confirmar tu correo' : 'recuperar tu cuenta';
  return '<!DOCTYPE html><html lang="es"><body style="font-family:system-ui,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#111">'
    + '<h2 style="color:#ff6a00;border-bottom:2px solid #ff6a00;padding-bottom:8px">TriciGo</h2>'
    + `<p>Escribe este código en la app para ${what}:</p>`
    + `<p style="font-size:32px;font-weight:700;letter-spacing:8px;margin:24px 0">${code}</p>`
    + '<p style="color:#555;font-size:14px">Vence en 10 minutos y sirve una sola vez. '
    + 'Si no lo pediste, ignora este correo: nadie puede usarlo sin la app.</p>'
    + '<p style="color:#777;font-size:12px">TriciGo — movilidad urbana en Cuba. No responder.</p>'
    + '</body></html>';
}
```

- [ ] **Step 4: Run** → PASS. **Step 5: Commit** `feat(ef): code e-mail body`.

---

### Task 5: Edge Function `email-code`

**Files:**
- Create: `supabase/functions/email-code/index.ts`, `supabase/functions/email-code/index.test.ts`
- Modify: `packages/api/vitest.config.ts` (add `'../../supabase/functions/email-code/*.test.ts'`), `supabase/config.toml` (add `[functions.email-code]` with `verify_jwt = true`, next to `[functions.confirm-email]`)

Behaviour (all actions need a valid session; `getUser()` with the caller's `Authorization`):

| action | body | does | answers |
|---|---|---|---|
| `send_confirm` | `{ email }` | validate (same regex + `isReservedLoginEmail`), refuse if another account has it (same two lookups as `add-email-with-verification`), write `users.email` lower-cased with `email_verified_at: null`, `email_code_issue(user, 'confirm_email')`, mail the code | `{success:true, email_masked}` · `invalid_email` 400 · `email_already_taken` 409 · `cooldown`/`too_many_hour`/`too_many_day` 429 with `retry_after_s` |
| `verify_confirm` | `{ code }` | `email_code_check(user, 'confirm_email', code)`; on `ok` repeat confirm-email's steps: `users.email` still equals the code's email, `auth.admin.updateUserById(user, { email, email_confirm: true })`, stamp `email_verified_at` with `.eq('email', …)`, audit `email_verified` with `details.method = 'code'` | `{success:true}` · `wrong_code` 400 + `attempts_left` · `locked`/`code_expired`/`no_code` 400 · `email_already_taken` 409 |
| `send_recovery` | `{ identity_number }` | `email_code_issue(user, 'recover_account', identity)`, mail the code to the returned email | `{success:true, email_masked}` · `not_found`/`no_email` 404 · limits 429 |

Rate limits on top of the SQL ones: `email-code-ip:<ip>` 20 per hour (`rateLimit` from `_shared/rate-limiter.ts`), counted after the session check.

- [ ] **Step 1: Write the handler test** (pattern: `supabase/functions/add-email-with-verification/index.test.ts`: `vi.mock` the esm.sh supabase-js URL with a recording fake, `vi.mock('../_shared/rate-limiter.ts')`, `vi.stubGlobal('Deno', { env, serve })` capturing the handler, `vi.stubGlobal('fetch', …)` to observe send-email). Cases, each asserting status, body and the recorded calls:
  1. no `Authorization` → 401, no rpc call;
  2. `send_confirm` with `phone_1@tricigo.app` → 400 `invalid_email`;
  3. `send_confirm` when `users` already has the address for another id → 409, no update;
  4. `send_confirm` happy path → `users.update({email, email_verified_at:null})` before `rpc:email_code_issue`, one fetch to `/functions/v1/send-email` whose body contains the code and `recipient_email` = the address, response has `email_masked` and **no** code;
  5. `email_code_issue` answering `cooldown` → 429 with `retry_after_s`, no mail;
  6. `verify_confirm` `wrong_code` → 400 with `attempts_left`, no auth update;
  7. `verify_confirm` `ok` → `auth.admin.updateUserById(user, {email, email_confirm:true})`, then `users.update({email_verified_at})` filtered by the same email, 200;
  8. `verify_confirm` `ok` but `users.email` changed meanwhile → 400 `code_expired`, no stamp;
  9. `send_recovery` `no_email` → 404, no mail; happy path → mail to the owner's address, response only `email_masked`.
- [ ] **Step 2: Run**: `pnpm --filter @tricigo/api test email-code` → FAIL (no handler).
- [ ] **Step 3: Implement `index.ts`** — header comment explaining why codes need the session (the `confirm-email` link could be opened by whoever got a mistyped address); reuse `getServiceKey`, `isReservedLoginEmail`, `rateLimit`, `codeMailHtml`, `codeMailSubject`; CORS like `add-email-with-verification`; never return the code; log errors without addresses.
- [ ] **Step 4: Run** → PASS. Also `npx tsc --noEmit --strict` over the file with the desechable tsconfig of CLAUDE.md § "Un index.ts entero también se puede chequear sin Deno".
- [ ] **Step 5: Commit** `feat(ef): email-code — confirm the email and send recovery codes`.

---

### Task 6: Edge Function `move-driver-phone`

**Files:**
- Create: `supabase/functions/move-driver-phone/index.ts`, `index.test.ts`
- Modify: `packages/api/vitest.config.ts`, `supabase/config.toml` (`[functions.move-driver-phone]`, `verify_jwt = true`)

Modes:

`{ mode: 'recover', identity_number, code }` (caller = the new account):
1. `email_code_check(caller, 'recover_account', code)` → not `ok` → 400 with the result.
2. Old = `target_user_id`. Refuse `same_account` if old = caller.
3. Old must be active (`users.is_active`), not banned (`isAccountBanned`), not staff (`isPanelRole`), have a driver profile → else 409 `old_account_unavailable`.
4. Caller facts via `loadAccountFacts`; `accountBlockers` non-empty → 409 `target_not_empty` + `blockers`.
5. Caller phone = `auth.admin.getUserById(caller)` phone if `phone_confirmed_at`, else null.
6. `deleteEmptyAccount(admin, caller, tag)`; not ok → 409/500.
7. If caller phone: `auth.admin.updateUserById(old, { phone, phone_confirm: true })`, then `users.update({ phone: '+' + digits })` for old. On failure return 500 `phone_move_failed` (the number is free; logging in with it creates a new empty account and recovery can be repeated).
8. Old auth email must be real (not `isReservedLoginEmail`); `auth.admin.generateLink({ type: 'magiclink', email })` → return `{ success: true, token_hash: properties.hashed_token }`. If the email is synthetic, return `{ success: true, token_hash: null }` and the app sends the person to log in with the new number.
9. Audit `security_audit_log` `driver_account_recovered` with old, caller, `phone_moved: boolean`.

`{ mode: 'staff', driver_user_id, new_phone, reason }`:
1. Caller role via `users.role`; `isOpsRole` else 403. `reason` at least 5 characters else 400.
2. `driver_user_id` ≠ caller (`self`), not staff, active, has a driver profile.
3. `new_phone` normalized to `+53XXXXXXXX` (Cuban mobile only, same regex as `send-sms-otp`) else 400 `invalid_phone`.
4. Holder = `lookup_auth_user_by_contact(null, phone)`; holder = driver → 409 `already_has_number`; holder exists → `deleteEmptyAccount` must succeed, else 409 `target_not_empty` + blockers.
5. Set the phone on the driver as in recover step 7.
6. `admin_actions` insert: `{ admin_id: caller, action: 'move_driver_phone', target_type: 'user', target_id: driver, old_values: { phone: <old> }, new_values: { phone: <new>, deleted_holder: <id|null> }, reason }`.

- [ ] **Step 1: Handler test cases** (same mocking pattern; the fake `auth.admin` records `getUserById`, `updateUserById`, `deleteUser`, `generateLink`):
  1. recover with `wrong_code` → 400, no deletion;
  2. recover, caller has a completed ride → 409 `target_not_empty` `['has_rides']`, nothing deleted, old untouched;
  3. recover happy path with a phone caller → deleteUser(caller) **before** updateUserById(old, {phone, phone_confirm:true}); response has `token_hash`;
  4. recover with a Google caller (no phone) → no updateUserById, deleteUser(caller), `token_hash` returned;
  5. recover when old is staff → 409, nothing deleted;
  6. staff by a marketing user → 403;
  7. staff on own account → 409 `self`;
  8. staff with the number free → updateUserById only, admin_actions row with reason;
  9. staff with the number held by an account with balance → 409 `['has_balance']`, nothing deleted;
  10. staff, updateUserById fails → 500 `phone_move_failed`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (header comment: what moves and what never moves — TriciCoin, rides, rating, documents stay on the old account because they hang off the account id). **Step 4: Run** → PASS + strict `tsc` check. **Step 5: Commit** `feat(ef): move-driver-phone — recover an account or move it to a new number`.

---

### Task 7: Types, utils and services

**Files:**
- Create: `packages/types/src/driver-recovery.ts`; export from `packages/types/src/index.ts`
- Create: `packages/utils/src/driverRecovery.ts`, `packages/utils/src/__tests__/driverRecovery.test.ts`; export from `packages/utils/src/index.ts`
- Modify: `packages/api/src/services/driver.service.ts`, `auth.service.ts`, `admin.service.ts` (+ tests in `packages/api/src/services/__tests__/`)

- [ ] **Step 1: Types**

```ts
export interface SignupConflicts {
  phoneTaken: boolean;
  identityTaken: boolean;
  /** Last two digits of the other account's confirmed phone, or null. */
  phoneSuffix: string | null;
  /** 'ab…@domain' of the other account's mailable email, or null. */
  emailMasked: string | null;
  recoverable: boolean;
}

export type SignupConflictAction = 'continue' | 'phone_taken' | 'identity_taken' | 'rate_limited';
```

- [ ] **Step 2: Failing utils test**

```ts
import { describe, expect, it } from 'vitest';
import { signupConflictAction, emailCodeErrorKey } from '../driverRecovery';

const none = { phoneTaken: false, identityTaken: false, phoneSuffix: null, emailMasked: null, recoverable: false };

describe('signupConflictAction', () => {
  it('continues when nothing is taken or the check could not run', () => {
    expect(signupConflictAction(none)).toBe('continue');
    expect(signupConflictAction(null)).toBe('continue');
  });
  it('the phone wins over the carnet: logging in with it lands in the old account', () => {
    expect(signupConflictAction({ ...none, phoneTaken: true, identityTaken: true })).toBe('phone_taken');
    expect(signupConflictAction({ ...none, identityTaken: true })).toBe('identity_taken');
  });
  it('rate limited stops the form', () => {
    expect(signupConflictAction('rate_limited')).toBe('rate_limited');
  });
});

describe('emailCodeErrorKey', () => {
  it('maps server results to driver copy keys', () => {
    expect(emailCodeErrorKey('wrong_code')).toBe('email_code.error_wrong');
    expect(emailCodeErrorKey('locked')).toBe('email_code.error_locked');
    expect(emailCodeErrorKey('code_expired')).toBe('email_code.error_expired');
    expect(emailCodeErrorKey('cooldown')).toBe('email_code.error_wait');
    expect(emailCodeErrorKey('something')).toBe('email_code.error_generic');
  });
});
```

- [ ] **Step 3: Implement `driverRecovery.ts`**

```ts
import type { SignupConflicts, SignupConflictAction } from '@tricigo/types';

export function signupConflictAction(r: SignupConflicts | 'rate_limited' | null): SignupConflictAction {
  if (r === 'rate_limited') return 'rate_limited';
  if (!r) return 'continue';
  if (r.phoneTaken) return 'phone_taken';
  if (r.identityTaken) return 'identity_taken';
  return 'continue';
}

const KEYS: Record<string, string> = {
  wrong_code: 'email_code.error_wrong',
  locked: 'email_code.error_locked',
  code_expired: 'email_code.error_expired',
  no_code: 'email_code.error_expired',
  cooldown: 'email_code.error_wait',
  too_many_hour: 'email_code.error_wait',
  too_many_day: 'email_code.error_wait',
  email_already_taken: 'email_code.error_taken',
  target_not_empty: 'recover.error_not_empty',
  old_account_unavailable: 'recover.error_unavailable',
};

export function emailCodeErrorKey(code: string | null | undefined): string {
  return KEYS[code ?? ''] ?? 'email_code.error_generic';
}
```

- [ ] **Step 4: Services** (each with a vitest test using the existing `createMockQueryChain`/`mockRpc` helpers of `packages/api/src/services/__tests__/`):

```ts
// driver.service.ts
async checkSignupConflicts(phone: string | null, identity: string | null): Promise<SignupConflicts | 'rate_limited' | null> {
  try {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('check_driver_signup_conflicts', { p_phone: phone, p_identity: identity });
    if (error) return null;               // migration not applied, network: the form goes on
    const r = (data ?? {}) as Record<string, unknown>;
    if (r.error === 'rate_limited') return 'rate_limited';
    if (r.error) return null;
    return {
      phoneTaken: r.phone_taken === true,
      identityTaken: r.identity_taken === true,
      phoneSuffix: typeof r.phone_suffix === 'string' ? r.phone_suffix : null,
      emailMasked: typeof r.email_masked === 'string' ? r.email_masked : null,
      recoverable: r.recoverable === true,
    };
  } catch {
    return null;
  }
},
```

`auth.service.ts`: `sendEmailCode(email)`, `verifyEmailCode(code)`, `sendRecoveryCode(identityNumber)` invoke `email-code` with the action and unwrap errors exactly like `addBackupEmail` (FunctionsHttpError context → `code`, 429 → `rate_limited` or the body's `error`), throwing `Error & { code; attemptsLeft? }`. `recoverDriverAccount(identityNumber, code)` invokes `move-driver-phone` `{mode:'recover'}`; when `token_hash` comes back, `await supabase.auth.verifyOtp({ type: 'email', token_hash })` and returns `{ signedIn: true }`; with `token_hash: null` returns `{ signedIn: false }`.

`admin.service.ts`: `getIdentityDuplicates(driverProfileId, identityNumber)` → `from('driver_profiles').select('id, user_id, status, users!driver_profiles_user_id_fkey(full_name, phone)').eq('identity_number', identityNumber).neq('id', driverProfileId)` (check the FK name with `\d driver_profiles` in prod before writing the embed); `moveDriverToPhone(driverUserId, newPhone, reason)` invokes `move-driver-phone` `{mode:'staff'}` and throws `AppError` with the server code and a Spanish message.

- [ ] **Step 5: Run**: `pnpm --filter @tricigo/utils test driverRecovery && pnpm --filter @tricigo/api test` → PASS.
- [ ] **Step 6: Commit** `feat(api): signup conflicts, email codes and account moves in the services`.

---

### Task 8: Driver app — conflict screens before the SMS

**Files:**
- Create: `apps/driver/src/components/SignupConflictModal.tsx`
- Modify: `apps/driver/app/onboarding/personal-info.tsx` (`handleNext`, around the `user?.phone === normalizedPhone` branch), `apps/driver/app/(auth)/login.tsx` (prefill from params)
- Modify: `packages/i18n/src/locales/{es,en,pt}/driver.json` (`signup_conflict.*`)

- [ ] **Step 1: In `handleNext`**, after `validate()` and before both the `proceedToVehicle` shortcut and `linkPhone`:

```ts
const conflicts = await driverService.checkSignupConflicts(normalizedPhone, identityNumber.trim());
const action = signupConflictAction(conflicts);
if (action === 'rate_limited') {
  Toast.show({ type: 'error', text1: td('signup_conflict.rate_limited'), visibilityTime: 3500 });
  return;
}
if (action !== 'continue' && conflicts && conflicts !== 'rate_limited') {
  setConflict({ kind: action, phone: normalizedPhone, identity: identityNumber.trim(), info: conflicts });
  return;
}
```

The phone of the own session is never `phone_taken` (the RPC excludes the caller), so the shortcut path keeps working.

- [ ] **Step 2: `SignupConflictModal`** (full-screen `Modal`, dark like the onboarding; layout in plain object styles inside a `View`, not in a `Pressable` style function — CLAUDE.md § Pressable):
  - `phone_taken`: title `signup_conflict.phone_title` ("Ese número ya tiene una cuenta"), body `signup_conflict.phone_body` ("Entra con ese número y vas a llegar a tu cuenta de siempre."), primary button `signup_conflict.phone_login` → `await authService.signOut(); router.replace({ pathname: '/(auth)/login', params: { phone } })`, secondary "Cambiar el número" closes the modal.
  - `identity_taken`: title `signup_conflict.identity_title` ("Ya tienes una cuenta de conductor"); body with `phoneSuffix` → `signup_conflict.identity_body_phone` ("Está registrada con el número terminado en ••{{suffix}}."), without → `signup_conflict.identity_body_other` ("Se creó con Google o con un correo."); primary `signup_conflict.recover` only when `recoverable` → `router.push({ pathname: '/onboarding/recover-account', params: { identity, email: info.emailMasked } })`; `signup_conflict.support` → `Linking.openURL(\`https://wa.me/${SUPPORT_WHATSAPP_PHONE.replace('+', '')}\`)`.
- [ ] **Step 3: `login.tsx`**: `const { phone: phoneParam } = useLocalSearchParams<{ phone?: string }>();` and initialise the input with the national part (`phoneParam?.replace(/^\+53/, '') ?? ''`).
- [ ] **Step 4: i18n** es/en/pt for every key above (Spanish neutral tuteo; `copyTuteo` test must pass).
- [ ] **Step 5: Verify**: `pnpm --filter driver check-types` (or `pnpm check-types`), `pnpm --filter @tricigo/utils test copyTuteo`.
- [ ] **Step 6: Commit** `feat(driver): check the phone and carnet before the onboarding SMS`.

---

### Task 9: Driver app — recover the old account

**Files:** Create `apps/driver/app/onboarding/recover-account.tsx`; i18n `recover.*`.

- [ ] **Step 1: Screen** — reads `identity` and `email` params. States: `idle` → button `recover.send` ("Mandar el código a {{email}}") → `authService.sendRecoveryCode(identity)` → `sent` (6-digit input, `recover.submit`, `recover.resend` enabled after 60 s) → `authService.recoverDriverAccount(identity, code)`:
  - `{ signedIn: true }` → `Toast` `recover.done` and `router.replace('/(tabs)')` (an approved driver inside `onboarding/` is not redirected by `_layout`, so the screen does it);
  - `{ signedIn: false }` → message `recover.login_with_new_number` and button to `authService.signOut()` + login;
  - errors → `t(emailCodeErrorKey(err.code))`, with `attemptsLeft` when present.
- [ ] **Step 2: i18n** es/en/pt. **Step 3: check-types**. **Step 4: Commit** `feat(driver): recover the old account with a code to its email`.

---

### Task 10: Driver app — confirm the email with a code

**Files:**
- Create: `apps/driver/src/components/EmailCodeSheet.tsx`
- Modify: `apps/driver/src/hooks/useEmailConfirmation.ts`, `apps/driver/src/components/EmailConfirmRow.tsx`, `apps/driver/app/(tabs)/index.tsx` (banner), `apps/driver/app/(tabs)/profile.tsx`, `apps/driver/app/profile/edit.tsx:315-325`, `apps/driver/app/onboarding/review.tsx:120-130`
- i18n `email_code.*` (driver.json)

- [ ] **Step 1: Hook** — replace `resend` with `sendCode()` (`authService.sendEmailCode(email)`) and add `verify(code)` (`authService.verifyEmailCode(code)`, then `loader.reset(); refresh()`), returning `{ status: 'confirmed' } | { status: 'failed', errorKey, attemptsLeft? }`. Keep `linkSent` renamed to `codeSent` (local state only).
- [ ] **Step 2: `EmailCodeSheet`** — bottom sheet with the masked/plain address, 6-digit input, "Confirmar", "Mandar otro código" (60 s cooldown), errors from `emailCodeErrorKey`.
- [ ] **Step 3: Call sites** — banner and Profile row button text `email_code.confirm` ("Confirmar correo") opens the sheet (sending the code on open); `profile/edit.tsx` and `onboarding/review.tsx` call `sendEmailCode` instead of `addBackupEmail` (review keeps its own try/catch and never blocks the submission; Profile → Edit opens the sheet after saving).
- [ ] **Step 4: Tests/types** — update `apps/driver/src/__tests__` that cover `useEmailConfirmation` or `emailNoticeErrorKey` if any; `pnpm check-types`.
- [ ] **Step 5: Commit** `feat(driver): confirm the email with a code typed in the app`.

---

### Task 11: Copy — login and "Entrar con mi correo"

**Files:** `apps/driver/app/(auth)/login.tsx`, `apps/driver/app/(auth)/email-login.tsx`, `packages/i18n/src/locales/{es,en,pt}/common.json`.

- [ ] **Step 1:** login subtitle uses a new key `auth.enter_phone_login_or_signup` ("Escribe tu número. Si ya tienes cuenta, entras; si no, la creamos."). The passenger app keeps `auth.enter_phone_description`.
- [ ] **Step 2:** `auth.email_login_description` → "Te mandamos un enlace para entrar sin esperar el SMS. Solo funciona con un correo que confirmaste en tu perfil."; `auth.email_link_sent_body` → "Si {{email}} está confirmado en una cuenta, te llegó un enlace. Vence en 1 hora. Si nunca confirmaste tu correo, escríbenos por WhatsApp." Both are shared with the passenger app; the new text is true there too. Add a WhatsApp button under the sent message in the driver screen.
- [ ] **Step 3:** es/en/pt, `copyTuteo`, check-types. **Step 4: Commit** `fix(driver): login and email-login copy say what each way in needs`.

---

### Task 12: Admin panel

**Files:**
- Create: `apps/admin/src/components/drivers/MoveDriverPhoneDialog.tsx`
- Modify: `apps/admin/src/app/drivers/[id]/page.tsx` (field at `:1004`, approve at `:350` and `:517`), `packages/i18n/src/locales/{es,en,pt}/admin.json` (`drivers.identity_*`, `drivers.move_phone_*`)

- [ ] **Step 1: Duplicate warning** — on load, if `profile.identity_number`, call `adminService.getIdentityDuplicates(profile.id, profile.identity_number)`; when non-empty, a warning box above the actions: "Este carnet también está en otra cuenta: {{name}} ({{status}})" with links to `/drivers/<id>`.
- [ ] **Step 2: Carnet next to the photo** — in the documents list, under the `national_id` document, show the typed number in a large mono font.
- [ ] **Step 3: Approval gate** — state `idMatchConfirmed` (reset when the driver reloads); checkbox `drivers.identity_matches_photo` ("El número de carnet coincide con la foto"); the approve button is `disabled={!idMatchConfirmed}` and `handleApprove` returns early with a toast if unchecked. Drivers without a carnet photo or number: the checkbox text says to check the photo first.
- [ ] **Step 4: Move dialog** — button `drivers.move_phone` ("Pasar a otro número") for `can('drivers.review')`, hidden for staff accounts; dialog with `+53` number input, reason (min 5), confirm text that explains the empty-account deletion; on success toast and reload; on error the Spanish message for `target_not_empty` (with blockers), `already_has_number`, `invalid_phone`, `self`, `forbidden`.
- [ ] **Step 5: Verify** — `pnpm --filter admin check-types` (or `pnpm check-types`), admin i18n keys in es/en/pt (`apps/admin` uses `admin.json`).
- [ ] **Step 6: Commit** `feat(admin): carnet check before approval, duplicate warning and move to another number`.

---

### Task 13: Full verification

- [ ] **Step 1:** `pnpm check-types` → all projects pass.
- [ ] **Step 2:** `pnpm test` (turbo) → all pass; note any failure that also fails on `origin/master` (baseline) separately.
- [ ] **Step 3:** `pnpm check:migration-grants`, `pnpm test:migration-grants`, `pnpm check:ef-types` (may not reach esm.sh; then the strict `tsc` checks of Tasks 5/6 stand in).
- [ ] **Step 4:** Re-run `supabase/tests/00706/run.sh` GREEN.
- [ ] **Step 5:** `git log --oneline origin/master..HEAD` and `git diff --stat origin/master...HEAD` match the file map.
- [ ] **Step 6:** Update CLAUDE.md with a short section "Recuperar una cuenta de conductor (00706)" (what each piece does, how to diagnose, that nothing of it is applied yet) and commit `docs: driver account recovery`.
- [ ] **Step 7: Stop.** Report to the owner. Pushing the branch, applying 00706, deploying the two functions, the OTA and the panel deploy each wait for an explicit OK. For the phone test, propose applying only the unused pieces first (RPC, table, issue/check, the two functions) and the carnet trigger last.
