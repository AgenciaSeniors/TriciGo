-- Checks of the rehearsal of 00874 (TG-90). The expected md5 are the live bodies with the two changes made outside Postgres.
DO $t$
DECLARE
  v_terms   public.cms_content;
  v_control public.cms_content;
BEGIN
  SELECT * INTO v_terms FROM public.cms_content WHERE slug = 'terms';
  SELECT * INTO v_control FROM public.cms_content WHERE slug = 'control';
  IF md5(v_terms.body_es) IS DISTINCT FROM '9457cad2f45fc929edca75b52b8a9d59' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T1 terms body_es is the new text', md5(v_terms.body_es));
  END IF;
  IF md5(v_terms.body_en) IS DISTINCT FROM '159d6e415a3a46ac51a0663ab7a45406' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T2 terms body_en is the new text', md5(v_terms.body_en));
  END IF;
  IF (length(v_terms.body_es) - length(replace(v_terms.body_es, 'En un viaje programado, el precio que ves es un estimado', '')))
       / length('En un viaje programado, el precio que ves es un estimado') <> 1 THEN
    INSERT INTO rehearsal._t_fail VALUES ('T3 the sentence is there once, also after a second run', NULL);
  END IF;
  IF v_terms.updated_at <= timestamptz '2026-12-19 06:11:51+00' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T4 updated_at moves', v_terms.updated_at::text);
  END IF;
  IF v_control.updated_at <> timestamptz '2026-05-30 00:00:00+00' OR v_control.body_es <> 'Última actualización: 18 de diciembre de 2026' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T5 other rows are not touched', NULL);
  END IF;
END
$t$;
