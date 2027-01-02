#!/usr/bin/env bash
# Rehearsal of migration 00732 (support tickets reach the team, and the answer reaches the person).
#   supabase/tests/00732/run.sh none
#       -> scaffold (prod as captured: the ticket tables, guards and the 00673 bodies) + tests: RED
#   supabase/tests/00732/run.sh supabase/migrations/00732_support_ticket_alerts.sql
#       -> the same + 00732 applied twice, each in one transaction, + tests (GREEN), and then:
#          a wait on the rate-limit row (the alert gives up at 2 s and the ticket is created),
#          a snapshot proving no other function changed, a CRLF copy applied to a fresh database,
#          and negative proofs of the file's guards (unknown bodies, an owner who cannot call a
#          helper, an altered body).
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB=rehearsal_00732
psqlq() { "$BIN/psql" "${CONN[@]}" -qAt -v ON_ERROR_STOP=1 "$@"; }
db() { psqlq -d "$DB" "$@"; }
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
FAILS=()
fail() { FAILS+=("$1"); }

mkdb() {
  psqlq -d postgres -c "DROP DATABASE IF EXISTS \"$1\" WITH (FORCE)" -c "CREATE DATABASE \"$1\"" >/dev/null || { echo "could not create $1"; exit 2; }
  cat "$DIR/scaffold.sql" "$DIR/live-bodies.sql" | psqlq -d "$1" -1 -f - >/dev/null || { echo "scaffold failed for $1"; exit 2; }
  # The two bodies must be prod's, byte for byte (00673's checks pinned them).
  local got
  got=$(psqlq -d "$1" -c "SELECT string_agg(md5(prosrc), ',' ORDER BY proname) FROM pg_proc
                          WHERE proname IN ('ops_reply_ticket', 'ops_update_ticket')") || { echo "could not read $1"; exit 2; }
  [ "$got" = "d20d12828bc22e58cadc2445f6cc5af6,3e0f20ffb58b3a944e45754dfbbf54c5" ] || { echo "scaffold bodies are not prod's: $got"; exit 2; }
}
# Applies a file as postgres (the scaffold's owner, not a superuser, as in prod) in one transaction.
# Prints "applied" or the first error line.
apply() {
  local out
  local rc=0
  out=$({ echo "SET SESSION AUTHORIZATION postgres;"; cat "$2"; } | psqlq -d "$1" -1 -f - 2>&1) || rc=$?
  # Called inside $( ): the caller stops the script (|| exit 2). An error the server raised is 3.
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply $2 (psql exited $rc)" >&2; exit 2; }
  if [ "$rc" -eq 0 ]; then echo applied
  else echo "$out" | tr -d '\r' | grep -m1 -E 'ERROR|FATAL' || echo "failed: $out"; fi
}
SNAP="SELECT string_agg(p.oid::regprocedure::text || '=' || md5(p.prosrc), ';' ORDER BY p.oid::regprocedure::text)
      FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
        AND p.proname NOT IN ('ops_reply_ticket', 'ops_update_ticket', '_support_ticket_push', '_support_ticket_staff_alert')"
BODIES="SELECT string_agg(proname || '=' || md5(prosrc), ',' ORDER BY proname) FROM pg_proc
        WHERE proname IN ('ops_reply_ticket', 'ops_update_ticket', '_support_ticket_push', '_support_ticket_staff_alert')"

mkdb "$DB"
psqlq -d "$DB" -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
                   GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null \
  || { echo "could not create rehearsal._t_fail"; exit 2; }
before=$(db -c "$SNAP") || { echo "could not snapshot"; exit 2; }

if [ "$MIG" != none ]; then
  for pass in 1 2; do
    r=$(apply "$DB" "$MIG") || exit 2; [ "$r" = applied ] || { echo "FAIL migration (pass $pass): $r"; exit 1; }
  done
  after=$(db -c "$SNAP")
  [ "$before" = "$after" ] || fail "snapshot: 00732 changed a function it does not own"
fi

run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }

if [ "$MIG" != none ]; then
  # A wait on the rate-limit row: another transaction holds it for 6 s. The alert gives up at its
  # lock_timeout (2 s), logs alert_failed, and the person's ticket is created well before 6 s.
  U=a7320000-0000-4000-8000-00000000000b
  db -c "INSERT INTO public.users (id, role, full_name) VALUES ('$U', 'customer', 'Pepe Lock')" >/dev/null
  KEY="support-ticket-staff:$U"
  # The holder and the ticket must fall in the same minute window (check_rate_limit's key): start
  # well before the minute changes, or the ticket uses the next window and never waits.
  s=$(date +%S); while (( 10#$s >= 50 )); do sleep 1; s=$(date +%S); done
  db -c "BEGIN; INSERT INTO public.rate_limits (key, window_start, count)
           VALUES ('$KEY', to_timestamp(floor(extract(epoch FROM now()) / 60) * 60), 0)
           ON CONFLICT (key, window_start) DO UPDATE SET count = 0;
         SELECT pg_sleep(6); COMMIT;" >/dev/null 2>&1 &
  HOLDER=$!
  sleep 1
  start=$(date +%s)
  r=$(db -c "BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub', '$U', true);
             INSERT INTO public.support_tickets (id, user_id, category, subject)
             VALUES ('c7320000-0000-4000-8000-00000000000b', '$U', 'other', 'Con espera'); COMMIT;" 2>&1)
  took=$(( $(date +%s) - start ))
  wait "$HOLDER"
  got=$(db -c "SELECT count(*) FROM public.support_tickets WHERE id = 'c7320000-0000-4000-8000-00000000000b'")
  log=$(db -c "SELECT outcome || ':' || (metadata->>'error') FROM public.rpc_attempt_log
               WHERE rpc_name = '_support_ticket_staff_alert' AND target_id = 'c7320000-0000-4000-8000-00000000000b'")
  if [ "$got" != 1 ] || [ "$took" -ge 5 ]; then fail "lock: the ticket waited ${took}s or was not created ($got; $r)"; fi
  case "$log" in alert_failed:*lock*) ;; *) fail "lock: no alert_failed for the lock timeout ($log)";; esac

  # The same bodies from a copy saved with CRLF line ends, applied to a fresh database.
  # Removed on every way out: the checks below can stop the script with exit 2.
  COPIES=$(mktemp -d) || { echo "could not create a temporary folder" >&2; exit 2; }; trap 'rm -rf "$COPIES"' EXIT
  CR="$COPIES/crlf.sql"; sed 's/$/\r/' "$MIG" > "$CR"
  mkdb rehearsal_00732_crlf
  r=$(apply rehearsal_00732_crlf "$CR") || exit 2; [ "$r" = applied ] || fail "crlf: $r"
  a=$(db -c "$BODIES") && b=$(psqlq -d rehearsal_00732_crlf -c "$BODIES") || { echo "could not read what the CRLF copy left" >&2; exit 2; }
  [ "$a" = "$b" ] || fail "crlf: bodies differ ($b)"
  n=$(psqlq -d rehearsal_00732_crlf -c "SELECT count(*) FROM pg_proc WHERE position(chr(13) IN prosrc) > 0
                                         AND proname IN ('ops_reply_ticket', 'ops_update_ticket', '_support_ticket_push', '_support_ticket_staff_alert')") || { echo "could not read what the CRLF copy left" >&2; exit 2; }
  [ "$n" = 0 ] || fail "crlf: $n bodies keep carriage returns"

  # Negative proofs: each guard of the file stops the migration.
  N=rehearsal_00732_neg
  mkdb "$N"
  psqlq -d "$N" -c "SET ROLE postgres; CREATE OR REPLACE FUNCTION public.ops_update_ticket(p_ticket_id uuid, p_status text, p_expected_status text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS \$f\$ BEGIN RETURN NULL; END \$f\$;" >/dev/null
  r=$(apply "$N" "$MIG") || exit 2; case "$r" in *"ops_update_ticket"*"does not know"*) ;; *) fail "negative: unknown ops_update_ticket body not refused ($r)";; esac

  mkdb "$N"
  psqlq -d "$N" -c "SET ROLE postgres; CREATE OR REPLACE FUNCTION public.ops_reply_ticket(p_ticket_id uuid, p_message text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS \$f\$ BEGIN RETURN NULL; END \$f\$;" >/dev/null
  r=$(apply "$N" "$MIG") || exit 2; case "$r" in *"ops_reply_ticket"*"does not know"*) ;; *) fail "negative: unknown ops_reply_ticket body not refused ($r)";; esac

  mkdb "$N"
  psqlq -d "$N" -c "ALTER FUNCTION public._third_party_person_name(text) OWNER TO supabase_admin;
                    REVOKE ALL ON FUNCTION public._third_party_person_name(text) FROM PUBLIC, postgres;" >/dev/null
  r=$(apply "$N" "$MIG") || exit 2; case "$r" in *"cannot execute"*"_third_party_person_name"*) ;; *) fail "negative: an owner who cannot call a helper not refused ($r)";; esac

  mkdb "$N"
  ALT="$COPIES/altered.sql"; sed 's/Ticket nuevo · /Ticket nuevx · /' "$MIG" > "$ALT"
  r=$(apply "$N" "$ALT") || exit 2; case "$r" in *"unexpected bodies"*"_support_ticket_staff_alert"*) ;; *) fail "negative: an altered body not refused ($r)";; esac
  psqlq -d postgres -c "DROP DATABASE IF EXISTS rehearsal_00732_crlf WITH (FORCE)" -c "DROP DATABASE IF EXISTS $N WITH (FORCE)" >/dev/null 2>&1
fi

# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}
psqlq -d postgres -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
[ -n "$fails" ] && while IFS= read -r line; do FAILS+=("$line"); done <<< "$fails"
if [ ${#FAILS[@]} -gt 0 ]; then
  for f in "${FAILS[@]}"; do echo "FAIL $f"; done
  exit 1
fi
echo "PASS"
