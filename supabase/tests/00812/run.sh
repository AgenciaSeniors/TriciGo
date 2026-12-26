#!/usr/bin/env bash
# 00812: a company request loses its contact data when it is approved or rejected (TG-251).
#   supabase/tests/00812/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00812/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests: must PASS,
#                                                               then the negative cases and two decisions
#                                                               at the same time, below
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
# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi

[ "$MIG" = none ] && { echo "PASS"; exit 0; }
# Negative cases, each on a fresh scaffold and with no file on disk: $1 name, $2 SQL run before,
# $3 the text of the migration to apply, $4 "stops" (it must refuse, saying $5, and leave nothing) or
# a query that must answer t afterwards.
bad=0
try() {
  local got err applied=yes
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
  [ -z "$2" ] || db -c "$2" >/dev/null || { echo "could not prepare: $1"; exit 2; }
  err=$(printf '%s\n' "$3" | db -1 -c "SET SESSION AUTHORIZATION postgres" -f - 2>&1 >/dev/null) || applied=no
  if [ "$4" = stops ]; then
    got=$(db -c "SELECT count(*) FROM pg_proc WHERE proname = '_close_corporate_request'") || exit 2
    [ "$applied" = no ] && [ "${got//$'\r'/}" = 0 ] && [[ "$err" == *"$5"* ]] || { echo "FAIL $1: applied=$applied, ${err:0:200}"; bad=1; }
  else
    [ "$applied" = yes ] || { echo "FAIL $1: ${err:0:200}"; bad=1; return; }
    got=$(db -c "$4") || exit 2
    [ "${got//$'\r'/}" = t ] || { echo "FAIL $1: got ${got:-nothing}"; bad=1; }
  fi
}
SQL=$(tr -d '\r' < "$MIG")
OLD="'00000000-0000-4000-8000-000000000001'"
KEPT="SELECT (SELECT contact_phone FROM corporate_accounts WHERE id = $OLD) = '+5351111101' AND (SELECT contact_name IS NULL AND resolution = 'approved' FROM corporate_request_details WHERE account_id = $OLD)"
GONE="SELECT contact_phone = '' AND contact_email IS NULL FROM corporate_accounts WHERE id = $OLD"

try "X1 another live body of the reader stops it" \
  "CREATE OR REPLACE FUNCTION public.get_corporate_request_details(p_account_id uuid) RETURNS jsonb LANGUAGE sql AS 'SELECT NULL::jsonb'" \
  "$SQL" stops "unexpected body"
try "X2 a copy with Windows line endings applies the same" "" "$(printf '%s\n' "$SQL" | awk '{ printf "%s\r\n", $0 }')" "$KEPT"
ONE=$(printf '%s\n' "$SQL" | sed "s/c_erase_contact_on CONSTANT text\[\] := ARRAY\['rejected'\];/c_erase_contact_on CONSTANT text[] := ARRAY['rejected', 'approved'];/")
[ "$ONE" != "$SQL" ] || { echo "FAIL X3 the switch is not that one line any more"; bad=1; }
try "X3 changing the one line erases the contact of an approved company too" "" "$ONE" "$GONE"
try "X4 a reader that did not arrive as written stops it" "" \
  "$(printf '%s\n' "$SQL" | sed "s/'comments', d.comments)/'comments', d.comments, 'more', 1)/")" stops "did not arrive as written"

# Two people decide at the same time, each in a session and with the UPDATE of the panel of before
# 00812 (by id only). The first keeps its transaction open until the second waits for the row.
# $1 name, $2 what the first writes, $3 what the second writes, $4 the query that must answer t.
decide() { # $1 the user, $2 what to write, $3 run before as pgtest, $4 run after, before the commit
  printf "BEGIN;\n%s\nSET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub', '%s', true);\nUPDATE public.corporate_accounts SET %s WHERE id = '00000000-0000-4000-8000-000000000004';\nRESET ROLE;\n%s\nCOMMIT;\n" "$3" "$1" "$2" "$4"
}
until_true() { # a DO that waits, 20 seconds at most
  printf 'DO $w$ BEGIN FOR i IN 1..400 LOOP PERFORM pg_stat_clear_snapshot(); IF %s THEN RETURN; END IF; PERFORM pg_sleep(0.05); END LOOP; RAISE EXCEPTION $m$the other session never came$m$; END $w$;' "$1"
}
race() {
  local got said first_pid first_rc=0
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
  db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >/dev/null || { echo "FAIL $1: the migration"; bad=1; return; }
  decide cccccccc-cccc-4ccc-8ccc-cccccccccccc "$2" "" \
    "$(until_true "EXISTS (SELECT FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'second' AND wait_event_type = 'Lock')")" \
    | PGAPPNAME=first db -f - >/dev/null & first_pid=$!
  said=$(decide eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee "$3" \
    "$(until_true "EXISTS (SELECT FROM pg_locks l JOIN pg_stat_activity a USING (pid) WHERE a.application_name = 'first' AND l.relation = 'public.corporate_accounts'::regclass AND l.mode = 'RowExclusiveLock')")" "" \
    | PGAPPNAME=second db -f - 2>&1 >/dev/null)
  wait "$first_pid" || first_rc=$?
  [ "$first_rc" = 0 ] && [[ "$said" != *"never came"* ]] || { echo "the race could not run: $1 ($first_rc, ${said:0:200})" >&2; exit 2; }
  [[ "$said" == *"corporate_request_decided"* ]] || { echo "FAIL $1: the second was not refused, ${said:-it wrote}"; bad=1; }
  got=$(db -c "$4") || exit 2
  [ "${got//$'\r'/}" = t ] || { echo "FAIL $1: the first decision did not stay"; bad=1; }
}
BOTH="SELECT a.status = d.resolution AND d.resolved_by = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' AND a.contact_phone"
WHICH="FROM corporate_accounts a JOIN corporate_request_details d ON d.account_id = a.id WHERE a.id = '00000000-0000-4000-8000-000000000004' AND d.contact_name IS NULL"
race "Y1 rejected and approved at the same time" "status = 'rejected', suspended_reason = 'No'" "status = 'approved', approved_at = now()" \
  "$BOTH = '' AND a.status = 'rejected' AND a.approved_at IS NULL $WHICH"
race "Y2 approved and rejected at the same time" "status = 'approved', approved_at = now()" "status = 'rejected', suspended_reason = 'No'" \
  "$BOTH = '+5351111104' AND a.status = 'approved' AND a.suspended_reason IS NULL $WHICH"

# Z1 the migration crosses a request that is being sent: the form writes the account and then its
# details. The migration waits at its first lock, holding nothing the form needs, and both finish.
# With the locks the other way round one of the two dies in a deadlock.
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
SENT="'00000000-0000-4000-8000-0000000000aa'"
printf "BEGIN;\nINSERT INTO public.corporate_accounts (id, name, contact_phone, created_by) VALUES (%s, 'Enviando', '+5350000000', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');\n%s\nINSERT INTO public.corporate_request_details (account_id, contact_name) VALUES (%s, 'Persona');\nCOMMIT;\n" \
  "$SENT" "$(until_true "EXISTS (SELECT FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'migration' AND wait_event_type = 'Lock')")" "$SENT" \
  | PGAPPNAME=form db -f - >/dev/null 2>&1 & form_pid=$!
said=$( { until_true "EXISTS (SELECT FROM pg_locks l JOIN pg_stat_activity a USING (pid) WHERE a.application_name = 'form' AND l.relation = 'public.corporate_accounts'::regclass AND l.mode = 'RowExclusiveLock')"; cat "$MIG"; } \
  | PGAPPNAME=migration db -1 -c "SET SESSION AUTHORIZATION postgres" -f - 2>&1 >/dev/null) || { echo "FAIL Z1 the migration: ${said:0:200}"; bad=1; }
wait "$form_pid" || { echo "FAIL Z1: the request was lost"; bad=1; }
[[ "$said" != *"never came"* ]] || { echo "Z1 could not run" >&2; exit 2; }

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
[ "$bad" = 0 ] || exit 1
echo "PASS"
