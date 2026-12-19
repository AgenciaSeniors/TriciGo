-- Checks of the rehearsal of 00788 (TG-128). The expected md5 of terms are those of the rehearsal run against
-- production on 2026-12-18 inside a transaction that was rolled back. Those of privacy were recomputed on this
-- scaffold (the production bodies) after the retention sentence changed with rounds 1 and 2 of the cross-review of
-- PR #1640.
DO $t$
DECLARE
  v_terms   record;
  v_privacy record;
  v_control record;
BEGIN
  SELECT md5(body_es) es, md5(body_en) en, updated_at FROM public.cms_content WHERE slug = 'terms' INTO v_terms;
  SELECT md5(body_es) es, md5(body_en) en, updated_at FROM public.cms_content WHERE slug = 'privacy' INTO v_privacy;
  SELECT md5(body_es) es, md5(body_en) en, updated_at FROM public.cms_content WHERE slug = 'control' INTO v_control;

  IF v_terms.es IS DISTINCT FROM 'd617876b6b17f6be65219a6ea9b665e4' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T1 terms body_es is the new text', v_terms.es);
  END IF;
  IF v_terms.en IS DISTINCT FROM 'd3687c1fb3587b213feb1e0a68b9ca63' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T2 terms body_en is the new text', v_terms.en);
  END IF;
  IF v_privacy.es IS DISTINCT FROM '0e4b4d1c4c08a04542ebec4264e61729' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T3 privacy body_es is the new text', v_privacy.es);
  END IF;
  IF v_privacy.en IS DISTINCT FROM 'fb74fad5acc9cec5251d34226bfc61b9' THEN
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
  IF NOT EXISTS (SELECT 1 FROM public.cms_content WHERE slug = 'privacy'
      AND position('borramos los documentos que subiste; si alguno quedara guardado por un error, escríbenos y lo borramos. A los 2 años, tus viajes salen de tu historial y les quitamos las direcciones y las notas; los registros de pagos y de la billetera los guardamos en nuestra contabilidad.' IN body_es) > 0
      AND position('we delete the documents you uploaded; if one stays stored because of an error, write to us and we will delete it. After 2 years, your rides leave your history and we remove their addresses and notes; we keep the records of payments and of the wallet in our accounting.' IN body_en) > 0
      AND position('se borran tus documentos' IN body_es) = 0 AND position('anonimizan' IN body_es) = 0
      AND position('your documents are deleted' IN body_en) = 0 AND position('anonymized after' IN body_en) = 0) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T8 privacy retention promises only what the system does', NULL);
  END IF;
END
$t$;
