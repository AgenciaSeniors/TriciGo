\ir ../00743/scaffold.sql
SET ROLE postgres;
\ir ../../migrations/00743_phones_from_abroad.sql
-- Start with 00475, reconcile the comment-only difference in the captured
-- production body, and apply the real 00715 migration with its MD5 guard.
\ir ../../migrations/00475_sos_sms_drop_leading_emoji.sql
DO $$
BEGIN
  EXECUTE replace(pg_get_functiondef('public.notify_trusted_contacts_on_sos()'::regprocedure),
    chr(128680) || '-led alert SMS', 'emoji-led alert SMS');
END $$;
\ir ../../migrations/00715_sos_sms_reporter_name.sql
DO $$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.notify_trusted_contacts_on_sos()'::regprocedure)
      <> '4fd3e19c7488b558db5c8b8a3bd12fdb' THEN
    RAISE EXCEPTION 'SOS rehearsal did not reproduce the observed live body';
  END IF;
END $$;
ALTER TABLE public.rides ADD COLUMN requester_rides_along boolean NOT NULL DEFAULT true;
RESET ROLE;
