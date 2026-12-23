#!/usr/bin/env bash
# Rehearsal of 00800 (contract in supabase/tests/README.md).
#   supabase/tests/00800/run.sh none                                       -> must FAIL (exit 1)
#   supabase/tests/00800/run.sh supabase/migrations/00800_support_faqs.sql -> must PASS
# After tests.sql comes the migration without each of its locks, which has to refuse to finish.
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
TMP="$(mktemp -d)"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
admin() { "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 "$@"; }
trap 'admin -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1; rm -rf "$TMP"' EXIT
# As a migration runs: one transaction, as postgres, which is not a superuser (as in production).
apply() { db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" >/dev/null; }
fresh() {
  admin -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail"; exit 2; }
}
fails=0
bad() { echo "FAIL $1"; fails=1; }

fresh
if [ "$MIG" != none ]; then
  for pass in 1 2; do apply "$MIG" || { echo "FAIL migration (pass $pass)"; exit 1; }; done
fi
rc=0; db -f "$DIR/tests.sql" >/dev/null || rc=$?
[ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run tests.sql (psql exited $rc)" >&2; exit 2; }
[ "$rc" -eq 0 ] || bad "tests.sql raised an error"
found=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
while IFS= read -r line; do [ -z "$line" ] || bad "$line"; done <<< "${found//$'\r'/}"
[ "$MIG" != none ] || exit "$fails"

# An edit and a withdrawn question survive running the migration again.
db -c "UPDATE public.support_faqs SET answer_es = 'Editada' WHERE topic = 'offers'; UPDATE public.support_faqs SET is_active = false WHERE topic = 'credits';" >/dev/null
apply "$MIG" || bad "Q0 a third pass did not apply"
[ "$(db -c "SELECT count(*) FROM public.support_faqs WHERE (topic = 'offers' AND answer_es = 'Editada') OR (topic = 'credits' AND NOT is_active)")" = 2 ] || bad "Q0 running it again lost an edit"

refuses() { # name, sed script: a copy of the migration without one lock must not be applied
  sed "$2" "$MIG" > "$TMP/neg.sql"
  if cmp -s "$TMP/neg.sql" "$MIG"; then bad "$1: the mutation changed nothing"; return; fi
  fresh
  if apply "$TMP/neg.sql" 2>/dev/null; then bad "$1: it was applied"; fi
}
refuses "Q1 the table open to the API" '/^REVOKE ALL ON public.support_faqs/d'
refuses "Q2 the writer open to anon" '/^REVOKE ALL ON FUNCTION public.admin_save_support_faq/d'
refuses "Q2 the history open to anon" '/^REVOKE ALL ON FUNCTION public.admin_support_faq_history/d'
refuses "Q3 no RLS" '/^ALTER TABLE public.support_faqs ENABLE ROW LEVEL SECURITY/d'
[ "$fails" -eq 0 ] && echo PASS
exit "$fails"
