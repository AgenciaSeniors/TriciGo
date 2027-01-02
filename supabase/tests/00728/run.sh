#!/usr/bin/env bash
# Rehearsal of 00728 (TG-27, watchdog for public.spatial_ref_sys), from supabase/tests/_template.
# scaffold.sql copies production's spatial_ref_sys (owner, row 4326, 8500 rows, ACL); tests.sql
# attacks it as anon and checks what the watchdog says and emails. After GREEN, N1-N10 below.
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

# 00728 only, after GREEN. Each one applies a variant to a fresh scaffold:
#   N1 the live row 4326 was changed before the apply: the migration must abort, not copy it;
#   N2 a CRLF copy (pasted from Windows into the SQL Editor) applies, and the watchdog says ok;
#   N3-N10 a copy that breaks one self-check must abort: clients can run the watchdog, the job is
#   not scheduled, the check swallows its errors (also split over two lines), it calls
#   net.http_post, service_role cannot read the backup, the backup has a policy or anon can write it.

if [ "$MIG" != none ]; then
  NEG="${DB}_neg"
  neg() { "$BIN/psql" "${CONN[@]}" -d "$NEG" -qAt -v ON_ERROR_STOP=1 "$@"; }
  fresh() {
    "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
      -c "DROP DATABASE IF EXISTS \"$NEG\" WITH (FORCE)" -c "CREATE DATABASE \"$NEG\"" >/dev/null || { echo "could not create $NEG"; exit 2; }
    neg -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed ($NEG)"; exit 2; }
  }
  fail() { db -c "INSERT INTO rehearsal._t_fail VALUES ('$1', NULL)" >/dev/null || { echo "could not record a failure" >&2; exit 2; }; }
  # Only an error the server raised counts as refused (psql exits 3): anything else, and the check could not run.
  applies() {
    local rc=0
    neg -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" >/dev/null 2>&1 || rc=$?
    [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply $1 (psql exited $rc)" >&2; exit 2; }
    return "$rc"
  }
  # Removed on every way out: the checks below can stop the script with exit 2.
  VARIANT="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$VARIANT"' EXIT

  fresh
  neg -c "SET ROLE anon; UPDATE public.spatial_ref_sys SET proj4text = '+proj=longlat +ellps=intl +no_defs' WHERE srid = 4326" >/dev/null \
    || { echo "could not alter row 4326 ($NEG)"; exit 2; }
  if applies "$MIG"; then fail 'N1 the migration refuses to copy an altered row 4326'; fi

  fresh
  perl -pe 's/\n/\r\n/' "$MIG" > "$VARIANT"   # sed s/$/\r/ is GNU-only
  if ! applies "$VARIANT"; then
    fail 'N2 a CRLF copy applies'
  else
    st=$(neg -c "SET ROLE postgres; SELECT public.check_spatial_ref_sys() ->> 'status'"); rc=$?
    [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not read what the CRLF copy left (psql exited $rc)" >&2; exit 2; }
    [ "$rc" -eq 0 ] || st=error
    st=${st//$'\r'/}
    [ "$st" = ok ] || fail "N2 after a CRLF apply the watchdog says ok (got $st)"
  fi

  # A variant must differ from the migration, or the check below would prove nothing.
  variant() {
    if cmp -s "$MIG" "$VARIANT"; then echo "variant $1 did not change the migration"; exit 2; fi
    fresh
    if applies "$VARIANT"; then fail "$1"; fi
  }
  grep -v '^REVOKE ALL ON FUNCTION public.check_spatial_ref_sys()' "$MIG" > "$VARIANT"
  variant 'N3 the migration aborts when clients can run the watchdog'
  grep -v "^SELECT cron.schedule('check-spatial-ref-sys'" "$MIG" > "$VARIANT"
  variant 'N4 the migration aborts when the job is not scheduled'
  perl -pe "print \"  BEGIN PERFORM 1; EXCEPTION WHEN OTHERS THEN NULL; END;\n\" if /^  RETURN jsonb_build_object\('status', v_status, 'grants'/" "$MIG" > "$VARIANT"
  variant 'N5 the migration aborts when the check swallows its errors'
  perl -pe "s/PERFORM public\.cron_http_post\('[^']*',/PERFORM net.http_post(/" "$MIG" > "$VARIANT"
  variant 'N6 the migration aborts when the check calls net.http_post'
  grep -v '^GRANT SELECT ON public.spatial_ref_sys_baseline TO service_role;' "$MIG" > "$VARIANT"
  variant 'N7 the migration aborts when service_role cannot read the backup'
  perl -pe "print \"  BEGIN PERFORM 1; EXCEPTION WHEN\n      OTHERS THEN NULL; END;\n\" if /^  RETURN jsonb_build_object\('status', v_status, 'grants'/" "$MIG" > "$VARIANT"
  variant 'N8 the migration aborts when WHEN and OTHERS are on two lines'
  perl -pe "print \"CREATE POLICY rehearsal_open ON public.spatial_ref_sys_baseline FOR SELECT USING (true);\n\" if /^-- ── Self-checks/" "$MIG" > "$VARIANT"
  variant 'N9 the migration aborts when the backup has a policy'
  perl -pe "print \"GRANT INSERT ON public.spatial_ref_sys_baseline TO anon;\n\" if /^-- ── Self-checks/" "$MIG" > "$VARIANT"
  variant 'N10 the migration aborts when anon can write the backup'

  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$NEG\" WITH (FORCE)" >/dev/null 2>&1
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
