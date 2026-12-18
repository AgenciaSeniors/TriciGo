-- The vehicle rules of 00781 as that migration writes them (copied, not included, so this rehearsal
-- tests 00782 against a fixed 00781). Regenerate from supabase/migrations/00781_*.sql if it changes.
CREATE OR REPLACE FUNCTION public.tg_vehicles_delivery_rules()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_becomes boolean := NEW.type = 'bicicleta' AND (TG_OP = 'INSERT' OR OLD.type <> 'bicicleta');
BEGIN
  -- The photo has to be reviewed after this date: the one of the previous vehicle does not serve.
  -- Only the server writes it.
  IF TG_OP = 'INSERT' THEN
    -- A first vehicle has no date: sign-up uploads its photo before it saves the vehicle, and the
    -- review comes later. Any vehicle after another gets now(): a photo reviewed before belongs to
    -- an earlier vehicle (one that may itself have been changed to this kind).
    IF EXISTS (SELECT 1 FROM public.vehicles o
                WHERE o.driver_id = NEW.driver_id AND o.id IS DISTINCT FROM NEW.id) THEN
      NEW.photo_required_since := now();
    ELSE
      NEW.photo_required_since := NULL;
    END IF;
  ELSIF (OLD.type = 'bicicleta') <> (NEW.type = 'bicicleta') THEN
    NEW.photo_required_since := now();
  ELSE
    NEW.photo_required_since := OLD.photo_required_since;
  END IF;

  IF NEW.type = 'bicicleta' THEN
    IF v_becomes THEN
      NEW.accepts_cargo := true;
      NEW.max_cargo_weight_kg := LEAST(COALESCE(NEW.max_cargo_weight_kg, 15), 15);
    ELSIF NEW.accepts_cargo IS NOT TRUE THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'La bicicleta solo hace envíos: no se puede apagar la carga.',
        DETAIL = 'bicycle_cargo_required';
    ELSIF NEW.max_cargo_weight_kg IS NULL THEN
      NEW.max_cargo_weight_kg := 15;
    ELSIF NEW.max_cargo_weight_kg > 15 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Una bicicleta lleva hasta 15 kg.',
        DETAIL = 'bicycle_weight_limit';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;
CREATE OR REPLACE TRIGGER trg_vehicles_delivery_rules
  BEFORE INSERT OR UPDATE ON public.vehicles
  FOR EACH ROW EXECUTE FUNCTION public.tg_vehicles_delivery_rules();

CREATE OR REPLACE FUNCTION public.tg_driver_profiles_vehicle_photo()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_vehicle public.vehicles%ROWTYPE;
  v_ok      boolean;
BEGIN
  -- tg_vehicles_client_guard locks this profile before it changes the type, so the vehicle read here
  -- is the one being approved.
  SELECT * INTO v_vehicle FROM public.vehicles v
   WHERE v.driver_id = NEW.id AND v.is_active ORDER BY v.created_at DESC, v.id DESC LIMIT 1;
  IF v_vehicle.type = 'bicicleta' OR v_vehicle.photo_required_since IS NOT NULL THEN
    SELECT d.is_verified AND (v_vehicle.photo_required_since IS NULL OR d.verified_at > v_vehicle.photo_required_since)
      INTO v_ok
      FROM public.driver_documents d
     WHERE d.driver_id = NEW.id AND d.document_type::text = 'vehicle_photo'
     ORDER BY d.uploaded_at DESC NULLS LAST, d.id DESC LIMIT 1;
    IF v_ok IS NOT TRUE THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Falta verificar la foto del vehículo actual.',
        DETAIL = 'vehicle_photo_not_verified';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;
CREATE OR REPLACE TRIGGER trg_driver_profiles_vehicle_photo
  BEFORE UPDATE OF status ON public.driver_profiles
  FOR EACH ROW WHEN (NEW.status::text = 'approved' AND OLD.status::text <> 'approved')
  EXECUTE FUNCTION public.tg_driver_profiles_vehicle_photo();

