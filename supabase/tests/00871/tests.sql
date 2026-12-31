SET ROLE postgres;
CREATE FUNCTION rehearsal.check(label text, ok boolean, result jsonb) RETURNS void LANGUAGE sql AS $$
  INSERT INTO rehearsal._t_fail SELECT label, result::text WHERE ok IS NOT TRUE;
$$;

-- Exercise the RPC as authenticated. The session user owns the disposable cluster.
CREATE FUNCTION rehearsal.submit(r public.rides, penalized boolean, before_stars numeric DEFAULT NULL,
  after_stars numeric DEFAULT NULL, reason text DEFAULT 'changed_plans')
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE result jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.sub',coalesce(r.customer_id::text,''),true);
  SET LOCAL ROLE authenticated;
  result := public.cancel_ride_with_impact(r.id, reason, r.status, r.driver_id,
    r.driver_redispatch_at, penalized, before_stars, after_stars);
  SET LOCAL ROLE postgres;
  PERFORM set_config('request.jwt.claim.sub','',true);
  RETURN result;
END $$;

DO $tests$
DECLARE
  rpc regprocedure := to_regprocedure('public.cancel_ride_with_impact(uuid,text,public.ride_status,uuid,timestamptz,boolean,numeric,numeric)');
  r public.rides;
  stale public.rides;
  v jsonb;
  pushes bigint;
BEGIN
  IF rpc IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('passenger cancellation must check the confirmed impact', 'missing RPC');
    RETURN;
  END IF;
  PERFORM rehearsal.check('only authenticated clients can execute',
    NOT has_function_privilege('anon',rpc,'EXECUTE') AND
    NOT has_function_privilege('service_role',rpc,'EXECUTE') AND has_function_privilege('authenticated',rpc,'EXECUTE'), NULL);

  r := rehearsal.seed(interval '120 seconds');
  v := rehearsal.submit(r,false);
  PERFORM rehearsal.check('inclusive grace boundary',
    v @> '{"success":true,"rating_penalized":false}' AND
    NOT EXISTS (SELECT 1 FROM cancellation_rating_events WHERE ride_id=r.id), v);

  r := rehearsal.seed(interval '120.001 seconds');
  stale := r;
  stale.customer_id := NULL;
  v := rehearsal.submit(stale,false);
  PERFORM rehearsal.check('missing identity',v->>'error'='unauthenticated',v);
  stale.customer_id := gen_random_uuid();
  v := rehearsal.submit(stale,false);
  PERFORM rehearsal.check('other passenger',v->>'error'='unauthorized',v);
  stale := r;
  stale.driver_id := gen_random_uuid();
  v := rehearsal.submit(stale,false);
  PERFORM rehearsal.check('different driver',v->>'error'='ride_cancel_version_changed',v);
  stale := r;
  stale.driver_redispatch_at := now();
  v := rehearsal.submit(stale,false);
  PERFORM rehearsal.check('different dispatch',v->>'error'='ride_cancel_version_changed',v);
  v := rehearsal.submit(r,NULL);
  PERFORM rehearsal.check('unknown impact',v->>'error'='invalid_cancel_expectation',v);

  pushes := (SELECT count(*) FROM rehearsal.push);
  v := rehearsal.submit(r,false);
  PERFORM rehearsal.check('1 ms late returns the actual impact without reporting success',
    v @> '{"error":"ride_cancel_impact_changed","rating_penalized":true,"stars_before":4.8,"stars_after":4.6}'
    AND v->>'success' IS DISTINCT FROM 'true',v);
  v := rehearsal.submit(r,true,4.80,NULL);
  PERFORM rehearsal.check('missing projected rating',v->>'error'='ride_cancel_impact_changed',v);
  v := rehearsal.submit(r,true,4.79,4.60);
  PERFORM rehearsal.check('prior rating changed',v->>'error'='ride_cancel_impact_changed',v);
  v := rehearsal.submit(r,true,4.80,4.61);
  PERFORM rehearsal.check('projected rating changed',v->>'error'='ride_cancel_impact_changed',v);
  PERFORM rehearsal.check('refusal rolls back all effects',
    EXISTS (SELECT 1 FROM rides WHERE id=r.id AND status='accepted' AND canceled_at IS NULL) AND
    EXISTS (SELECT 1 FROM ride_offers WHERE ride_id=r.id AND status='pending' AND responded_at IS NULL) AND
    EXISTS (SELECT 1 FROM users WHERE id=r.customer_id AND cancellation_count=0 AND last_cancellation_at IS NULL) AND
    EXISTS (SELECT 1 FROM customer_profiles WHERE user_id=r.customer_id AND rating_avg=4.80) AND
    NOT EXISTS (SELECT 1 FROM cancellation_rating_events WHERE ride_id=r.id) AND
    NOT EXISTS (SELECT 1 FROM rehearsal.cancel_notices WHERE ride_id=r.id),v);
  PERFORM rehearsal.check('refusal leaves no push in the queue',(SELECT count(*) FROM rehearsal.push) = pushes,
    (SELECT to_jsonb(count(*)) FROM rehearsal.push));

  v := rehearsal.submit(r,true,(v->>'stars_before')::numeric,(v->>'stars_after')::numeric);
  PERFORM rehearsal.check('fresh confirmation commits once',
    v @> '{"success":true,"rating_penalized":true}' AND
    EXISTS (SELECT 1 FROM rides WHERE id=r.id AND status='canceled') AND
    EXISTS (SELECT 1 FROM ride_offers WHERE ride_id=r.id AND status='superseded') AND
    EXISTS (SELECT 1 FROM users WHERE id=r.customer_id AND cancellation_count=1) AND
    EXISTS (SELECT 1 FROM customer_profiles WHERE user_id=r.customer_id AND rating_avg=4.60) AND
    EXISTS (SELECT 1 FROM cancellation_rating_events WHERE ride_id=r.id) AND
    (SELECT count(*)=1 FROM rehearsal.cancel_notices WHERE ride_id=r.id),v);
  PERFORM rehearsal.check('and that one does push',(SELECT count(*) FROM rehearsal.push) > pushes,NULL);
  v := rehearsal.submit(r,false);
  PERFORM rehearsal.check('retry sees closed ride',v->>'error'='ride_already_closed'
    AND (SELECT count(*)=1 FROM rehearsal.cancel_notices WHERE ride_id=r.id),v);

  UPDATE cancellation_fee_configs SET free_cancel_window_s=45 WHERE service_type='moto_standard';
  r := rehearsal.seed(interval '46 seconds');
  v := rehearsal.submit(r,false);
  PERFORM rehearsal.check('custom window elapsed',v->>'error'='ride_cancel_impact_changed',v);
  v := rehearsal.submit(r,true,4.80,4.60,'safety');
  PERFORM rehearsal.check('impact improved',
    v @> '{"error":"ride_cancel_impact_changed","rating_penalized":false}',v);
  v := rehearsal.submit(r,false,NULL,NULL,'safety');
  PERFORM rehearsal.check('safety remains exempt',v @> '{"success":true,"rating_penalized":false}',v);
  r := rehearsal.seed(interval '46 seconds',false);
  v := rehearsal.submit(r,false);
  PERFORM rehearsal.check('first eligible cancellation stays free',v @> '{"success":true,"rating_penalized":false}',v);
  r := rehearsal.seed(interval '46 seconds');
  DELETE FROM customer_profiles WHERE user_id=r.customer_id;
  v := rehearsal.submit(r,true,NULL,NULL);
  PERFORM rehearsal.check('matching unknown ratings',v @> '{"success":true,"rating_penalized":true}',v);

  -- Somebody who drives and travels as a passenger: the preview says 4.80 -> 4.60 and cancel_ride 4.80 -> 4.80.
  r := rehearsal.seed(interval '46 seconds');
  UPDATE users SET role='driver' WHERE id=r.customer_id;
  v := rehearsal.submit(r,false);
  PERFORM rehearsal.check('a driver who travels still confirms the penalty',
    v @> '{"error":"ride_cancel_impact_changed","rating_penalized":true}',v);
  v := rehearsal.submit(r,true,4.80,4.60);
  PERFORM rehearsal.check('and once is enough',v @> '{"success":true,"rating_penalized":true}',v);
END
$tests$;
