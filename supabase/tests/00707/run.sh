#!/usr/bin/env bash
# Rehearsal runner for migration 00707 (campaign segments never_rode / missed_ride / lapsed, and the
# Segments page RPCs). Local Postgres 16, no Supabase stack.
#   supabase/tests/00707/run.sh none
#       -> base + tests (RED: the new segments and RPCs do not exist)
#   supabase/tests/00707/run.sh supabase/migrations/00707_campaign_segments_never_rode_missed_lapsed.sql
#       -> base + migration x2 (idempotency) + tests (GREEN), then a CRLF copy on a fresh database
#          and the negative test of the guard.
# Base = the 00649 scaffold and seed, the real 00649 migration, extra.sql (what 00707 reads, copied
# from prod) and seed.sql. Everything runs as postgres, the scaffold's non-superuser owner.
# Env: PGBIN (default /usr/lib/postgresql/16/bin), PGPORT (5433), PYTHON (python3).
# Cluster: CLAUDE.md § "Cómo probar migraciones SQL de verdad sin tocar prod".
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../../.." && pwd)"
MIG="${1:-none}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
PY="${PYTHON:-python3}"
CONN="-h 127.0.0.1 -p ${PGPORT:-5433} -U pgtest"
DB="${REHEARSAL_DB:-pr707}"
P="$BIN/psql $CONN -d $DB -qAt -v ON_ERROR_STOP=1"
PASS=0; FAIL=0
# Keep transport/process failures separate from SQL errors expected by checks.
check_rc(){ if [ "$1" -eq 2 ] || [ "$1" -ge 126 ]; then
  echo "could not run check $2 (psql exited $1)" >&2; exit 2
fi; }
ok(){ echo "PASS  $1"; PASS=$((PASS+1)); }
ko(){ echo "FAIL  $1  -- $2"; FAIL=$((FAIL+1)); }
val(){ local r rc=0 CHECK_NAME="$1"; r=$($P -c "$2" 2>&1 | tr -d '\r' | paste -sd';' -; exit "${PIPESTATUS[0]}") || rc=$?; check_rc "$rc" "$1"; if [ "$r" = "$3" ]; then ok "$1"; else ko "$1" "expected [$3], got [$r]"; fi; }
hasv(){ local r rc=0 CHECK_NAME="$1"; r=$($P -v VERBOSITY=verbose -c "$2" 2>&1 | tr -d '\r' | paste -sd' ' -; exit "${PIPESTATUS[0]}") || rc=$?; check_rc "$rc" "$1"; if echo "$r" | grep -Eq "$3"; then ok "$1"; else ko "$1" "no /$3/ in: $r"; fi; }
as(){ printf "SET LOCAL request.jwt.claim.sub = '%s'; SET LOCAL ROLE authenticated;" "$1"; }
SVC="SET LOCAL request.jwt.claim.sub = ''; SET LOCAL ROLE service_role;"
ADMIN=a0000000-0000-4000-8000-0000000000a1; MKT=a0000000-0000-4000-8000-0000000000b1
CUST=a0000000-0000-4000-8000-0000000000e1; OPS=a0000000-0000-4000-8000-000000000715
HAV=c1000000-0000-4000-8000-000000000001; STG=c1000000-0000-4000-8000-000000000002

# build DBNAME: a fresh database with the base loaded
build(){
  local p="$BIN/psql $CONN -d $1 -qAt -v ON_ERROR_STOP=1"
  $BIN/psql $CONN -d postgres -qAt -c "DROP DATABASE IF EXISTS $1" -c "CREATE DATABASE $1" >/dev/null 2>&1 || { echo "could not create scaffold database" >&2; exit 2; }
  $p -f "$ROOT/supabase/tests/00649/scaffold.sql" >/dev/null 2>&1 || { echo "00649 scaffold failed" >&2; exit 2; }
  $p -f "$ROOT/supabase/tests/00649/seed.sql" >/dev/null 2>&1 || { echo "00649 seed failed" >&2; exit 2; }
  $p -1 -c "SET ROLE postgres" -f "$ROOT/supabase/migrations/00649_scheduled_campaigns.sql" >/dev/null 2>&1 \
    || { echo "00649 migration failed" >&2; exit 2; }
  $p -f "$DIR/extra.sql" >/dev/null 2>&1 || { echo "extra failed" >&2; exit 2; }
  $p -f "$DIR/seed.sql" >/dev/null 2>&1 || { echo "seed failed" >&2; exit 2; }
  # Recipients of every 00649 campaign before 00707, to prove the old segments do not move.
  $p -c "SET ROLE postgres; CREATE TABLE public.zz_baseline AS
           SELECT c.id, (SELECT array_agg(x ORDER BY x) FROM unnest(public.campaign_recipient_ids(c.id)) x) AS ids
             FROM public.campaigns c" >/dev/null || { echo "baseline failed" >&2; exit 2; }
}

echo "== build base =="
build "$DB"
val "S0 base: campaign_recipient_ids is the live 00649 body" \
  "SELECT md5(prosrc) FROM pg_proc WHERE proname = 'campaign_recipient_ids'" "0f037a10a8d65df81887bbb123e0a0ab"

if [ "$MIG" != "none" ]; then
  echo "== apply migration (1st, one transaction, as postgres) =="
  $P -1 -c "SET ROLE postgres" -f "$MIG" >/dev/null || { echo "migration failed"; exit 1; }
  echo "== apply migration (2nd, idempotency) =="
  $P -1 -c "SET ROLE postgres" -f "$MIG" >/dev/null || { echo "migration NOT idempotent"; exit 1; }
fi

# rcp SEGMENT AUDIENCE -> labels of the recipients of a campaign of that segment, planted and rolled back
rcp(){ echo "BEGIN; SET LOCAL ROLE postgres;
  INSERT INTO public.campaigns (id, name, segment_type, audience_role, message_title, message_body, status)
  VALUES ('ca000000-0000-4000-8000-0000000007ff', 'x', '$1', '$2', 't', 'b', 'draft');
  RESET ROLE; $SVC
  SELECT coalesce(string_agg(u.full_name, ',' ORDER BY u.full_name COLLATE \"C\"), '-')
    FROM unnest(public.campaign_recipient_ids('ca000000-0000-4000-8000-0000000007ff')) r JOIN public.users u ON u.id = r;
  ROLLBACK;"; }

echo "== new segments (campaign_recipient_ids, as service_role) =="
val "N1 never_rode: never asked for a ride; test and blocked excluded" "$(rcp never_rode customer)" "c_new,n_city,n_never"
val "N2 missed_ride: the /missed-rides list; came back, test, driver, blocked and a 10 s cancel excluded" \
  "$(rcp missed_ride customer)" "m_missed"
val "N3 lapsed: rode once (completed or disputed), nothing asked in 30 days" "$(rcp lapsed customer)" "c_power,l_disputed,l_lapsed"
val "N4 never_rode for drivers reaches nobody" "$(rcp never_rode driver)" "-"
val "N5 missed_ride for drivers reaches nobody" "$(rcp missed_ride driver)" "-"
val "N6 lapsed for drivers reaches nobody" "$(rcp lapsed driver)" "-"
hasv "N7 the CHECK still refuses an unknown segment" \
  "BEGIN; SET LOCAL ROLE postgres; INSERT INTO public.campaigns (name, segment_type, audience_role, message_title, message_body, status)
   VALUES ('x', 'whatever', 'customer', 't', 'b', 'draft'); ROLLBACK;" "23514.*campaigns_segment_type_chk"

echo "== the 00649 segments do not move =="
val "E1 every 00649 campaign keeps its exact recipients" \
  "BEGIN; $SVC SELECT count(*) || '/' || count(*) FILTER (WHERE b.ids IS NOT DISTINCT FROM
     (SELECT array_agg(x ORDER BY x) FROM unnest(public.campaign_recipient_ids(b.id)) x)) FROM public.zz_baseline b; ROLLBACK;" "11/11"

echo "== admin_segment_counts =="
val "C1 admin sees the counts" \
  "BEGIN; $(as $ADMIN) SELECT c->>'never_rode', c->>'missed_ride', c->>'lapsed', c->>'new_users', c->>'power_users'
     FROM public.admin_segment_counts() c; ROLLBACK;" "3|1|3|1|1"
val "C2 inactive equals what an inactive campaign reaches" \
  "BEGIN; $(as $ADMIN) SELECT (public.admin_segment_counts()->>'inactive')::int
     = cardinality((SELECT ids FROM public.zz_baseline WHERE id = 'ca000000-0000-4000-8000-000000000004')); ROLLBACK;" "t"
val "C3 marketing sees the counts" \
  "BEGIN; $(as $MKT) SELECT public.admin_segment_counts()->>'never_rode'; ROLLBACK;" "3"
hasv "C4 a passenger is refused" \
  "BEGIN; $(as $CUST) SELECT public.admin_segment_counts(); ROLLBACK;" "42501.*segments_forbidden"
hasv "C5 anon cannot run it" \
  "BEGIN; SET LOCAL ROLE anon; SELECT public.admin_segment_counts(); ROLLBACK;" "42501"
hasv "C6 an operator is refused" \
  "BEGIN; $(as $OPS) SELECT public.admin_segment_counts(); ROLLBACK;" "42501.*segments_forbidden"

echo "== admin_segment_users =="
val "U1 never_rode, newest account first, total on every row" \
  "BEGIN; $(as $ADMIN) SELECT string_agg(full_name || ':' || total_count, ',') FROM public.admin_segment_users('never_rode', NULL, 20, 0); ROLLBACK;" \
  "c_new:3,n_city:3,n_never:3"
val "U2 paging: offset 1, limit 1" \
  "BEGIN; $(as $ADMIN) SELECT string_agg(full_name, ',') FROM public.admin_segment_users('never_rode', NULL, 1, 1); ROLLBACK;" "n_city"
val "U3 a row carries phone, e-mail, province and consent" \
  "BEGIN; $(as $MKT) SELECT phone, email, city_name, marketing_opt_in, rides_count FROM public.admin_segment_users('never_rode', NULL, 20, 0)
     WHERE full_name = 'n_never'; ROLLBACK;" "+5355500701|n@example.com|La Habana|t|0"
val "U12 an unproven e-mail is not carried" \
  "BEGIN; $(as $ADMIN) SELECT coalesce(email, '-') FROM public.admin_segment_users('missed_ride', NULL, 20, 0)
     WHERE full_name = 'm_missed'; ROLLBACK;" "-"
val "U13 an e-mail proven by Google comes trimmed" \
  "BEGIN; $(as $ADMIN) SELECT email FROM public.admin_segment_users('never_rode', NULL, 20, 0)
     WHERE full_name = 'n_city'; ROLLBACK;" "City@Example.com"
val "U4 rides and last ride" \
  "BEGIN; $(as $ADMIN) SELECT rides_count, (now()::date - last_ride_at::date) FROM public.admin_segment_users('lapsed', NULL, 20, 0)
     WHERE full_name = 'l_lapsed'; ROLLBACK;" "1|40"
val "U5 by_city: passengers in Santiago de Cuba" \
  "BEGIN; $(as $ADMIN) SELECT string_agg(full_name, ',' ORDER BY full_name COLLATE \"C\") FROM public.admin_segment_users('by_city', '$STG', 20, 0); ROLLBACK;" \
  "c_active,caller,n_city"
val "U6 a page is never longer than 1000 rows" \
  "BEGIN; SET LOCAL ROLE postgres;
   INSERT INTO auth.users (id) SELECT gen_random_uuid() FROM generate_series(1, 1005);
   INSERT INTO public.users (id, full_name, role) SELECT a.id, 'bulk', 'customer' FROM auth.users a
     WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = a.id);
   RESET ROLE; $(as $ADMIN)
   SELECT count(*) || '/' || max(total_count) FROM public.admin_segment_users('never_rode', NULL, 5000, 0); ROLLBACK;" "1000/1008"
val "U7 the second page brings the rest" \
  "BEGIN; SET LOCAL ROLE postgres;
   INSERT INTO auth.users (id) SELECT gen_random_uuid() FROM generate_series(1, 1005);
   INSERT INTO public.users (id, full_name, role) SELECT a.id, 'bulk', 'customer' FROM auth.users a
     WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = a.id);
   RESET ROLE; $(as $ADMIN)
   SELECT count(*) FROM public.admin_segment_users('never_rode', NULL, 1000, 1000); ROLLBACK;" "8"
hasv "U8 an unknown segment is an error" \
  "BEGIN; $(as $ADMIN) SELECT * FROM public.admin_segment_users('whatever', NULL, 20, 0); ROLLBACK;" "22023.*segment_unknown"
hasv "U9 a passenger is refused" \
  "BEGIN; $(as $CUST) SELECT * FROM public.admin_segment_users('never_rode', NULL, 20, 0); ROLLBACK;" "42501.*segments_forbidden"
hasv "U10 anon cannot run it" \
  "BEGIN; SET LOCAL ROLE anon; SELECT * FROM public.admin_segment_users('never_rode', NULL, 20, 0); ROLLBACK;" "42501"
hasv "U11 an operator is refused" \
  "BEGIN; $(as $OPS) SELECT * FROM public.admin_segment_users('never_rode', NULL, 20, 0); ROLLBACK;" "42501.*segments_forbidden"

echo "== privileges =="
val "P1 only the owner runs the segment helper; service_role runs the recipients" \
  "SELECT has_function_privilege('authenticated', 'public._campaign_segment_user_ids(text, text, uuid)', 'EXECUTE') || ',' ||
          has_function_privilege('service_role', 'public._campaign_segment_user_ids(text, text, uuid)', 'EXECUTE') || ',' ||
          has_function_privilege('authenticated', 'public.campaign_recipient_ids(uuid)', 'EXECUTE') || ',' ||
          has_function_privilege('service_role', 'public.campaign_recipient_ids(uuid)', 'EXECUTE')" "false,false,false,true"

if [ "$MIG" != "none" ]; then
  echo "== negative tests =="
  r=$($P -1 -c "SET ROLE postgres;
      CREATE OR REPLACE FUNCTION public.campaign_recipient_ids(p_campaign_id uuid) RETURNS uuid[]
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS \$x\$ SELECT '{}'::uuid[] \$x\$;" -f "$MIG" 2>&1 | tr -d '\r'; exit "${PIPESTATUS[0]}"); check_rc "$?" "r"
  if echo "$r" | grep -q "00707: public.campaign_recipient_ids(uuid) is not the 00649 body"; then
    ok "G1 the guard refuses a recipients body it does not know"; else ko "G1 guard" "$r"; fi
  r=$($P -1 -c "SET ROLE postgres; GRANT EXECUTE ON FUNCTION public.admin_segment_counts() TO anon;
      CREATE OR REPLACE FUNCTION public.admin_segment_users(p_segment text, p_city_id uuid DEFAULT NULL, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)
      RETURNS TABLE (id uuid, full_name text, phone text, email text, rides_count bigint, last_ride_at timestamptz, city_name text, marketing_opt_in boolean, total_count bigint)
      LANGUAGE sql AS \$x\$ SELECT NULL::uuid, NULL, NULL, NULL, 0::bigint, NULL::timestamptz, NULL, NULL::boolean, 0::bigint WHERE false \$x\$;
      $(sed -n '/^-- 6\. Asserts -/,$p' "$MIG")" 2>&1 | tr -d '\r'; exit "${PIPESTATUS[0]}"); check_rc "$?" "r"
  if echo "$r" | grep -q "00707: function bodies are not the 00707 ones"; then
    ok "G2 the asserts catch a changed body"; else ko "G2 asserts (body)" "$r"; fi
  r=$($P -1 -c "SET ROLE postgres; GRANT EXECUTE ON FUNCTION public.admin_segment_counts() TO anon;
      $(sed -n '/^-- 6\. Asserts -/,$p' "$MIG")" 2>&1 | tr -d '\r'; exit "${PIPESTATUS[0]}"); check_rc "$?" "r"
  if echo "$r" | grep -q "00707: function privileges are not the expected ones"; then
    ok "G3 the asserts catch a function opened to anon"; else ko "G3 asserts (privileges)" "$r"; fi

  echo "== CRLF copy on a fresh database =="
  CRLF="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$CRLF"' EXIT; "$PY" -c "import sys; d=open(sys.argv[1],'rb').read().replace(b'\r\n',b'\n'); open(sys.argv[2],'wb').write(d.replace(b'\n',b'\r\n'))" "$MIG" "$CRLF"
  build "${DB}_crlf"
  PC="$BIN/psql $CONN -d ${DB}_crlf -qAt -v ON_ERROR_STOP=1"
  rc=0; $PC -1 -c "SET ROLE postgres" -f "$CRLF" >/dev/null 2>&1 || rc=$?; check_rc "$rc" "the CRLF copy"
  if [ "$rc" -eq 0 ]; then
    r=$($PC -c "SELECT string_agg(md5(prosrc), ',' ORDER BY proname) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
          AND proname IN ('_campaign_segment_user_ids', 'campaign_recipient_ids', 'admin_segment_counts', 'admin_segment_users')" | tr -d '\r'; exit "${PIPESTATUS[0]}"); check_rc "$?" "r"
    e=$($P -c "SELECT string_agg(md5(prosrc), ',' ORDER BY proname) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
          AND proname IN ('_campaign_segment_user_ids', 'campaign_recipient_ids', 'admin_segment_counts', 'admin_segment_users')" | tr -d '\r'; exit "${PIPESTATUS[0]}"); check_rc "$?" "e"
    if [ "$r" = "$e" ]; then ok "X1 a CRLF copy applies and leaves the LF bodies"; else ko "X1 CRLF" "[$r] vs [$e]"; fi
  else
    ko "X1 CRLF" "the CRLF copy did not apply: $($PC -1 -c "SET ROLE postgres" -f "$CRLF" 2>&1 | tr -d '\r' | tail -3)"
  fi
  rm -f "$CRLF"
  $BIN/psql $CONN -d postgres -qAt -c "DROP DATABASE IF EXISTS ${DB}_crlf" >/dev/null 2>&1
fi

echo
echo "== $PASS passed, $FAIL failed =="
[ "$FAIL" -eq 0 ]
