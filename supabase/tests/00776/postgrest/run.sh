#!/usr/bin/env bash
# PostgREST rehearsal of the panel lists (TG-145 C, review reservation R1). Disposable: a local
# PostgreSQL database and a local PostgREST, synthetic rows only. See README.md.
#   supabase/tests/00776/postgrest/run.sh
# Env: PGBIN (folder of psql, default /usr/lib/postgresql/16/bin), PGHOST/PGPORT/PGUSER (a local
# superuser, default 127.0.0.1:5433 pgtest), POSTGREST (path of the postgrest binary), PGRST_PORT.
# Exit 0 every case passed, 1 a case failed, 2 the rehearsal could not run.
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../../../.." && pwd)"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
PGRST="${POSTGREST:?set POSTGREST to the postgrest binary}"
H="${PGHOST:-127.0.0.1}" P="${PGPORT:-5433}" U="${PGUSER:-pgtest}"
PORT="${PGRST_PORT:-3901}"
SECRET="rehearsal-$(printf 'x%.0s' $(seq 1 40))" # built at run time: a local-only HS256 secret
DB=rehearsal_00776_postgrest
OUT="$DIR/out"
mkdir -p "$OUT"
psql_() { "$BIN/psql" -h "$H" -p "$P" -U "$U" -qAt -v ON_ERROR_STOP=1 "$@"; }

psql_ -d postgres -c "DROP DATABASE IF EXISTS $DB WITH (FORCE)" -c "CREATE DATABASE $DB" >/dev/null || exit 2
psql_ -d "$DB" -f "$DIR/../scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
for pass in 1 2; do
  psql_ -d "$DB" -1 -c "SET SESSION AUTHORIZATION postgres" -f "$ROOT/supabase/migrations/00776_panel_ride_search.sql" >/dev/null \
    || { echo "migration failed (pass $pass)"; exit 2; }
done
psql_ -d "$DB" -f "$DIR/setup.sql" >/dev/null || { echo "setup failed"; exit 2; }

cat > "$OUT/postgrest.conf" <<EOF
db-uri = "postgres://authenticator@$H:$P/$DB"
db-schemas = "public"
db-anon-role = "anon"
db-max-rows = 1000
db-plan-enabled = true
jwt-secret = "$SECRET"
server-host = "127.0.0.1"
server-port = $PORT
log-level = "info"
EOF
"$PGRST" "$OUT/postgrest.conf" > "$OUT/postgrest.log" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null' EXIT
for _ in $(seq 1 50); do curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep 0.2; done
curl -s -o /dev/null "http://127.0.0.1:$PORT/" || { echo "postgrest did not start"; cat "$OUT/postgrest.log"; exit 2; }

rc=0
(cd "$ROOT/packages/api" && REHEARSAL_URL="http://127.0.0.1:$PORT" REHEARSAL_JWT_SECRET="$SECRET" \
  npx vitest run --config "$DIR/vitest.config.mts") > "$OUT/vitest.log" 2>&1 || rc=1
tail -5 "$OUT/vitest.log"

# Plans: PostgREST's own EXPLAIN (ANALYZE, BUFFERS) of the exact requests the services sent.
REHEARSAL_URL="http://127.0.0.1:$PORT" REHEARSAL_JWT_SECRET="$SECRET" node "$DIR/plans.mjs" > "$OUT/plans.txt" 2>&1 || rc=1
echo "plans: $OUT/plans.txt"
[ "$rc" -eq 0 ] && echo PASS || echo FAIL
exit "$rc"
