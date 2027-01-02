-- ============================================================
-- Migration 00811: ride_messages.client_key — a chat message sent again
-- because the first answer was lost is saved once (TG-461).
--
-- Why:
--   The offline queue of the chat (the two apps and the web) sends a message
--   again when its answer never arrived. The insert had nothing to recognize it
--   by, so a message the server had already saved was saved twice and pushed
--   twice to the other person.
--
-- What:
--   - client_key: the id the sender's device gave the message. NULL for the
--     app versions already installed, which do not send it.
--   - A unique index per (sender, key). The second insert fails with 23505, and
--     the client reads that as "already saved". The AFTER INSERT push does not
--     run for it, because the row is rolled back.
--
-- Decisions:
--   - The sender is part of the index, and rm_insert only lets a caller insert
--     as itself, so a key never collides with another person's and a 23505
--     says nothing about their messages.
--   - The anonymous user …0099 is outside the index (as in 00657): deleting an
--     account moves its rows there, and the other party of a chat can read a
--     key and reuse it, which would block that person's deletion for good.
--   - No RPC: rm_insert, rm_select and tg_ride_messages_client_guard (00653) keep
--     deciding who writes and when. The guard names no column list, so it does
--     not change.
--   - The table is in the supabase_realtime publication with all its columns, so
--     the new one travels in the events with no change.
--
-- Safe to apply before or after the clients that send the key: they send the
-- message without it while PostgREST does not know the column.
-- ============================================================

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.ride_messages
  ADD COLUMN IF NOT EXISTS client_key text
    CONSTRAINT ride_messages_client_key_length CHECK (char_length(client_key) BETWEEN 1 AND 100);

CREATE UNIQUE INDEX IF NOT EXISTS ride_messages_sender_client_key
  ON public.ride_messages (sender_id, client_key)
  WHERE client_key IS NOT NULL AND sender_id <> '00000000-0000-0000-0000-000000000099'::uuid;

COMMENT ON COLUMN public.ride_messages.client_key IS
  '00811: id the sender''s device gave the message, unique per sender. A repeated send fails with 23505 and the client takes it as already saved. NULL from older app versions.';

-- IF NOT EXISTS would accept an index or a column of that name with another shape.
DO $check$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
    WHERE i.indexrelid = to_regclass('public.ride_messages_sender_client_key')
      AND i.indrelid = 'public.ride_messages'::regclass
      AND i.indisunique AND i.indisvalid
      AND pg_get_indexdef(i.indexrelid) LIKE '%(sender_id, client_key) WHERE%'
      AND pg_get_expr(i.indpred, i.indrelid) LIKE '%00000000-0000-0000-0000-000000000099%'
  ) THEN
    RAISE EXCEPTION '00811: ride_messages_sender_client_key is not the index this migration creates';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.ride_messages'::regclass AND conname = 'ride_messages_client_key_length'
  ) THEN
    RAISE EXCEPTION '00811: ride_messages.client_key already existed without its length check';
  END IF;
END
$check$;
