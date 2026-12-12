#!/usr/bin/env bash
# Runs the production probe on a fresh copy of the scaffold, as production runs it (as postgres),
# and shows that nothing stayed. First build it:
#   python supabase/tests/00745/make-prod-probe.py local /tmp/probe-local.sql
#   PGBIN=/usr/lib/postgresql/18/bin bash supabase/tests/00745/prod-probe-local.sh /tmp/probe-local.sql
# Expected: "PROBE 00745 OK: 0 of 33 checks failed" (the dispatch checks and the push recipient
# run only where find_best_drivers and pg_net exist), and the same guard md5 before and after.
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
PROBE="${1:?usage: prod-probe-local.sh <probe.sql>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="probe_00745_local"
q() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -c "$1"; }
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
"$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
guard="SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc WHERE oid = 'public.tg_vehicles_client_guard()'::regprocedure"
echo "before: guard $(q "$guard")"
"$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -c "SET SESSION AUTHORIZATION postgres" -f "$PROBE" 2>&1 | grep -v NOTICE | grep -oE "PROBE 00745 [A-Z]+: [^{]*|\"failed\": \[[^]]*\]"
echo "after: guard $(q "$guard"), review_status columns $(q "SELECT count(*) FROM information_schema.columns WHERE table_name = 'vehicles' AND column_name = 'review_status'")"
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
