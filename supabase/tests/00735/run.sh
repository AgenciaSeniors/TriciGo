#!/usr/bin/env bash
# Rehearsal runner for migration 00735 (admin_campaign_audience_count). No Supabase stack, no PostGIS.
#   supabase/tests/00735/run.sh none
#       -> base + checks (RED: the function does not exist). Exit 1.
#   supabase/tests/00735/run.sh supabase/migrations/00735_campaign_audience_count.sql
#       -> base + migration x2 (idempotency) + checks (GREEN). Exit 0.
# Base = the 00649 scaffold, seed and migration, then 00707's extra.sql, seed.sql and migration.
# Exit 2: the rehearsal could not run.
# Env: PGBIN (default /usr/lib/postgresql/16/bin), PGPORT (5433).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../../.." && pwd)"
MIG="${1:-none}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN="-h 127.0.0.1 -p ${PGPORT:-5433} -U pgtest"
DB="${REHEARSAL_DB:-pr735}"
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
ADMIN=a0000000-0000-4000-8000-0000000000a1; MKT=a0000000-0000-4000-8000-0000000000b1
CUST=a0000000-0000-4000-8000-0000000000e1; OPS=a0000000-0000-4000-8000-000000000715
HAV=c1000000-0000-4000-8000-000000000001

echo "== build base =="
step(){ "${@:2}" >/dev/null 2>&1 || { echo "cannot run: $1 failed" >&2; exit 2; }; }
step "create database" $BIN/psql $CONN -d postgres -qAt -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
step "00649 scaffold" $P -f "$ROOT/supabase/tests/00649/scaffold.sql"
step "00649 seed" $P -f "$ROOT/supabase/tests/00649/seed.sql"
step "00649 migration" $P -1 -c "SET ROLE postgres" -f "$ROOT/supabase/migrations/00649_scheduled_campaigns.sql"
step "00707 extra" $P -f "$ROOT/supabase/tests/00707/extra.sql"
step "00707 seed" $P -f "$ROOT/supabase/tests/00707/seed.sql"
step "00707 migration" $P -1 -c "SET ROLE postgres" -f "$ROOT/supabase/migrations/00707_campaign_segments_never_rode_missed_lapsed.sql"

if [ "$MIG" != "none" ]; then
  echo "== apply migration twice (one transaction each, as postgres) =="
  $P -1 -c "SET ROLE postgres" -f "$MIG" >/dev/null || { echo "FAIL  the migration did not apply"; exit 1; }
  $P -1 -c "SET ROLE postgres" -f "$MIG" >/dev/null || { echo "FAIL  the migration is not idempotent"; exit 1; }
fi

count(){ echo "BEGIN; $(as "$1") SELECT public.admin_campaign_audience_count('$2', '$3', $4); ROLLBACK;"; }

echo "== the numbers =="
# d_power, d_idle, d_hav and m_drv are active drivers; d_blocked is not.
val "N1 all drivers, the blocked one excluded" "$(count $ADMIN all driver NULL)" "4"
val "N2 drivers in La Habana" "$(count $ADMIN by_city driver "'$HAV'")" "1"
val "N3 never_rode passengers" "$(count $MKT never_rode customer NULL)" "3"
val "N4 a passenger segment has no drivers" "$(count $ADMIN never_rode driver NULL)" "0"
val "N5 by_city without a city is nobody" "$(count $ADMIN by_city customer NULL)" "0"
# Every campaign of the seed: the count is the length of the list send-campaign gets.
$P -c "SET ROLE postgres; CREATE TABLE public.zz_sent AS SELECT c.segment_type, c.audience_role, c.segment_city_id,
         cardinality(public.campaign_recipient_ids(c.id)) AS n FROM public.campaigns c; GRANT SELECT ON public.zz_sent TO authenticated;" >/dev/null \
  || { echo "cannot run: zz_sent failed" >&2; exit 2; }
val "N6 the count equals the recipients of every seeded campaign" \
  "BEGIN; $(as $ADMIN) SELECT count(*) > 8 AND bool_and(n = public.admin_campaign_audience_count(segment_type, audience_role, segment_city_id)) FROM public.zz_sent; ROLLBACK;" "t"

echo "== who may ask =="
val "A1 marketing may" "$(count $MKT all driver NULL)" "4"
hasv "A2 a passenger is refused" "$(count $CUST all driver NULL)" "42501.*segments_forbidden"
hasv "A3 an operator is refused" "$(count $OPS all driver NULL)" "42501.*segments_forbidden"
hasv "A4 anon cannot run it" \
  "BEGIN; SET LOCAL ROLE anon; SELECT public.admin_campaign_audience_count('all', 'driver', NULL); ROLLBACK;" \
  "42501.*permission denied for function admin_campaign_audience_count"
hasv "A5 an unknown segment is an error" "$(count $ADMIN whatever driver NULL)" "22023.*segment_unknown"
hasv "A6 an unknown audience is an error" "$(count $ADMIN all admin NULL)" "22023.*segment_unknown"

echo
echo "== $PASS passed, $FAIL failed =="
[ "$FAIL" -eq 0 ]
