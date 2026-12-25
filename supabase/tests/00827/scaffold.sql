-- Loaded after the scaffold and the migration of 00696, which leave the tables of the search and
-- search_pois_smart() as production has it (checked here by md5).
DO $live$
DECLARE v_md5 text := (SELECT md5(prosrc) FROM pg_proc WHERE proname = 'search_pois_smart' AND pronamespace = 'public'::regnamespace);
BEGIN
  IF v_md5 <> '35df27580333180ed2b64ee34d5449b8' THEN
    RAISE EXCEPTION 'search_pois_smart is not the production body (%)', v_md5;
  END IF;
END
$live$;

-- The index the search uses in production for its active places.
CREATE INDEX idx_cuba_pois_active ON public.cuba_pois USING btree (is_active) WHERE is_active = true;

-- 30 thousand places as production has them: one in six is active, the active ones are spread among the
-- others, a third is around Havana, and a few hundred have a category of ours (category_override) or were
-- merged into another place.
SELECT setseed(0.475);
INSERT INTO public.cuba_pois (id, name, name_normalized, category, subcategory, address, tricigo_category, category_override,
                              display_name, confidence, is_active, merged_into, location)
SELECT 1000000 + g, 'Lugar ' || g, 'lugar ' || g, 'tourism', 'x', repeat('calle sin nombre ', 25), c.cat,
       CASE WHEN g % 211 = 0 THEN 'hotel' WHEN g % 223 = 0 THEN 'museum' END, 'Lugar ' || g, 0.8, g % 6 = 0,
       CASE WHEN g % 126 = 0 THEN 1000006 END,
       ST_SetSRID(CASE WHEN random() < 0.33 THEN ST_MakePoint(-82.37 + (random() - 0.5) * 0.5, 23.08 + (random() - 0.5) * 0.24)
                       ELSE ST_MakePoint(-84 + random() * 9.5, 20.2 + random() * 2.6) END, 4326)::geography
  FROM generate_series(1, 30000) AS g
 CROSS JOIN LATERAL (SELECT (ARRAY['other','other','other','other','other','hotel','restaurant','transport','shop','museum'])[1 + (g * 7919 / 6) % 10] AS cat) AS c;
INSERT INTO public.poi_search_names (poi_id, norm, kind)
SELECT p.id, p.name_normalized, 'display' FROM public.cuba_pois p WHERE p.id > 1000000 AND p.is_active AND p.merged_into IS NULL;
INSERT INTO public.cuba_search_keywords (keyword, tricigo_category) VALUES ('hotel', 'hotel'), ('museo', 'museum') ON CONFLICT DO NOTHING;
ANALYZE public.cuba_pois, public.poi_search_names, public.cuba_search_keywords;
