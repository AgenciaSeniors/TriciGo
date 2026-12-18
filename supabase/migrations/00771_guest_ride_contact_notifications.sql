-- A request for another passenger does not describe the requester's physical
-- journey. Preserve existing self and cargo notifications and driver SOS.
DO $patch$
DECLARE
  v_patch record;
  v_definition text;
  v_hash text;
  v_old text;
  v_new text;
  v_contact_anchor constant text := '  -- 00704:';
  v_sos_anchor constant text := '  SELECT allowed INTO v_allowed FROM check_rate_limit';
  v_sos_guard constant text := $guard$  IF NEW.ride_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.rides r WHERE r.id = NEW.ride_id
      AND r.customer_id = NEW.reported_by AND NOT r.requester_rides_along
  ) THEN RETURN NEW; END IF;

$guard$;
BEGIN
  FOR v_patch IN SELECT * FROM (VALUES
    ('public.notify_trusted_contacts_on_accept()'::regprocedure,
      'c49b3ba5cd215e0fe7912e625d7d5533', '551b3f811153770dc2d9e685b568784d', false),
    ('public.notify_trusted_contacts_on_complete()'::regprocedure,
      '17e39349fdca192b4dfa38e34f6e25ef', 'f5ee77be3cdc57babc211430101bb0da', false),
    ('public.notify_trusted_contacts_on_sos()'::regprocedure,
      '4fd3e19c7488b558db5c8b8a3bd12fdb', '180cc8b0d72f98ce0b0d1c2d9fc0d412', true)
  ) AS f(signature, old_hash, new_hash, is_sos)
  LOOP
    SELECT md5(prosrc) INTO v_hash FROM pg_proc WHERE oid = v_patch.signature;
    IF v_hash = v_patch.new_hash THEN CONTINUE; END IF;
    IF v_hash IS DISTINCT FROM v_patch.old_hash THEN
      RAISE EXCEPTION '00771: unknown body of % (%)', v_patch.signature, v_hash;
    END IF;
    v_old := CASE WHEN v_patch.is_sos THEN v_sos_anchor ELSE v_contact_anchor END;
    v_new := CASE WHEN v_patch.is_sos THEN replace(v_sos_guard, chr(13), '')
      ELSE '  IF NOT NEW.requester_rides_along THEN RETURN NEW; END IF;' || chr(10) END || v_old;
    v_definition := pg_get_functiondef(v_patch.signature);
    IF (length(v_definition) - length(replace(v_definition, v_old, ''))) / length(v_old) <> 1 THEN
      RAISE EXCEPTION '00771: expected one anchor in %', v_patch.signature;
    END IF;
    EXECUTE replace(v_definition, v_old, v_new);
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = v_patch.signature) IS DISTINCT FROM v_patch.new_hash THEN
      RAISE EXCEPTION '00771: unexpected body after patching %', v_patch.signature;
    END IF;
  END LOOP;
END;
$patch$;
