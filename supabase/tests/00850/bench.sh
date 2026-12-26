#!/usr/bin/env bash
# What 00850 changes in time, with 50,000 made-up rows per table. Not part of the rehearsal: CI does
# not run it. Same connection variables as run.sh; it creates and drops its own database.
#   supabase/tests/00850/bench.sh supabase/migrations/00850_admin_check_once_per_query.sql
set -eu
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: bench.sh <migration file>}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
PSQL=("${PGBIN:-/usr/lib/postgresql/16/bin}/psql" "${CONN[@]}" -qAt -v ON_ERROR_STOP=1)
"${PSQL[@]}" -d postgres -c "DROP DATABASE IF EXISTS bench_00850 WITH (FORCE)" -c "CREATE DATABASE bench_00850" 2>/dev/null
db() { "${PSQL[@]}" -d bench_00850 "$@"; }
db -f "$DIR/scaffold.sql" >/dev/null
# Row widths of production on 2026-12-25: about 250 bytes a user, 700 a driver profile, 1,300 a ride.
db >/dev/null <<'SQL'
INSERT INTO public.users (id, created_at, filler) SELECT md5('u' || n)::uuid, now() - n * interval '7 minutes', repeat(md5(n::text), 5) FROM generate_series(1, 50000) n;
ANALYZE public.users;
INSERT INTO public.driver_profiles (id, user_id, created_at, filler) SELECT md5('d' || n)::uuid, md5('u' || n)::uuid, now() - n * interval '7 minutes', repeat(md5(n::text), 19) FROM generate_series(1, 50000) n;
ANALYZE public.driver_profiles;
INSERT INTO public.rides (id, customer_id, driver_id, status, created_at, filler)
SELECT md5('r' || n)::uuid, md5('u' || (n % 5000 + 1))::uuid, md5('d' || (n % 800 + 1))::uuid, 'completed', now() - n * interval '7 minutes', repeat(md5(n::text), 38) FROM generate_series(1, 50000) n;
INSERT INTO public.notifications (id, user_id) SELECT md5('n' || n)::uuid, md5('u' || (n % 5000 + 1))::uuid FROM generate_series(1, 50000) n;
INSERT INTO public.ride_location_events (id, ride_id, driver_id) SELECT md5('p' || n)::uuid, md5('r' || (n % 200 + 1))::uuid, md5('d' || (n % 200 % 800 + 1))::uuid FROM generate_series(1, 50000) n;
CREATE TABLE probe.times (moment text, query text, ms numeric);
CREATE FUNCTION probe.time(p_moment text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  q record;
  v_json json;
BEGIN
  FOR q IN SELECT * FROM (VALUES
    ('1 admin: the newest 20 users', 8, 'SELECT * FROM public.users ORDER BY created_at DESC LIMIT 20'),
    ('2 admin: page 50 of users', 8, 'SELECT * FROM public.users ORDER BY created_at DESC LIMIT 20 OFFSET 1000'),
    ('3 admin: the newest 20 drivers', 8, 'SELECT d.*, u.role FROM public.driver_profiles d JOIN public.users u ON u.id = d.user_id ORDER BY d.created_at DESC LIMIT 20'),
    ('4 admin: the newest 20 rides', 8, 'SELECT * FROM public.rides ORDER BY created_at DESC LIMIT 20'),
    ('5 admin: how many rides', 8, 'SELECT count(*) FROM public.rides'),
    ('6 admin: how many notifications', 8, 'SELECT count(*) FROM public.notifications'),
    ('7 admin: the points of the trails', 8, 'SELECT count(*) FROM public.ride_location_events'),
    ('8 passenger: own notifications, no index', 1, 'SELECT count(*) FROM public.notifications'),
    ('9 operator: the newest 20 rides', 7, 'SELECT * FROM public.rides ORDER BY created_at DESC LIMIT 20')
  ) v(name, who, sql) LOOP
    PERFORM set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000000' || q.who, true);
    SET LOCAL ROLE authenticated;
    FOR i IN 1..5 LOOP
      EXECUTE 'EXPLAIN (ANALYZE, TIMING OFF, FORMAT JSON) ' || q.sql INTO v_json;
      RESET ROLE;
      INSERT INTO probe.times VALUES (p_moment, q.name, (v_json -> 0 ->> 'Execution Time')::numeric);
      SET LOCAL ROLE authenticated;
    END LOOP;
    RESET ROLE;
  END LOOP;
END
$$;
VACUUM ANALYZE;
SELECT probe.time('before');
SQL
db -c '\timing on' -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" | tail -1 | sed 's/^Time/The migration/'
db -c "ANALYZE" -c "SELECT probe.time('after')" >/dev/null
# Without the indexes: what the wrapped call gives by itself.
db -c "DROP INDEX public.idx_users_created_at, public.idx_rides_created_at, public.idx_driver_profiles_created_at" -c "SELECT probe.time('wrapped')" >/dev/null
echo "query | before | after, without the indexes | after (ms, median of 5)"
db -F ' | ' -c "SELECT query, round(percentile_cont(0.5) WITHIN GROUP (ORDER BY ms) FILTER (WHERE moment = 'before')::numeric, 1),
  round(percentile_cont(0.5) WITHIN GROUP (ORDER BY ms) FILTER (WHERE moment = 'wrapped')::numeric, 1),
  round(percentile_cont(0.5) WITHIN GROUP (ORDER BY ms) FILTER (WHERE moment = 'after')::numeric, 1)
  FROM probe.times GROUP BY 1 ORDER BY 1"
"${PSQL[@]}" -d postgres -c "DROP DATABASE bench_00850 WITH (FORCE)"
