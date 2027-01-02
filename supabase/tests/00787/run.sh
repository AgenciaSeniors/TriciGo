#!/usr/bin/env bash
# Rehearsal of 00787 (TG-142 A: driver profiles, test and reserved accounts out of passenger campaigns).
#   supabase/tests/00787/run.sh none
#       -> base + checks. RED: applicants, reserved accounts and staff are in passenger segments. Exit 1.
#   supabase/tests/00787/run.sh supabase/migrations/00787_passenger_campaign_audiences.sql
#       -> base + migration x2 (idempotency) + checks (GREEN), then a CRLF copy and the md5 guard
#          (the 00707 body and an edited body are refused). Exit 0.
# Base = the 00649 scaffold and migration, 00707 extra.sql and migration, the 00735 migration and
# post_00777.sql (the live 00777 body, md5 0214761c...), then fixture.sql. No seed: every check
# builds its own fixture inside one transaction (zz.fixture), so now() is one clock per check.
# Exit 2: the rehearsal could not run.
# Env: PGBIN (default /usr/lib/postgresql/16/bin), PGPORT (5433), REHEARSAL_DB (pr787).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../../.." && pwd)"
MIG="${1:-none}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN="-h 127.0.0.1 -p ${PGPORT:-5433} -U pgtest"
DB="${REHEARSAL_DB:-pr787}"
P="$BIN/psql $CONN -d $DB -qAt -v ON_ERROR_STOP=1"
PASS=0; FAIL=0
check_rc(){ if [ "$1" -eq 2 ] || [ "$1" -ge 126 ]; then
  echo "could not run check $2 (psql exited $1)" >&2; exit 2
fi; }
ok(){ echo "PASS  $1"; PASS=$((PASS+1)); }
ko(){ echo "FAIL  $1  -- $2"; FAIL=$((FAIL+1)); }
# Each check prints the void row of zz.fixture() first: empty lines are dropped.
val(){ local r rc=0; r=$($P -c "$2" 2>&1 | tr -d '\r' | sed '/^$/d' | paste -sd';' -; exit "${PIPESTATUS[0]}") || rc=$?; check_rc "$rc" "$1"; if [ "$r" = "$3" ]; then ok "$1"; else ko "$1" "expected [$3], got [$r]"; fi; }
hasv(){ local r rc=0; r=$($P -v VERBOSITY=verbose -c "$2" 2>&1 | tr -d '\r' | paste -sd' ' -; exit "${PIPESTATUS[0]}") || rc=$?; check_rc "$rc" "$1"; if echo "$r" | grep -Eq "$3"; then ok "$1"; else ko "$1" "no /$3/ in: $r"; fi; }
as(){ printf "SET LOCAL request.jwt.claim.sub = '%s'; SET LOCAL ROLE authenticated;" "$1"; }
SVC="SET LOCAL request.jwt.claim.sub = ''; SET LOCAL ROLE service_role;"
ADMIN=a0000000-0000-4000-8000-0000000000a1; SUPER=a0000000-0000-4000-8000-0000000000a2
MKT=a0000000-0000-4000-8000-0000000000b1; OPS=a0000000-0000-4000-8000-000000000715
CUST=e0000000-0000-4000-8000-0000000000e1; DRV=d0000000-0000-4000-8000-0000000000d1
PID=b0000000-0000-4000-8000-000000000001
HAV="'c1000000-0000-4000-8000-000000000001'"; STG="'c1000000-0000-4000-8000-000000000002'"
SEGS="new_users power_users inactive never_rode missed_ride lapsed"

# build DBNAME: a fresh database with the post-00777 base and the fixture functions.
build(){
  local p="$BIN/psql $CONN -d $1 -qAt -v ON_ERROR_STOP=1"
  $BIN/psql $CONN -d postgres -qAt -c "DROP DATABASE IF EXISTS $1 WITH (FORCE)" -c "CREATE DATABASE $1" >/dev/null 2>&1 || { echo "could not create $1" >&2; exit 2; }
  $p -f "$ROOT/supabase/tests/00649/scaffold.sql" >/dev/null 2>&1 || { echo "00649 scaffold failed" >&2; exit 2; }
  $p -1 -c "SET ROLE postgres" -f "$ROOT/supabase/migrations/00649_scheduled_campaigns.sql" >/dev/null 2>&1 || { echo "00649 migration failed" >&2; exit 2; }
  $p -f "$ROOT/supabase/tests/00707/extra.sql" >/dev/null 2>&1 || { echo "00707 extra failed" >&2; exit 2; }
  $p -1 -c "SET ROLE postgres" -f "$ROOT/supabase/migrations/00707_campaign_segments_never_rode_missed_lapsed.sql" >/dev/null 2>&1 || { echo "00707 migration failed" >&2; exit 2; }
  $p -1 -c "SET ROLE postgres" -f "$ROOT/supabase/migrations/00735_campaign_audience_count.sql" >/dev/null 2>&1 || { echo "00735 migration failed" >&2; exit 2; }
  if [ "${2:-}" != "no777" ]; then
    $p -1 -c "SET ROLE postgres" -f "$DIR/post_00777.sql" >/dev/null 2>&1 || { echo "00777 patch failed" >&2; exit 2; }
  fi
  $p -f "$DIR/fixture.sql" >/dev/null 2>&1 || { echo "fixture failed" >&2; exit 2; }
}
# seg SEGMENT AUDIENCE CITY [VARIANT]: the labels of the helper's result.
seg(){ echo "BEGIN; SELECT zz.fixture('${4:-base}'); SELECT zz.labels(public._campaign_segment_user_ids('$1', '$2', $3)); ROLLBACK;"; }
# The driver results of all eight segments, one line, to compare before and after.
DRIVERS="BEGIN; SELECT zz.fixture('base'); SELECT string_agg(s || '=' || zz.labels(public._campaign_segment_user_ids(s, 'driver', CASE WHEN s = 'by_city' THEN $HAV::uuid END)), ' ' ORDER BY s) FROM unnest(ARRAY['all','new_users','power_users','inactive','by_city','never_rode','missed_ride','lapsed']) s; ROLLBACK;"

echo "== build base =="
build "$DB"
val "S0 base: the helper is the live 00777 body" \
  "SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public._campaign_segment_user_ids(text,text,uuid)'::regprocedure" "0214761cc6e7b38c8f5bcb66c8ee97e7"
DRIVERS_BEFORE=$($P -c "$DRIVERS" 2>&1 | tr -d '\r' | sed '/^$/d') || { echo "could not read the driver baseline" >&2; exit 2; }

if [ "$MIG" != "none" ]; then
  echo "== apply migration twice (one transaction each, as postgres) =="
  $P -1 -c "SET ROLE postgres" -f "$MIG" >/dev/null || { echo "FAIL  the migration did not apply"; exit 1; }
  $P -1 -c "SET ROLE postgres" -f "$MIG" >/dev/null || { echo "FAIL  the migration is not idempotent"; exit 1; }
fi

echo "== passenger segments: exact IDs (P, Q, M, L; applicants, blocked, test, reserved and staff out) =="
val "C1 all" "$(seg all customer NULL)" "L,M,P,Q"
val "C2 new_users" "$(seg new_users customer NULL)" "P"
val "C3 power_users (the staff account with 11 requests is not a passenger)" "$(seg power_users customer NULL)" "L"
val "C4 inactive" "$(seg inactive customer NULL)" "L,P"
val "C5 never_rode" "$(seg never_rode customer NULL)" "P"
val "C6 missed_ride" "$(seg missed_ride customer NULL)" "M"
val "C7 lapsed" "$(seg lapsed customer NULL)" "L"
val "C8 by_city La Habana" "$(seg by_city customer "$HAV")" "P,Q"
val "C9 by_city Santiago de Cuba" "$(seg by_city customer "$STG")" "M"
val "C10 by_city without a city is nobody" "$(seg by_city customer NULL)" "-"
val "C11 the two-account reproduction: never_rode is the passenger only" "$(seg never_rode customer NULL two)" "P"
val "C12 nobody eligible: an empty array, not NULL" \
  "BEGIN; SELECT zz.fixture('only_out'); SELECT public._campaign_segment_user_ids('all', 'customer', NULL) = '{}'::uuid[]; ROLLBACK;" "t"

echo "== boundaries (unchanged rules) =="
val "B1 P at 7 days and 1 second is not new" "$(seg new_users customer NULL p_older)" "-"
val "B2 M canceled after 59 s is not a missed ride" "$(seg missed_ride customer NULL m_59)" "-"
val "B3 one canceled request removes P from never_rode" "$(seg never_rode customer NULL p_canceled)" "-"
val "B4 a disputed ride alone, older than 30 days, is lapsed" "$(seg lapsed customer NULL l_disputed)" "L"

echo "== panel RPCs and recipients agree =="
val "R1 admin_segment_counts (admin)" \
  "BEGIN; SELECT zz.fixture('base'); $(as $ADMIN) SELECT public.admin_segment_counts()::text; ROLLBACK;" \
  '{"lapsed": 1, "inactive": 2, "new_users": 1, "never_rode": 1, "missed_ride": 1, "power_users": 1}'
for s in all $SEGS; do
  case $s in all) want="L,M,P,Q";; new_users|never_rode) want="P";; power_users|lapsed) want="L";; inactive) want="L,P";; missed_ride) want="M";; esac
  n=$(echo "$want" | tr ',' '\n' | wc -l)
  val "R2 $s: rows of admin_segment_users (marketing), total_count, audience count and recipients" \
    "BEGIN; SELECT zz.fixture('base');
     INSERT INTO public.campaigns (id, name, segment_type, message_title, message_body, audience_role)
       VALUES ('99000000-0000-4000-8000-000000000001', 'c', '$s', 't', 'b', 'customer');
     $(as $MKT)
     SELECT zz.labels(array_agg(id)) || '|' || min(total_count) || '|' || max(total_count) || '|'
            || public.admin_campaign_audience_count('$s', 'customer', NULL)
       FROM public.admin_segment_users('$s', NULL, 1000, 0); ROLLBACK;" \
    "$want|$n|$n|$n"
  val "R3 $s: send-campaign's recipients (service role)" \
    "BEGIN; SELECT zz.fixture('base');
     INSERT INTO public.campaigns (id, name, segment_type, message_title, message_body, audience_role)
       VALUES ('99000000-0000-4000-8000-000000000001', 'c', '$s', 't', 'b', 'customer');
     $SVC SELECT zz.labels(public.campaign_recipient_ids('99000000-0000-4000-8000-000000000001')); ROLLBACK;" "$want"
done
val "R4 by_city: rows and count (super_admin)" \
  "BEGIN; SELECT zz.fixture('base'); $(as $SUPER) SELECT zz.labels(array_agg(id)) || '|' || min(total_count) || '|'
     || public.admin_campaign_audience_count('by_city', 'customer', $HAV) FROM public.admin_segment_users('by_city', $HAV, 20, 0); ROLLBACK;" "P,Q|2|2"
val "R5 an unproven e-mail stays NULL" \
  "BEGIN; SELECT zz.fixture('base'); $(as $ADMIN) SELECT count(*) FILTER (WHERE email IS NOT NULL) FROM public.admin_segment_users('all', NULL, 1000, 0); ROLLBACK;" "0"
val "R6 export of 1001 passengers + 1 applicant: pages of 1000 and 1, 1001 distinct, no applicant" \
  "BEGIN; SELECT zz.fixture('bulk'); $(as $MKT)
   WITH a AS (SELECT id, total_count FROM public.admin_segment_users('all', NULL, 1000, 0)),
        b AS (SELECT id, total_count FROM public.admin_segment_users('all', NULL, 1000, 1000)),
        u AS (SELECT id FROM a UNION SELECT id FROM b)
   SELECT (SELECT count(*) FROM a) || '|' || (SELECT count(*) FROM b) || '|' || (SELECT count(*) FROM u) || '|'
       || (SELECT count(*) FROM u WHERE id = '7a000000-0000-4000-8000-0000000000a0') || '|' || (SELECT min(total_count) FROM a)
       || '|' || public.admin_campaign_audience_count('all', 'customer', NULL); ROLLBACK;" "1000|1|1001|0|1001|1001"
val "R7 a queued campaign resolves at send time: P gets a profile, preview 1 -> 0, recipients empty" \
  "BEGIN; SELECT zz.fixture('two');
   INSERT INTO public.campaigns (id, name, segment_type, message_title, message_body, audience_role, status, scheduled_at)
     VALUES ('99000000-0000-4000-8000-000000000002', 'c', 'never_rode', 't', 'b', 'customer', 'scheduled', now() + interval '1 hour');
   CREATE TEMP TABLE b0 ON COMMIT DROP AS SELECT cardinality(public.campaign_recipient_ids('99000000-0000-4000-8000-000000000002')) AS n;
   INSERT INTO public.driver_profiles (user_id) VALUES ('$PID');
   SELECT (SELECT n FROM b0) || '|' || cardinality(public.campaign_recipient_ids('99000000-0000-4000-8000-000000000002'))
       || '|' || (public.campaign_recipient_ids('99000000-0000-4000-8000-000000000002') = '{}'::uuid[])
       || '|' || (public.campaign_recipient_ids('99000000-0000-4000-8000-0000000000ff') = '{}'::uuid[]); ROLLBACK;" "1|0|true|true"

echo "== driver audience unchanged =="
val "D1 driver all = D" "$(seg all driver NULL)" "D"
val "D2 driver power_users = D" "$(seg power_users driver NULL)" "D"
val "D3 driver never_rode, missed_ride, lapsed reach nobody" \
  "BEGIN; SELECT zz.fixture('base'); SELECT cardinality(public._campaign_segment_user_ids('never_rode','driver',NULL)) + cardinality(public._campaign_segment_user_ids('missed_ride','driver',NULL)) + cardinality(public._campaign_segment_user_ids('lapsed','driver',NULL)); ROLLBACK;" "0"
val "D4 the eight driver results are the ones before the migration" "$DRIVERS" "$DRIVERS_BEFORE"

echo "== who may ask =="
for rpc in "public.admin_segment_counts()" "public.admin_segment_users('all', NULL, 20, 0)" "public.admin_campaign_audience_count('all', 'customer', NULL)"; do
  for who in OPS CUST DRV; do
    hasv "A1 $who is refused: $rpc" "BEGIN; SELECT zz.fixture('base'); $(as ${!who}) SELECT * FROM $rpc; ROLLBACK;" "42501.*segments_forbidden"
  done
  hasv "A2 anon cannot run $rpc" "BEGIN; SET LOCAL ROLE anon; SELECT * FROM $rpc; ROLLBACK;" "42501.*permission denied"
done
hasv "A3 an unknown segment is an error" "BEGIN; SELECT zz.fixture('base'); $(as $ADMIN) SELECT public.admin_campaign_audience_count('whatever', 'customer', NULL); ROLLBACK;" "22023.*segment_unknown"
hasv "A4 an unknown audience is an error" "BEGIN; SELECT zz.fixture('base'); $(as $ADMIN) SELECT public.admin_campaign_audience_count('all', 'admin', NULL); ROLLBACK;" "22023.*segment_unknown"
val "A5 helper owner-only, recipients only for service_role, SECURITY DEFINER, STABLE, empty search_path" \
  "SELECT has_function_privilege('anon', 'public._campaign_segment_user_ids(text,text,uuid)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public._campaign_segment_user_ids(text,text,uuid)', 'EXECUTE')
       OR has_function_privilege('service_role', 'public._campaign_segment_user_ids(text,text,uuid)', 'EXECUTE'),
          has_function_privilege('service_role', 'public.campaign_recipient_ids(uuid)', 'EXECUTE')
          AND NOT has_function_privilege('authenticated', 'public.campaign_recipient_ids(uuid)', 'EXECUTE'),
          p.prosecdef, p.provolatile, p.proconfig::text
     FROM pg_proc p WHERE p.oid = 'public._campaign_segment_user_ids(text,text,uuid)'::regprocedure" 'f|t|t|s|{"search_path=\"\""}'
val "A6 no wallet or ledger write: the migration reads only (no INSERT/UPDATE/DELETE in the new body)" \
  "SELECT prosrc !~* '(insert|update|delete)\\s' FROM pg_proc WHERE oid = 'public._campaign_segment_user_ids(text,text,uuid)'::regprocedure" "t"

if [ "$MIG" != "none" ]; then
  echo "== negative: CRLF copy, unknown bodies =="
  NEG="${DB}_neg"
  N="$BIN/psql $CONN -d $NEG -qAt -v ON_ERROR_STOP=1"
  WANT=$($P -c "SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public._campaign_segment_user_ids(text,text,uuid)'::regprocedure")
  build "$NEG"
  CRLF="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$CRLF"' EXIT; sed 's/$/\r/' "$MIG" > "$CRLF"
  for again in 1 2; do
    rc=0; $N -1 -c "SET ROLE postgres" -f "$CRLF" >/dev/null 2>&1 || rc=$?; check_rc "$rc" "the CRLF copy"
    [ "$rc" -eq 0 ] || break
  done
  if [ "$rc" -eq 0 ]; then
    ok "N1 a CRLF copy applies twice"
  else ko "N1 a CRLF copy applies twice" "it did not"; fi
  rm -f "$CRLF"
  rc=0; GOT=$($N -c "SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public._campaign_segment_user_ids(text,text,uuid)'::regprocedure") || rc=$?
  check_rc "$rc" "what the CRLF copy left"
  [ "$GOT" = "$WANT" ] && ok "N2 a CRLF copy leaves the same body" || ko "N2 a CRLF copy leaves the same body" "$GOT <> $WANT"

  build "$NEG" no777
  out=$($N -1 -c "SET ROLE postgres" -f "$MIG" 2>&1 >/dev/null) && ko "N3 the 00707 body (before 00777) is refused" "it applied" \
    || { case "$out" in *"unknown body"*) ok "N3 the 00707 body (before 00777) is refused";; *) ko "N3 the 00707 body is refused with its reason" "$out";; esac; }

  build "$NEG"
  $N -c "SET ROLE postgres; DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('public._campaign_segment_user_ids(text,text,uuid)'::regprocedure), 'interval ''7 days''', 'interval ''8 days'''); END \$x\$" >/dev/null || { echo "could not edit the body" >&2; exit 2; }
  out=$($N -1 -c "SET ROLE postgres" -f "$MIG" 2>&1 >/dev/null) && ko "N4 an edited body is refused" "it applied" \
    || { case "$out" in *"unknown body"*) ok "N4 an edited body is refused";; *) ko "N4 an edited body is refused with its reason" "$out";; esac; }
  $BIN/psql $CONN -d postgres -qAt -c "DROP DATABASE IF EXISTS $NEG WITH (FORCE)" >/dev/null 2>&1
fi

$BIN/psql $CONN -d postgres -qAt -c "DROP DATABASE IF EXISTS $DB WITH (FORCE)" >/dev/null 2>&1
echo
echo "== $PASS passed, $FAIL failed =="
[ "$FAIL" -eq 0 ]
