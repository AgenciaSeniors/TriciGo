#!/usr/bin/env bash
# Rehearsal runner for migration 00706 (driver account recovery; local Postgres 16).
#   supabase/tests/00706/run.sh none
#       -> scaffold + seed, tests without 00706 (RED: every 00706 case fails)
#   supabase/tests/00706/run.sh supabase/migrations/00706_driver_account_recovery.sql
#       -> scaffold + seed + 00706 x2 (idempotency) + tests, a CRLF copy, and negative
#          proofs of the self-checks (GREEN)
# The migration is applied as postgres, the scaffold's non-superuser owner (as in prod).
# Cluster setup: see CLAUDE.md § "Cómo probar migraciones SQL de verdad sin tocar prod".
# Other clusters: PGBIN=<dir with psql> PGHOST=<host> PGPORT=<port> PGUSER=<superuser> supabase/tests/00706/run.sh ...
# Exit 0 pass, 1 a check failed (the RED run must exit 1 with FAIL lines), 2 the rehearsal could not
# run: the scaffold failed or the database stopped answering, so the FAIL lines prove nothing.
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:-none}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN="-h ${PGHOST:-127.0.0.1} -p ${PGPORT:-5433} -U ${PGUSER:-pgtest}"
DB="${RUN_DB:-pr706}"
P="$BIN/psql $CONN -d $DB -qAt -v ON_ERROR_STOP=1"
AS_OWNER="SET SESSION AUTHORIZATION postgres; SET search_path = ''"
PASS=0; FAIL=0
ok(){ echo "PASS  $1"; PASS=$((PASS+1)); }
ko(){ echo "FAIL  $1  -- $2"; FAIL=$((FAIL+1)); }
# val NAME SQL EXPECTED -> the printed rows, joined with ';', must equal EXPECTED (\r dropped for Windows)
val(){ local r; r=$($P -c "$2" 2>&1 | tr -d '\r' | paste -sd';' -); if [ "$r" = "$3" ]; then ok "$1"; else ko "$1" "expected [$3], got [$r]"; fi; }
# err NAME SQL PATTERN -> the statement must fail and its output must contain PATTERN
err(){ local r; if r=$($P -c "$2" 2>&1); then ko "$1" "did not fail: $(echo "$r" | tr -d '\r' | head -2)"
       elif echo "$r" | tr -d '\r' | grep -q -- "$3"; then ok "$1"; else ko "$1" "failed without [$3]: $(echo "$r" | tr -d '\r' | head -3)"; fi; }
fresh(){ $BIN/psql $CONN -d postgres -qAt -c "DROP DATABASE IF EXISTS $1" -c "CREATE DATABASE $1" >/dev/null 2>&1
         $BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -f "$DIR/scaffold.sql" >/dev/null 2>&1 && \
         $BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -f "$DIR/seed.sql" >/dev/null 2>&1; }
apply(){ local out; if out=$($BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -1 -c "$AS_OWNER" -f "$2" 2>&1); then echo applied;
         else echo "$out" | tr -d '\r' | grep -m1 ERROR; fi; }

D1=d1000000-0000-4000-8000-000000000001
N1=d1000000-0000-4000-8000-000000000002
G1=d1000000-0000-4000-8000-000000000003
P1=d1000000-0000-4000-8000-000000000004
X2=d1000000-0000-4000-8000-000000000006
S1=d1000000-0000-4000-8000-000000000007
V1=d1000000-0000-4000-8000-000000000008
U1=d1000000-0000-4000-8000-000000000009
B1=d1000000-0000-4000-8000-00000000000b
# quiet SQL -> run an expression without printing its result (psql 16 prints every statement's rows)
quiet(){ printf "DO \$q\$ BEGIN PERFORM %s; END \$q\$;" "$1"; }
AS(){ echo "SET LOCAL ROLE authenticated; $(quiet "set_config('request.jwt.claim.sub', '$1', true)")"; }
SVC="SET LOCAL ROLE service_role;"  # calls the functions as the Edge Functions do
# Read lock tables as the rehearsal's superuser (RESET ROLE), never as service_role: the role is
# cluster-wide, and in CI the template's scaffold creates it first without BYPASSRLS, so RLS hides
# the rows from it there (E18 failed only in CI for that reason).

fresh "$DB" || { echo "scaffold failed"; exit 2; }

if [ "$MIG" != "none" ]; then
  r=$(apply "$DB" "$MIG"); [ "$r" = applied ] && ok "M1 migration applies" || ko "M1 migration applies" "$r"
  r=$(apply "$DB" "$MIG"); [ "$r" = applied ] && ok "M2 migration applies twice" || ko "M2 migration applies twice" "$r"
fi

# S0: the live bodies copied into the scaffold are the ones prod runs.
val "S0 live bodies" "SELECT string_agg(proname || '=' || md5(prosrc), ',' ORDER BY proname) FROM pg_proc
  WHERE pronamespace = 'public'::regnamespace AND proname IN ('_normalize_cuban_phone','_user_id_by_verified_phone','mailable_user_emails','_user_mailable_email','check_rate_limit')" \
  "_normalize_cuban_phone=9f5227a3c108fa42f6aacdf01fb0ad86,_user_id_by_verified_phone=c9799dafa968fe353f595a3eed778541,_user_mailable_email=99a0551a2ad5dd6fbf65619c81842e83,check_rate_limit=5a2e61635bf60849be2e5ca41cbd9889,mailable_user_emails=58def9245ceb43b710a57ef01c450572"

# --- check_driver_signup_conflicts ---------------------------------------------------------
val "C1 a number on another account is taken" "$(AS $G1) SELECT public.check_driver_signup_conflicts('+5355550171', NULL)->>'phone_taken'" "true"
val "C2 the caller's own number is not" "$(AS $N1) SELECT public.check_driver_signup_conflicts('55550134', NULL)->>'phone_taken'" "false"
val "C3 carnet on another driver: suffix, masked mail, recoverable" "$(AS $N1) SELECT concat_ws('|', r->>'identity_taken', r->>'phone_suffix', r->>'email_masked', r->>'recoverable') FROM (SELECT public.check_driver_signup_conflicts(NULL, '85010112345') r) s" "true|71|o…@x.com|true"
val "C3b a longer address keeps two letters" "SELECT public._mask_email('maria.perez@gmail.com') || ',' || public._mask_email('ab@x.com') || ',' || coalesce(public._mask_email('bad'), '-')" "ma…@gmail.com,a…@x.com,-"
val "C4 the caller's own carnet does not count" "$(AS $D1) SELECT public.check_driver_signup_conflicts(NULL, '85010112345')->>'identity_taken'" "false"
val "C5 old account without a confirmed mail is not recoverable" "$(AS $N1) SELECT concat_ws('|', r->>'identity_taken', r->>'phone_suffix', coalesce(r->>'email_masked', '-'), r->>'recoverable') FROM (SELECT public.check_driver_signup_conflicts(NULL, '90020254321') r) s" "true|99|-|false"
val "C6 anon cannot call it, authenticated can" "SELECT has_function_privilege('anon', 'public.check_driver_signup_conflicts(text,text)', 'EXECUTE')::text || has_function_privilege('authenticated', 'public.check_driver_signup_conflicts(text,text)', 'EXECUTE')::text" "falsetrue"
val "C7 the eleventh call in an hour is rate limited" "DELETE FROM public.rate_limits; $(AS $U1) SELECT count(*) FROM generate_series(1, 10) g CROSS JOIN LATERAL (SELECT public.check_driver_signup_conflicts(NULL, g::text)) x; SELECT public.check_driver_signup_conflicts(NULL, NULL)->>'error'" "10;rate_limited"
val "C9 a blocked old account is not recoverable and its mail is not shown" "$(AS $N1) SELECT concat_ws('|', r->>'identity_taken', coalesce(r->>'email_masked', '-'), r->>'recoverable') FROM (SELECT public.check_driver_signup_conflicts(NULL, '66040411111') r) s" "true|-|false"
val "C8 without a session it answers nothing" "SET LOCAL ROLE authenticated; SELECT public.check_driver_signup_conflicts('+5355550171', '85010112345')::text" '{"error": "not_authenticated"}'

# --- the carnet trigger --------------------------------------------------------------------
err "T1 a new driver cannot take another driver's carnet" "$(AS $N1) UPDATE public.driver_profiles SET identity_number = '85010112345' WHERE user_id = '$N1'" "identity_number_taken"
val "T2 an existing duplicate keeps saving its own value" "$(AS $X2) UPDATE public.driver_profiles SET identity_number = '77030311111' WHERE user_id = '$X2' RETURNING 'ok'" "ok"
val "T3 the same digits written with a space count as the same value" "$(AS $X2) UPDATE public.driver_profiles SET identity_number = '770303 11111' WHERE user_id = '$X2' RETURNING 'ok'" "ok"
err "T4 a new profile cannot be created with a taken carnet" "$(AS $G1) INSERT INTO public.driver_profiles (user_id, identity_number) VALUES ('$G1', '90020254321')" "identity_number_taken"
val "T5 a free carnet is accepted" "$(AS $G1) INSERT INTO public.driver_profiles (user_id, identity_number) VALUES ('$G1', '12345678901') RETURNING 'ok'" "ok"
val "T6 RLS hides the other rows from the driver, the trigger still saw them" "$(AS $N1) SELECT count(*) FROM public.driver_profiles" "1"
val "T7 the trigger is the last BEFORE UPDATE trigger" "SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.driver_profiles'::regclass AND NOT tgisinternal AND tgtype & 2 = 2 AND tgtype & 16 = 16 ORDER BY tgname DESC LIMIT 1" "trg_driver_profiles_unique_identity"

# --- e-mail codes --------------------------------------------------------------------------
val "E1 a recovery code goes to the old account's confirmed mail" "DELETE FROM public.rate_limits; $SVC SELECT concat_ws('|', r->>'result', r->>'email', r->>'email_masked', ((r->>'code') ~ '^[0-9]{6}$')::text) FROM (SELECT public.email_code_issue('$N1', 'recover_account', '85010112345') r) s" "issued|ok@x.com|o…@x.com|true"
val "E2 a second code within 60 s waits" "$SVC SELECT public.email_code_issue('$N1', 'recover_account', '85010112345')->>'result'" "cooldown"
val "E3 four wrong codes, then locked" "$SVC SELECT string_agg(public.email_code_check('$N1', 'recover_account', 'abcdef')->>'result', ',') FROM generate_series(1, 5)" "wrong_code,wrong_code,wrong_code,wrong_code,locked"
val "E4 a new code, the right one: ok, the old account" "UPDATE public.account_email_codes SET sent_at = now() - interval '2 minutes'; $SVC $(quiet "set_config('t.code', public.email_code_issue('$N1', 'recover_account', '85010112345')->>'code', true)") SELECT concat_ws('|', r->>'result', r->>'target_user_id', r->>'email') FROM (SELECT public.email_code_check('$N1', 'recover_account', current_setting('t.code')) r) s" "ok|$D1|ok@x.com"
val "E5 a used code is gone" "SELECT count(*) FROM public.account_email_codes WHERE requester_id = '$N1'" "0"
val "E6 an expired code does not work" "$SVC $(quiet "set_config('t.code', public.email_code_issue('$U1', 'confirm_email')->>'code', true)") RESET ROLE; UPDATE public.account_email_codes SET expires_at = now() - interval '1 second' WHERE requester_id = '$U1'; SET LOCAL ROLE service_role; SELECT public.email_code_check('$U1', 'confirm_email', current_setting('t.code'))->>'result'" "code_expired"
BUMP="RESET ROLE; UPDATE public.account_email_codes SET sent_at = now() - interval '2 minutes' WHERE requester_id = '$U1'; SET LOCAL ROLE service_role;"
val "E7 the second and third codes of the hour, then too_many_hour" "$BUMP SELECT public.email_code_issue('$U1', 'confirm_email')->>'result'; $BUMP SELECT public.email_code_issue('$U1', 'confirm_email')->>'result'; $BUMP SELECT public.email_code_issue('$U1', 'confirm_email')->>'result'" "issued;issued;too_many_hour"
val "E9 no code to a synthetic address" "$SVC SELECT public.email_code_issue('$S1', 'confirm_email')->>'result'" "no_email"
val "E10 nothing to confirm when it is already confirmed" "$SVC SELECT public.email_code_issue('$V1', 'confirm_email')->>'result'" "already_confirmed"
val "E11 no recovery code without a mailable address" "$SVC SELECT public.email_code_issue('$G1', 'recover_account', '90020254321')->>'result'" "no_email"
val "E12 no recovery code for an unknown carnet" "$SVC SELECT public.email_code_issue('$G1', 'recover_account', '11111111111')->>'result'" "not_found"
val "E13 clients cannot issue or check codes or revoke sessions, service_role can" "SELECT string_agg(has_function_privilege(r, f, 'EXECUTE')::text, ',' ORDER BY r, f) FROM unnest(ARRAY['anon','authenticated','service_role']) r, unnest(ARRAY['public._revoke_user_sessions(uuid)','public.email_code_check(uuid,text,text)','public.email_code_issue(uuid,text,text,text)']) f" "false,false,false,false,false,false,true,true,true"
val "E15 a blocked old account gets no recovery code" "$SVC SELECT public.email_code_issue('$N1', 'recover_account', '66040411111')->>'result'" "not_found"
val "E16 five recovery codes a day per old account, whoever asks" "DELETE FROM public.rate_limits; DELETE FROM public.account_email_codes; $SVC SELECT string_agg(public.email_code_issue(('f2000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'recover_account', '85010112345')->>'result', ',' ORDER BY g) FROM generate_series(1, 6) g" "issued,issued,issued,issued,issued,too_many_day"
R1=f1000000-0000-4000-8000-000000000001; R2=f1000000-0000-4000-8000-000000000002; R3=f1000000-0000-4000-8000-000000000003
val "E17 ten wrong codes a day per old account lock every code for it" "DELETE FROM public.rate_limits; DELETE FROM public.account_email_codes; $SVC $(quiet "public.email_code_issue('$R1', 'recover_account', '85010112345')") $(quiet "public.email_code_issue('$R2', 'recover_account', '85010112345')") $(quiet "public.email_code_issue('$R3', 'recover_account', '85010112345')") SELECT string_agg(public.email_code_check(r, 'recover_account', 'abcdef')->>'result', ',' ORDER BY n) FROM (VALUES (1, '$R1'::uuid), (2, '$R1'), (3, '$R1'), (4, '$R1'), (5, '$R2'), (6, '$R2'), (7, '$R2'), (8, '$R2'), (9, '$R3'), (10, '$R3'), (11, '$R3')) v(n, r)" "wrong_code,wrong_code,wrong_code,wrong_code,wrong_code,wrong_code,wrong_code,wrong_code,wrong_code,wrong_code,locked"
val "E18 a new address over a confirmed one gets its code; the same one is already confirmed" "DELETE FROM public.rate_limits; DELETE FROM public.account_email_codes; $SVC SELECT public.email_code_issue('$V1', 'confirm_email', NULL, 'Nuevo@X.com')->>'result'; RESET ROLE; SELECT (SELECT email FROM public.account_email_codes WHERE requester_id = '$V1') || '|' || (SELECT email FROM public.users WHERE id = '$V1'); $SVC SELECT public.email_code_issue('$V1', 'confirm_email', NULL, 'v1@x.com')->>'result'" "issued;nuevo@x.com|v1@x.com;already_confirmed"
val "R1 revoking sessions empties both tables for that account only" "$SVC SELECT public._revoke_user_sessions('$D1')::text; RESET ROLE; SELECT (SELECT count(*) FROM auth.sessions WHERE user_id = '$D1') || '|' || (SELECT count(*) FROM auth.refresh_tokens WHERE user_id = '$D1')" "2;0|0"
val "I1 the carnet key is callable by anyone (it is an index expression)" "SELECT has_function_privilege('anon', 'public._identity_key(text)', 'EXECUTE')::text" "true"
val "E14 the code tables are lock tables" "SELECT string_agg(c.relname || ':' || c.relrowsecurity::text || ':' || (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid) || ':' || has_table_privilege('authenticated', c.oid, 'SELECT')::text, ',' ORDER BY c.relname) FROM pg_class c WHERE c.oid IN ('public.account_email_codes'::regclass, 'public.account_email_code_salt'::regclass)" "account_email_code_salt:true:0:false,account_email_codes:true:0:false"

if [ "$MIG" != "none" ]; then
  # A CRLF copy, as when the file is pasted into the SQL Editor from Windows.
  CR="$(mktemp)"; sed 's/$/\r/' "$MIG" > "$CR"
  fresh pr706_crlf && r=$(apply pr706_crlf "$CR")
  [ "$r" = applied ] && ok "X1 a CRLF copy applies" || ko "X1 a CRLF copy applies" "$r"
  r=$($BIN/psql $CONN -d pr706_crlf -qAt -c "$(AS $N1) SELECT public.check_driver_signup_conflicts(NULL, '85010112345')->>'identity_taken'" 2>&1 | tr -d '\r' | tail -1)
  [ "$r" = true ] && ok "X2 the CRLF copy behaves" || ko "X2 the CRLF copy behaves" "$r"
  rm -f "$CR"

  # Negative proofs: break an invariant first; the migration must refuse.
  fresh pr706_np1 && $BIN/psql $CONN -d pr706_np1 -qAt -c "CREATE TABLE public.account_email_codes (requester_id uuid, purpose text, target_user_id uuid, email text, code_hash text, attempts smallint DEFAULT 0, expires_at timestamptz, sent_at timestamptz DEFAULT now(), PRIMARY KEY (requester_id, purpose)); ALTER TABLE public.account_email_codes OWNER TO postgres; ALTER TABLE public.account_email_codes ENABLE ROW LEVEL SECURITY; CREATE POLICY leak ON public.account_email_codes FOR SELECT TO authenticated USING (true)" >/dev/null 2>&1
  r=$(apply pr706_np1 "$MIG"); echo "$r" | grep -q "must be a lock table" && ok "N1 refuses a code table with a policy" || ko "N1 refuses a code table with a policy" "$r"
  fresh pr706_np2 && $BIN/psql $CONN -d pr706_np2 -qAt -c "CREATE TRIGGER trg_driver_profiles_zz BEFORE UPDATE ON public.driver_profiles FOR EACH ROW EXECUTE FUNCTION public.tg_stub_noop()" >/dev/null 2>&1
  r=$(apply pr706_np2 "$MIG"); echo "$r" | grep -q "must be the last BEFORE UPDATE trigger" && ok "N2 refuses when another trigger sorts after it" || ko "N2 refuses when another trigger sorts after it" "$r"
  fresh pr706_np3 && $BIN/psql $CONN -d pr706_np3 -qAt -c "DROP FUNCTION public._user_mailable_email(uuid)" >/dev/null 2>&1
  r=$(apply pr706_np3 "$MIG"); echo "$r" | grep -q "needs _user_id_by_verified_phone" && ok "N3 refuses without its dependencies" || ko "N3 refuses without its dependencies" "$r"
  for d in pr706_crlf pr706_np1 pr706_np2 pr706_np3; do $BIN/psql $CONN -d postgres -qAt -c "DROP DATABASE IF EXISTS $d" >/dev/null 2>&1; done
fi

# A lost connection makes every later check print FAIL, which a RED run would pass off as the
# expected failure (#1281): if the database no longer answers, nothing above proves anything.
$P -c "SELECT 1" >/dev/null 2>&1 || { echo "the database stopped answering; the results above prove nothing" >&2; exit 2; }
echo "---- $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
