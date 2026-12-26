-- 00827 (TG-475): searching "hotel" or "restaurante" stops reading every active place.
--
-- search_pois_smart() adds to the matches by name every place of the category that the words ask for. No
-- index knows that category (COALESCE(category_override, tricigo_category)), so Postgres walks the 20
-- thousand active places, which are spread among 112 thousand rows, or a location index of 25 MB where the
-- inactive ones are too. In memory that is 50 to 400 ms. When it has to come from the disk it passes the 3
-- seconds that the public access has, and the person gets no place of ours: 8 of 188 searches in the 24
-- hours before this migration. Read in production on 2026-12-24: "hotel" reads 9,400 to 11,000 blocks
-- (73 to 86 MB), and a search by name ("coppelia"), which skips that part, 700.
--
-- One index of about 200 kB, with the active places only, by that same expression. No function changes and
-- no result changes. Building it reads the table once. Meanwhile the searches go on and whoever writes a
-- place waits, also a ride being asked for: its trigger learns the places people choose
-- (tg_rides_learn_poi_picks, 00584). A client has 8 seconds for that, so the migration gives itself 5, and
-- only 2 of them to wait for the table. Past that it stops, without having done anything, and it can be run
-- again. With the table in memory it takes a fraction of a second: run just before
-- SELECT count(pg_column_size(p.*)) FROM public.cuba_pois p;
--
-- Rehearsal: supabase/tests/00827/run.sh.

SET lock_timeout = '2s';
SET statement_timeout = '5s';

CREATE INDEX IF NOT EXISTS idx_cuba_pois_active_category
  ON public.cuba_pois ((COALESCE(category_override, tricigo_category)))
  WHERE is_active AND merged_into IS NULL;

RESET statement_timeout;
RESET lock_timeout;

DO $check$
DECLARE
  v_def text := (SELECT pg_get_indexdef(i.indexrelid) FROM pg_index i
                  WHERE i.indexrelid = to_regclass('public.idx_cuba_pois_active_category') AND i.indisvalid);
BEGIN
  IF v_def IS DISTINCT FROM 'CREATE INDEX idx_cuba_pois_active_category ON public.cuba_pois USING btree '
      || '(COALESCE(category_override, tricigo_category)) WHERE (is_active AND (merged_into IS NULL))' THEN
    RAISE EXCEPTION '00827: idx_cuba_pois_active_category is not the index this migration creates (%)', v_def;
  END IF;
END
$check$;
