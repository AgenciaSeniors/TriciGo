-- Checks of the rehearsal of 00788 (TG-128). The expected md5 are those of the rehearsal run against production
-- on 2026-12-18 inside a transaction that was rolled back.
DO $t$
DECLARE
  v_terms   record;
  v_privacy record;
  v_control record;
BEGIN
  SELECT md5(body_es) es, md5(body_en) en, updated_at FROM public.cms_content WHERE slug = 'terms' INTO v_terms;
  SELECT md5(body_es) es, md5(body_en) en, updated_at FROM public.cms_content WHERE slug = 'privacy' INTO v_privacy;
  SELECT md5(body_es) es, md5(body_en) en, updated_at FROM public.cms_content WHERE slug = 'control' INTO v_control;

  IF v_terms.es IS DISTINCT FROM '21089370e4e377ea33a6c250075b34f9' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T1 terms body_es is the new text', v_terms.es);
  END IF;
  IF v_terms.en IS DISTINCT FROM '9f92a38b9bc5afc2766d29ba58800452' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T2 terms body_en is the new text', v_terms.en);
  END IF;
  IF v_privacy.es IS DISTINCT FROM '5c23c905835c9e49fd570387c5126c56' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T3 privacy body_es is the new text', v_privacy.es);
  END IF;
  IF v_privacy.en IS DISTINCT FROM '7e5215175500044448d7540c83b741c2' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T4 privacy body_en is the new text', v_privacy.en);
  END IF;
  IF v_terms.updated_at < timestamptz '2026-12-01' OR v_privacy.updated_at < timestamptz '2026-12-01' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T5 updated_at moves for both rows', NULL);
  END IF;
  IF v_control.updated_at <> timestamptz '2026-05-30 00:00:00+00'
     OR v_control.es <> md5('Última actualización: 30 de mayo de 2026 — sin cambios') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T6 other rows are not touched', NULL);
  END IF;
  IF EXISTS (SELECT 1 FROM public.cms_content WHERE slug IN ('terms', 'privacy')
             AND (position('—' IN body_es) > 0 OR position('—' IN body_en) > 0)) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T7 no em dash left in terms or privacy', NULL);
  END IF;
END
$t$;
