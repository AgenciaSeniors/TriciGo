#!/usr/bin/env bash
# Rehearsal of 00798 (TG-142: campaigns by the province of the last pickup, and codes that a pending
# campaign uses).
#   supabase/tests/00798/run.sh none                     -> base + tests.sql: must FAIL (exit 1)
#   supabase/tests/00798/run.sh supabase/migrations/00798_campaign_last_pickup_province.sql
#        -> base + migration twice + tests.sql, then a CRLF copy, an edited body and a delete that
#           races with a new campaign: must PASS
# Base: the campaign chain that production has, built from the repository (00649 scaffold and
# migration, 00707, 00735, the 00777 body, 00787), then scaffold.sql (PostGIS, provinces, people).
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../../.." && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
# A statement of tests.sql that raises an error makes psql exit 3: that is a result. Any other
# failure means the rehearsal could not run.
run_tests() {
  local rc=0
  db -f "$DIR/tests.sql" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run tests.sql (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}
# build: a fresh database with what production has today.
build() {
  local m
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB" >&2; exit 2; }
  db -f "$ROOT/supabase/tests/00649/scaffold.sql" >/dev/null 2>&1 || { echo "00649 scaffold failed" >&2; exit 2; }
  db -1 -c "SET ROLE postgres" -f "$ROOT/supabase/migrations/00649_scheduled_campaigns.sql" >/dev/null 2>&1 || { echo "00649 failed" >&2; exit 2; }
  db -f "$ROOT/supabase/tests/00707/extra.sql" >/dev/null 2>&1 || { echo "00707 extra failed" >&2; exit 2; }
  for m in "$ROOT/supabase/migrations/00707_campaign_segments_never_rode_missed_lapsed.sql" \
           "$ROOT/supabase/migrations/00735_campaign_audience_count.sql" \
           "$ROOT/supabase/tests/00787/post_00777.sql" \
           "$ROOT/supabase/migrations/00787_passenger_campaign_audiences.sql"; do
    db -1 -c "SET ROLE postgres" -f "$m" >/dev/null 2>&1 || { echo "$(basename "$m") failed" >&2; exit 2; }
  done
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed" >&2; exit 2; }
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null \
    || { echo "could not create rehearsal._t_fail" >&2; exit 2; }
}
apply() { db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1"; }
# finish: print what failed and stop there.
finish() {
  local fails
  fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail" >&2; exit 2; }
  fails=${fails//$'\r'/}
  if [ -n "$fails" ]; then
    while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
    exit 1
  fi
}

build
if [ "$MIG" != none ]; then
  for pass in 1 2; do
    apply "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }
  done
fi
run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }
finish

if [ "$MIG" != none ]; then
  # A delete that arrives while a campaign with that code is being saved waits for it, and then sees
  # it. Without the wait the campaign would lose its code (ON DELETE SET NULL).
  ( db -c "BEGIN; INSERT INTO public.campaigns (id, name, segment_type, message_title, message_body, promo_code_id, status, scheduled_at)
             VALUES ('99000000-0000-4000-8000-0000000000f1', 'Carrera', 'all', 't', 'b', '91000000-0000-4000-8000-0000000000a2', 'scheduled', now() + interval '1 hour');
           SELECT pg_sleep(2); COMMIT;" >/dev/null ) &
  race=$!
  for _ in $(seq 1 40); do
    held=$(db -c "SELECT count(*) FROM pg_stat_activity WHERE datname = '$DB' AND wait_event = 'PgSleep'") || { echo "could not watch the race" >&2; exit 2; }
    [ "$held" -ge 1 ] && break; sleep 0.1
  done
  out=$(db -c "DELETE FROM public.promotions WHERE id = '91000000-0000-4000-8000-0000000000a2'" 2>&1); rc=$?
  wait "$race" || { echo "the racing insert could not run" >&2; exit 2; }
  [ "$rc" -eq 2 ] || [ "$rc" -ge 126 ] && { echo "the racing delete could not run (psql exited $rc)" >&2; exit 2; }
  left=$(db -c "SELECT promo_code_id FROM public.campaigns WHERE id = '99000000-0000-4000-8000-0000000000f1'") || exit 2
  if [ "$rc" -eq 0 ] || [[ "$out" != *"todavía no salió"* ]] || [ "$left" != "91000000-0000-4000-8000-0000000000a2" ]; then
    echo "FAIL R1 a delete waits for the campaign that is being saved and is refused: $out | code left: $left"; exit 1
  fi

  # A copy with Windows line endings applies twice and passes the same checks.
  build
  # The copy is removed on every way out, and only an error of the copy itself (psql exits 3) is a FAIL.
  crlf="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$crlf"' EXIT; sed 's/$/\r/' "$MIG" > "$crlf"
  for pass in 1 2; do
    rc=0; apply "$crlf" >/dev/null || rc=$?
    [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply the CRLF copy (psql exited $rc)" >&2; exit 2; }
    [ "$rc" -eq 0 ] || { echo "FAIL N1 a CRLF copy applies (pass $pass)"; exit 1; }
  done
  run_tests || { echo "FAIL N1 tests.sql raised an error after the CRLF copy"; exit 1; }
  finish

  # A body that somebody changed since is refused, and nothing is applied.
  for edit in "campaign_recipient_ids(uuid)|v_segment, v_audience, v_city|v_segment, v_audience, NULL" \
              "admin_segment_users(text,uuid,integer,integer)|1000), 1)|900), 1)" \
              "admin_campaign_audience_count(text,text,uuid)|segment_unknown|segment_other" \
              "_campaign_segment_user_ids(text,text,uuid)|interval '7 days'|interval '8 days'"; do
    IFS='|' read -r sig from to <<< "$edit"
    build
    db -v sig="public.$sig" -v from="$from" -v to="$to" >/dev/null <<'SQL' || { echo "could not edit $sig" >&2; exit 2; }
SET ROLE postgres;
SELECT set_config('t.sig', :'sig', false), set_config('t.from', :'from', false), set_config('t.to', :'to', false);
DO $x$
DECLARE v text := pg_get_functiondef(current_setting('t.sig')::regprocedure);
BEGIN
  IF position(current_setting('t.from') IN v) = 0 THEN RAISE EXCEPTION 'nothing to edit in %', current_setting('t.sig'); END IF;
  EXECUTE replace(v, current_setting('t.from'), current_setting('t.to'));
END $x$;
SQL
    out=$(apply "$MIG" 2>&1 >/dev/null) && { echo "FAIL N2 an edited $sig is refused: it applied"; exit 1; }
    [[ "$out" == *"unknown body"* ]] || { echo "FAIL N2 an edited $sig is refused with its reason: $out"; exit 1; }
    left=$(db -c "SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'campaigns' AND column_name = 'segment_province'") || exit 2
    [ "$left" = 0 ] || { echo "FAIL N2 a refused migration leaves nothing behind ($sig)"; exit 1; }
  done
fi

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
echo "PASS"
