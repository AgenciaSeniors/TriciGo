#!/usr/bin/env bash
# Rehearsal of migration 00775 (afternoon per-km rate for moto and triciclo, and rain declared by
# hand, TG-168), on the template's contract. scaffold.sql holds production's tariff tables, the
# weather config with its RLS and audit trigger, and the live functions as of 2026-12-17; tests.sql
# checks the new rates, the manual rain and who may press the button. In GREEN mode it also runs
# negative proofs of the migration's own assertions and applies a CRLF copy.
#   supabase/tests/<number>/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/<number>/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests: must PASS
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
# Run tests.sql. psql exits 3 when a statement of it raised an error (ON_ERROR_STOP): that is a
# result, and run_tests returns 3. Any other failure (2: the connection was lost; 1: psql could not
# run the file) means the rehearsal could not run, so it stops the script with exit 2 and the
# message on stderr: exit 1 with a FAIL line is what CI takes as the expected RED. Call it
# directly, never inside $( ), where exit only leaves the subshell.
run_tests() {
  local rc=0
  db -f "$DIR/tests.sql" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run tests.sql (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
       GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail"; exit 2; }

if [ "$MIG" != none ]; then
  # 1st pass in one transaction (as a migration runs), 2nd to prove it is idempotent. As postgres,
  # the scaffold's owner, which is not a superuser (as in production).
  for pass in 1 2; do
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }
  done
fi

run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }

# Negative proofs (GREEN only): each sabotage of the scaffold must make the migration abort with
# its own message, so its assertions are known to bite. Plus a CRLF copy that must apply cleanly.
if [ "$MIG" != none ]; then
  NDB="${DB}_neg"
  ndb() { "$BIN/psql" "${CONN[@]}" -d "$NDB" -qAt -v ON_ERROR_STOP=1 "$@"; }
  fresh() {
    "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
      -c "DROP DATABASE IF EXISTS \"$NDB\" WITH (FORCE)" -c "CREATE DATABASE \"$NDB\"" >/dev/null \
      && ndb -f "$DIR/scaffold.sql" >/dev/null
  }
  neg() { # name, sabotage SQL, expected error fragment
    if ! fresh; then echo "could not build $NDB"; exit 2; fi
    ndb -c "$2" >/dev/null || { echo "could not sabotage for $1"; exit 2; }
    local out
    if out=$(ndb -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" 2>&1); then
      db -c "INSERT INTO rehearsal._t_fail VALUES ('$1', 'the migration applied')" >/dev/null || { echo "could not record a failure" >&2; exit 2; }
    elif ! grep -q -- "$3" <<< "$out"; then
      db -c "INSERT INTO rehearsal._t_fail VALUES ('$1', 'other error')" >/dev/null || { echo "could not record a failure" >&2; exit 2; }
      echo "$out" | grep -m1 ERROR
    fi
  }
  neg "N1 a duplicate afternoon band aborts" \
    "INSERT INTO public.pricing_rules (service_type, time_window_start, time_window_end, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup, base_fare_usd, per_km_rate_usd, per_minute_rate_usd, min_fare_usd) VALUES ('triciclo_basico', '12:00', '18:00', 1, 1, 0, 1, 0.001, 0.001, 0, 0.001)" \
    "expected one active band each"
  neg "N2 a missing moto morning band aborts" \
    "UPDATE public.pricing_rules SET is_active = false WHERE service_type = 'moto_deportiva' AND time_window_start = '06:00'" \
    "expected one active band each"
  neg "N3 a recompute that does nothing aborts" \
    "CREATE OR REPLACE FUNCTION public.recompute_cup_from_usd_prices() RETURNS void LANGUAGE sql AS 'SELECT'" \
    "CUP not recomputed"
  neg "N4 an afternoon rate above every other band aborts" \
    "UPDATE public.pricing_rules SET per_km_rate_usd = 0.3 WHERE service_type = 'triciclo_basico' AND time_window_start <> '12:00'" \
    "above every other band"
  neg "N5 a floor above a band minimum aborts" \
    "UPDATE public.service_type_configs SET min_fare_usd = 100 WHERE slug = 'triciclo_basico'" \
    "fare floor above a band minimum"
  neg "N6 a moto morning rate that moved aborts" \
    "UPDATE public.pricing_rules SET per_km_rate_usd = 0.36 WHERE service_type = 'moto_deportiva' AND time_window_start = '06:00'" \
    "differs from the morning one"
  neg "N7 a get_weather_surge that is not production's aborts" \
    "CREATE OR REPLACE FUNCTION public.get_weather_surge() RETURNS numeric LANGUAGE sql STABLE AS 'SELECT 1.0'" \
    "is not the body this migration replaces"
  neg "N8 a fare estimate that cannot read the surge as anon aborts" \
    "REVOKE EXECUTE ON FUNCTION public.get_weather_surge() FROM anon" \
    "get_weather_surge as anon failed"
  # CRLF copy (a migration pasted from Windows): it must apply and land the same rates and button.
  if fresh; then
    # Removed on every way out, also when the run is interrupted before the rm below.
    crlf="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$crlf"' EXIT; sed 's/$/\r/' "$MIG" > "$crlf"
    rc=0; ndb -1 -c "SET SESSION AUTHORIZATION postgres" -f "$crlf" >/dev/null 2>&1 || rc=$?
    [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply the CRLF copy (psql exited $rc)" >&2; exit 2; }
    got1=""; [ "$rc" -ne 0 ] || got1=$(ndb -c "SELECT string_agg(per_km_rate_cup::text, ',' ORDER BY service_type) FROM public.pricing_rules WHERE time_window_start = '12:00' AND service_type IN ('triciclo_basico','moto_standard','moto_deportiva')") || { echo "could not read what the CRLF copy left" >&2; exit 2; }
    got2=""; [ "$rc" -ne 0 ] || got2=$(ndb -c "SELECT count(*) FROM pg_proc WHERE proname = 'set_manual_rain_surge'") || { echo "could not read what the CRLF copy left" >&2; exit 2; }
    if [ "$rc" -ne 0 ]; then
      db -c "INSERT INTO rehearsal._t_fail VALUES ('N9 a CRLF copy applies', NULL)" >/dev/null || { echo "could not record a failure" >&2; exit 2; }
    elif [ "${got1//$'\r'/}" != "340,340,430" ]; then
      db -c "INSERT INTO rehearsal._t_fail VALUES ('N9 a CRLF copy lands the same rates', NULL)" >/dev/null || { echo "could not record a failure" >&2; exit 2; }
    elif [ "${got2//$'\r'/}" != "1" ]; then
      db -c "INSERT INTO rehearsal._t_fail VALUES ('N9 a CRLF copy creates the button', NULL)" >/dev/null || { echo "could not record a failure" >&2; exit 2; }
    fi
    rm -f "$crlf"
  else
    echo "could not build $NDB"; exit 2
  fi
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$NDB\" WITH (FORCE)" >/dev/null 2>&1
fi
# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
