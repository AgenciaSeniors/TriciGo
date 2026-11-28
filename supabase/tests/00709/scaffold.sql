-- Scaffold of the rehearsal of migration 00709: what it reads and writes, as git has it (the live
-- definitions are compared in the prod rehearsal). Keep it minimal.
SET client_min_messages = warning;

-- Supabase roles. postgres owns public and applies the migration, without superuser (as in
-- production). storage.objects belongs to supabase_storage_admin, as in Supabase. postgres is a
-- member of it here: that stands in for supautils' policy_grants, which lets postgres manage the
-- policies on storage.objects in production (00118 and 00210 did).
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_storage_admin') THEN
    CREATE ROLE supabase_storage_admin NOLOGIN;
  END IF;
END
$roles$;
GRANT supabase_storage_admin TO postgres;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role, supabase_storage_admin;
GRANT USAGE ON SCHEMA public TO supabase_storage_admin;

-- public ------------------------------------------------------------------------------------------
SET ROLE postgres;

CREATE TYPE public.user_role AS ENUM ('customer', 'driver', 'admin', 'super_admin', 'marketing', 'operator');
CREATE TYPE public.document_type AS ENUM ('national_id', 'drivers_license', 'vehicle_registration', 'selfie',
  'vehicle_photo', 'operating_license');

CREATE TABLE public.users (
  id uuid PRIMARY KEY,
  role public.user_role NOT NULL DEFAULT 'customer'
);
CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.users(id)
);
-- 00001, plus mime_type (00116) and the identity columns (00028).
CREATE TABLE public.driver_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE CASCADE,
  document_type public.document_type NOT NULL,
  storage_path text NOT NULL,
  file_name text NOT NULL DEFAULT '',
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  is_verified boolean NOT NULL DEFAULT false,
  verified_by uuid REFERENCES public.users(id),
  verified_at timestamptz,
  rejection_reason text,
  mime_type text,
  verification_notes text,
  face_match_score numeric,
  liveness_passed boolean
);
CREATE TABLE public.admin_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid NOT NULL REFERENCES public.users(id),
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text NOT NULL,
  old_values jsonb,
  new_values jsonb,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.driver_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_actions ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.is_admin() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  RETURN EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND role IN ('admin', 'super_admin'));
END $$;

-- A reduced copy of the review guard (00612, 00650; production runs the 00672-patched body, which
-- also checks the folder on INSERT and lets an operator's ops_* call through). Without a JWT it
-- does nothing, in every version: that is how the migration's UPDATE runs.
CREATE OR REPLACE FUNCTION public.tg_driver_documents_protect_review()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    IF TG_OP = 'INSERT' THEN
      NEW.is_verified := false;
      NEW.verified_by := NULL;
      NEW.verified_at := NULL;
      NEW.rejection_reason := NULL;
    ELSE
      NEW.is_verified := OLD.is_verified;
      NEW.verified_by := OLD.verified_by;
      NEW.verified_at := OLD.verified_at;
      NEW.rejection_reason := OLD.rejection_reason;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER trg_driver_documents_protect_review
  BEFORE INSERT OR UPDATE ON public.driver_documents
  FOR EACH ROW EXECUTE FUNCTION public.tg_driver_documents_protect_review();

GRANT SELECT ON public.users, public.driver_profiles TO authenticated;
RESET ROLE;

-- storage -----------------------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS storage AUTHORIZATION supabase_storage_admin;
GRANT USAGE ON SCHEMA storage TO postgres, anon, authenticated, service_role;
SET ROLE supabase_storage_admin;

CREATE TABLE storage.objects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_id text NOT NULL,
  name text NOT NULL,
  owner uuid,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  metadata jsonb,
  UNIQUE (bucket_id, name)
);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT ALL ON storage.objects TO postgres, anon, authenticated, service_role;

-- Supabase's storage.foldername: the folders of a key, without the file.
CREATE OR REPLACE FUNCTION storage.foldername(name text) RETURNS text[]
LANGUAGE plpgsql AS $function$
DECLARE _parts text[];
BEGIN
  SELECT string_to_array(name, '/') INTO _parts;
  RETURN _parts[1:array_length(_parts, 1) - 1];
END
$function$;
GRANT EXECUTE ON FUNCTION storage.foldername(text) TO PUBLIC;

-- Supabase's storage moves updated_at on every UPDATE of the row, an upsert onto an existing name
-- and any housekeeping write included. That is why 00709 does not read it.
CREATE OR REPLACE FUNCTION storage.update_updated_at_column() RETURNS trigger
LANGUAGE plpgsql AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END
$function$;
CREATE TRIGGER update_objects_updated_at BEFORE UPDATE ON storage.objects
  FOR EACH ROW EXECUTE FUNCTION storage.update_updated_at_column();

-- The driver-documents policies as 00118 and 00210 left them.
CREATE POLICY "driver_documents_insert"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'driver-documents'
  AND (storage.foldername(name))[1] = 'driver-docs'
  AND EXISTS (
    SELECT 1 FROM public.driver_profiles
    WHERE id::text = (storage.foldername(name))[2]
      AND user_id = auth.uid()
  )
);

CREATE POLICY "driver_documents_select"
ON storage.objects FOR SELECT
TO authenticated
USING (
  bucket_id = 'driver-documents'
  AND (
    EXISTS (
      SELECT 1 FROM public.driver_profiles
      WHERE id::text = (storage.foldername(name))[2]
        AND user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.users
      WHERE id = auth.uid()
        AND role = ANY (ARRAY['admin'::public.user_role, 'super_admin'::public.user_role])
    )
  )
);

CREATE POLICY driver_documents_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'driver-documents'
    AND EXISTS (
      SELECT 1 FROM public.driver_profiles
      WHERE driver_profiles.id::text = (storage.foldername(objects.name))[2]
        AND driver_profiles.user_id = auth.uid()
    )
  )
  WITH CHECK (
    bucket_id = 'driver-documents'
    AND (storage.foldername(name))[1] = 'driver-docs'
    AND EXISTS (
      SELECT 1 FROM public.driver_profiles
      WHERE driver_profiles.id::text = (storage.foldername(objects.name))[2]
        AND driver_profiles.user_id = auth.uid()
    )
  );

-- Another bucket's policies (00210): the migration leaves them alone, and its check must not
-- mistake the UPDATE one for one that reaches driver-documents. An UPDATE only reaches rows the
-- caller can also SELECT, hence the read policy.
CREATE POLICY avatars_select_own ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (auth.uid())::text);

CREATE POLICY "Users can update own avatar" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = (auth.uid())::text
  )
  WITH CHECK (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = (auth.uid())::text
  );

RESET ROLE;
