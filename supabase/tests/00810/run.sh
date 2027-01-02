#!/usr/bin/env bash
# Rehearsal of 00810 (TG-152), from supabase/tests/_template, plus races between real sessions,
# negative runs of the migration's own checks and a CRLF copy.
#   supabase/tests/00810/run.sh none                                              -> must FAIL (exit 1): the steps of the webhook
#                                                                                    deployed today, with the defects production has
#   supabase/tests/00810/run.sh supabase/migrations/00810_apply_d7_sms_receipt.sql -> migration twice + everything: must PASS
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
# No PostGIS needed.
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
MAIN="rehearsal_$(basename "$DIR")"
DB="$MAIN"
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

# A database with the scaffold, the scale of status-ranks.psv and a copy of the rows before the migration.
fresh() {
  DB="$1"
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 -c "SET client_min_messages = warning" \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         CREATE TABLE rehearsal.ranks (status text PRIMARY KEY, rank int NOT NULL);
         CREATE TABLE rehearsal.before AS SELECT * FROM public.sms_deliveries;
         GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;
         GRANT SELECT ON rehearsal.ranks TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail"; exit 2; }
  grep -vE '^(#|[[:space:]]*$)' "$DIR/status-ranks.psv" | tr -d '\r' \
    | db -c "COPY rehearsal.ranks FROM STDIN (DELIMITER '|')" >/dev/null || { echo "could not load status-ranks.psv"; exit 2; }
}
# In one transaction, as a migration runs, and as postgres: the owner, which is not a superuser.
# As run_tests: 3 is an error the migration raised; any other failure is of the connection or of the machine.
apply() {
  local rc=0
  db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply $(basename "$1") (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}
quote() { printf "'%s'" "${1//\'/\'\'}"; }
record() { db -c "INSERT INTO rehearsal._t_fail VALUES ($(quote "$1"), $(quote "${2:-}"))" >/dev/null || { echo "could not record a failure" >&2; exit 2; }; }
one() { local v; v=$(db -c "$1") || return; printf '%s' "${v//$'\r'/}"; }

# ── Races: two sessions, one message ──
# A does its part and keeps its transaction open. B starts, and run.sh waits until Postgres says that
# A is blocking it. Only then A is told to end. Each step waits for the one before: there are no
# fixed sleeps, and a race in which B never had to wait fails (C0), because it proved nothing.
OUT="$(mktemp -d)" || { echo "could not create a temporary folder" >&2; exit 2; }
trap 'rm -rf "$OUT"' EXIT
wait_for() { # a query that answers t when it is time; up to 20 s
  local i
  for i in $(seq 1 400); do
    [ "$(one "$1" 2>/dev/null)" = t ] && return 0
    sleep 0.05
  done
  return 1
}
race() { # $1 label, $2 SQL of A, $3 how A ends, $4 SQL of B
  local label="$1" a b
  PGAPPNAME="race_a_$label" db -c "BEGIN" -c "$2" -c "SELECT rehearsal.hold('$label')" -c "$3" > "$OUT/$label.a" 2>&1 &
  a=$!
  wait_for "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = 'race_a_$label' AND wait_event = 'PgSleep')" \
    || record "C0 $label: the first session got to hold its transaction" "$(head -c 300 "$OUT/$label.a")"
  PGAPPNAME="race_b_$label" db -c "$4" > "$OUT/$label.b" 2>&1 &
  b=$!
  wait_for "SELECT EXISTS (SELECT 1 FROM pg_stat_activity b JOIN pg_stat_activity a ON a.pid = ANY (pg_blocking_pids(b.pid))
                            WHERE b.application_name = 'race_b_$label' AND a.application_name = 'race_a_$label' AND b.wait_event_type = 'Lock')" \
    || record "C0 $label: the second session had to wait for the first" "$(head -c 300 "$OUT/$label.b")"
  db -c "INSERT INTO rehearsal.go VALUES ('$label')" >/dev/null || exit 2
  wait "$a"; wait "$b"
}
receive() { echo "SELECT rehearsal.receive('$1', '$2', rehearsal.payload('$1', '$2'))"; }
# What the row says, with its hours compared to the ones of each session's transaction.
row() { one "SELECT coalesce((SELECT status || ' ' || coalesce(to_char(delivered_at AT TIME ZONE 'UTC', 'HH24:MI:SS.US'), 'no hour') FROM public.sms_deliveries WHERE request_id = '$1'), 'no row')"; }
expect() { [ "$2" = "$3" ] || record "$1" "expected [$3], got [$2]"; }
# The hour of a session: its transaction began when now() says, which receive() stored.
answer() { grep -o '{.*}' "$OUT/$1" | tail -1; }

races() {
  local n=$1 has
  has=$(one "SELECT rehearsal.has_function()")
  db -c "SELECT rehearsal.send('c' || g, '+5355530001') FROM generate_series(1, 4) g" >/dev/null || exit 2

  # C1: a failure that crosses a delivery. C2: a delivery that crosses a failure.
  race c1 "$(receive c1 delivered)" COMMIT "$(receive c1 un_delivered)"
  expect "C1 a failure that waited for the delivery does not replace it" "$(row c1 | cut -d' ' -f1)" delivered
  race c2 "$(receive c2 un_delivered)" COMMIT "$(receive c2 delivered)"
  expect "C2 a delivery that waited for the failure is stored" "$(row c2 | cut -d' ' -f1)" delivered

  # C3: the same delivery twice at once: the hour is the one of the first.
  race c3 "$(receive c3 delivered); SELECT to_char(delivered_at AT TIME ZONE 'UTC', 'HH24:MI:SS.US') FROM public.sms_deliveries WHERE request_id = 'c3'" COMMIT "$(receive c3 delivered)"
  expect "C3 two deliveries at once keep the hour of the first" "$(row c3)" "delivered $(grep -Eo '^[0-9]{2}:[0-9]{2}:[0-9.]+' "$OUT/c3.a" | head -1)"

  # C4: the first one fails after writing: the second decides as if it had never come.
  race c4 "$(receive c4 delivered)" ROLLBACK "$(receive c4 un_delivered)"
  expect "C4 a receipt whose transaction was undone leaves nothing behind" "$(row c4)" "un_delivered no hour"

  # C5 to C7: there is no row yet. C5 is the row of 2026-12-04, 'delivered' and 'sent' 1 ms apart.
  race c5 "$(receive c5 delivered)" COMMIT "$(receive c5 sent)"
  expect "C5 'delivered' and 'sent' at once, with no row, end delivered" "$(row c5 | cut -d' ' -f1)" delivered
  race c6 "$(receive c6 delivered)" ROLLBACK "$(receive c6 sent)"
  expect "C6 the second one makes the row when the first is undone" "$(row c6)" "sent no hour"
  race c7 "SELECT rehearsal.send('c7', '+5355530007')" COMMIT "$(receive c7 delivered)"
  expect "C7 a delivery that crosses the record of its send is stored over it" "$(row c7 | cut -d' ' -f1)" delivered
  expect "C7 and the row keeps what the send recorded" "$(one "SELECT recipient FROM public.sms_deliveries WHERE request_id = 'c7'")" "+5355530007"

  # C8: the record of the send crosses a receipt that is creating the row.
  race c8 "$(receive c8 delivered)" COMMIT "SELECT rehearsal.send('c8', '+5355530008')"
  expect "C8 the send finds the row of the receipt and leaves it" "$(row c8 | cut -d' ' -f1) $(grep -c 'duplicate key value violates unique constraint "sms_deliveries_request_id_key"' "$OUT/c8.b")" "delivered 1"

  # C11: two receipts at once, each with its own msg_id and tag, over a row that has none.
  local ids="rehearsal.payload('c11', 'sent') || jsonb_build_object('msg_id', 'first', 'tag', 'first')"
  db -c "SELECT rehearsal.send('c11', '+5355530011')" >/dev/null || exit 2
  race c11 "SELECT rehearsal.receive('c11', 'sent', $ids)" COMMIT "SELECT rehearsal.receive('c11', 'delivered', replace(($ids)::text, 'first', 'second')::jsonb)"
  expect "C11 the receipt that waited keeps the ids that the first one stored" \
    "$(one "SELECT status || ' ' || msg_id || ' ' || tag FROM public.sms_deliveries WHERE request_id = 'c11'")" "delivered first first"

  if [ "$has" = t ]; then
    expect "C9 the answers of the sessions that waited" \
      "$(for i in c1 c2 c3 c4 c5 c6 c7; do answer "$i.b" | sed 's/.*"changed": \([a-z]*\), "outcome": "\([a-z_]*\)".*/\1:\2/'; done | tr '\n' ' ')" \
      "false:kept true:advanced false:kept true:advanced false:kept true:created true:advanced "
  fi

  # C10: a burst. Six clients at once, each with one kind of receipt for the same n messages, one
  # transaction per receipt, as the webhook gets them. Half of the messages have the row of our send.
  db -c "SELECT rehearsal.send('burst-' || g, '+5355500000') FROM generate_series(2, $n, 2) g" >/dev/null || exit 2
  local k=0 s pids=()
  for s in delivered sent un_delivered delivered sent failed; do
    k=$((k + 1)); db -c "CALL rehearsal.client($k, '$s', $n)" > "$OUT/burst.$k" 2>&1 & pids+=($!)
  done
  for s in "${pids[@]}"; do wait "$s" || record "C10 a client of the burst ended with an error" "$(cat "$OUT"/burst.* | head -c 300)"; done
  expect "C10 every message of the burst is delivered, once, with the hour of its first delivery" \
    "$(one "SELECT count(*) || ' messages, ' || count(*) FILTER (WHERE d.status <> 'delivered') || ' not delivered, ' || count(*) FILTER (WHERE d.delivered_at IS NULL OR d.sent_at IS NULL) || ' without hours'
              FROM public.sms_deliveries d WHERE d.request_id LIKE 'burst-%'")" "$n messages, 0 not delivered, 0 without hours"
  if [ "$has" = t ]; then
    # The receipt that says it changed the row to delivered is one per message, and its hour is the one stored.
    expect "C10 one receipt per message says it stored the delivery, and the hour is its own" \
      "$(one "SELECT count(*) || ' of ' || count(DISTINCT b.id) || ', ' || count(*) FILTER (WHERE b.at <> d.delivered_at) || ' with another hour'
                FROM rehearsal.burst b JOIN public.sms_deliveries d ON d.request_id = b.id
               WHERE b.status = 'delivered' AND (b.answer ->> 'changed')::boolean")" "$n of $n, 0 with another hour"
  fi
}

fresh "$MAIN"
if [ "$MIG" != none ]; then
  # 1st pass in one transaction, 2nd to prove it is idempotent.
  for pass in 1 2; do
    apply "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }
  done
fi
run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }
races 150

if [ "$MIG" != none ]; then
  # N: the migration has to refuse, by itself, what would leave it half done. Each line edits a copy.
  refuses() { # $1 name, $2 text the error has to carry, $3 SQL before (as postgres), $4 sed over the file
    local copy="$OUT/copy.sql" err
    fresh "${MAIN}_neg"
    db -c "SET ROLE postgres; $3" >/dev/null || { echo "could not prepare $1"; exit 2; }
    sed "$4" "$MIG" > "$copy"
    if [ -n "$4" ] && cmp -s "$copy" "$MIG"; then DB="$MAIN"; record "$1" "the edit changed nothing"; return; fi
    if err=$(apply "$copy" 2>&1); then DB="$MAIN"; record "$1" "it was applied"; return; fi
    case "$err" in *"$2"*) DB="$MAIN" ;; *) DB="$MAIN"; record "$1" "$(printf '%s' "$err" | grep -m1 ERROR)" ;; esac
  }
  CHECK="ALTER TABLE public.sms_deliveries DROP CONSTRAINT sms_deliveries_status_check; ALTER TABLE public.sms_deliveries ADD CONSTRAINT sms_deliveries_status_check CHECK (status IN"
  OLD="'queued','sent','scheduled','delivered','un_delivered','expired','failed','rejected','unknown'"
  refuses "N1 refuses a database without 00710" "is 00710 missing" "$CHECK ($OLD))" ""
  refuses "N2 refuses a status with no place on the scale" "are not the ones of the scale" "$CHECK ($OLD,'insufficient_credit','not_reachable','spam_content','blocked'))" ""
  refuses "N3 refuses to end with the function open to clients" "a client can execute" "" "/^REVOKE ALL ON FUNCTION public.apply_d7_sms_receipt/d"
  refuses "N4 refuses to end without the GRANT of service_role" "service_role cannot execute" "" "s/^GRANT \(EXECUTE ON FUNCTION public.apply_d7_sms_receipt.*\) TO service_role;/REVOKE \1 FROM service_role;/"
  refuses "N5 refuses to end as SECURITY DEFINER" "must not be SECURITY DEFINER" "" "s/^ LANGUAGE plpgsql/ LANGUAGE plpgsql SECURITY DEFINER/"
  refuses "N6 refuses to leave a row without sent_at" "rows without sent_at" "" "s/^ WHERE sent_at IS NULL;/ WHERE false;/"
  refuses "N7 refuses to leave a delivery with another status" "still shows another status" "" "s/^   AND delivered_at IS NOT NULL;/   AND false;/"

  refuses "N9 refuses a status with other characters than a-z and _" "are not the ones of the scale" "$CHECK ($OLD,'insufficient_credit','not_reachable','spam_content','route_2'))" ""
  refuses "N10 refuses to end without the default" "sent_at has no default" "" "/^ALTER TABLE public.sms_deliveries ALTER COLUMN sent_at SET DEFAULT now();/d"
  refuses "N11 refuses a function whose body fails on this table" "null value in column \"route\"" "ALTER TABLE public.sms_deliveries ADD COLUMN route text NOT NULL DEFAULT 'x'; ALTER TABLE public.sms_deliveries ALTER COLUMN route DROP DEFAULT" ""
  refuses "N12 refuses a function that names a column that does not exist" "no_such_column" "" "s/       SET status        = p_status,/       SET no_such_column = p_status,/"
  refuses "N13 refuses a function that does not answer as it should" "apply_d7_sms_receipt answered" "" "s/'outcome', 'kept', 'status', v_status/'outcome', 'advanced', 'status', v_status/"

  # N8: a copy with Windows line endings (pasted into the SQL Editor) passes the same checks.
  fresh "${MAIN}_crlf"
  sed 's/$/\r/' "$MIG" > "$OUT/crlf.sql"
  if apply "$OUT/crlf.sql" >/dev/null && run_tests; then
    crlf=$(one "SELECT count(*) || coalesce(' ' || min(name), '') FROM rehearsal._t_fail") || { echo "could not read what the CRLF copy left" >&2; exit 2; }; DB="$MAIN"
    [ "$crlf" = 0 ] || record "N8 a CRLF copy passes the same checks" "$crlf"
  else
    DB="$MAIN"; record "N8 a CRLF copy applies and its checks run"
  fi
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"${MAIN}_neg\" WITH (FORCE)" -c "DROP DATABASE IF EXISTS \"${MAIN}_crlf\" WITH (FORCE)" >/dev/null 2>&1
fi

# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(db -c "SELECT name || coalesce(': ' || nullif(detail, ''), '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$MAIN\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
