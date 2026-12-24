-- Checks of 00811. rehearsal.send() inserts as a signed-in user, the way PostgREST does, and
-- returns 'ok' or the SQLSTATE with the constraint or DETAIL that stopped it.
CREATE FUNCTION rehearsal.send(p_ride text, p_sender text, p_body text, p_key text, p_as text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  v_constraint text; v_detail text; v_out text := 'ok';
  v_sender uuid := ('00000000-0000-0000-0000-0000000000' || p_sender)::uuid;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000' || coalesce(p_as, p_sender), true);
  SET LOCAL ROLE authenticated;
  BEGIN
    IF p_key IS NULL THEN
      INSERT INTO public.ride_messages (ride_id, sender_id, body)
        VALUES (('00000000-0000-0000-0000-000000000' || p_ride)::uuid, v_sender, p_body);
    ELSE
      EXECUTE 'INSERT INTO public.ride_messages (ride_id, sender_id, body, client_key) VALUES ($1, $2, $3, $4)'
        USING ('00000000-0000-0000-0000-000000000' || p_ride)::uuid, v_sender, p_body, p_key;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME, v_detail = PG_EXCEPTION_DETAIL;
    v_out := SQLSTATE || ' ' || CASE WHEN v_constraint <> '' THEN v_constraint WHEN SQLSTATE = 'P0001' THEN v_detail ELSE '' END;
  END;
  RESET ROLE;
  RETURN v_out;
END $$;

CREATE FUNCTION rehearsal.want(p_name text, p_got text, p_want text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO rehearsal._t_fail SELECT p_name, format('got %s, want %s', p_got, p_want) WHERE p_got IS DISTINCT FROM p_want $$;

DO $t$
DECLARE v text;
BEGIN
  -- The app versions already installed send no key.
  PERFORM rehearsal.want('T1 a message without a key is saved', rehearsal.send('e01', 'a1', 'sin clave', NULL), 'ok');
  PERFORM rehearsal.want('T2 the same text without a key is saved again', rehearsal.send('e01', 'a1', 'sin clave', NULL), 'ok');
  SELECT count(*)::text INTO v FROM public.ride_messages WHERE body = 'antes';
  PERFORM rehearsal.want('T3 the message from before is still there', v, '1');

  DELETE FROM public.outbox;
  PERFORM rehearsal.want('T4 a message with a key is saved', rehearsal.send('e01', 'a1', 'hola', 'local-1'), 'ok');
  PERFORM rehearsal.want('T5 the same key again is a 23505 on the index', rehearsal.send('e01', 'a1', 'hola', 'local-1'), '23505 ride_messages_sender_client_key');
  SELECT count(*)::text INTO v FROM public.ride_messages WHERE body = 'hola';
  PERFORM rehearsal.want('T6 it is saved once', v, '1');
  SELECT count(*)::text INTO v FROM public.outbox;
  PERFORM rehearsal.want('T7 the other person gets one push', v, '1');
  PERFORM rehearsal.want('T8 another key with the same text is another message', rehearsal.send('e01', 'a1', 'hola', 'local-2'), 'ok');

  -- One person's key never touches another's.
  PERFORM rehearsal.want('T9 the driver can use the rider''s key', rehearsal.send('e01', 'd1', 'del conductor', 'local-1'), 'ok');
  PERFORM rehearsal.want('T10 a stranger can use it in their own ride', rehearsal.send('e02', 'b2', 'de otro viaje', 'local-1'), 'ok');
  PERFORM rehearsal.want('T11 sending as the rider with a used key says 42501, not 23505', rehearsal.send('e01', 'a1', 'x', 'local-1', 'd1'), '42501 ');
  PERFORM rehearsal.want('T12 and with an unused key too', rehearsal.send('e01', 'a1', 'x', 'local-nueva', 'd1'), '42501 ');
  PERFORM rehearsal.want('T13 a stranger to the ride learns nothing about a used key', rehearsal.send('e01', 'b2', 'x', 'local-1'), 'P0001 chat_closed');

  -- The guard of 00653 still decides.
  PERFORM rehearsal.want('T14 a finished ride is closed, with a key', rehearsal.send('e03', 'a1', 'tarde', 'local-3'), 'P0001 chat_closed');
  PERFORM rehearsal.want('T15 a long message is refused, with a key', rehearsal.send('e01', 'a1', repeat('x', 1001), 'local-4'), 'P0001 chat_message_length');
  PERFORM rehearsal.want('T16 an empty key is refused', rehearsal.send('e01', 'a1', 'x', ''), '23514 ride_messages_client_key_length');
  PERFORM rehearsal.want('T17 a key over 100 characters is refused', rehearsal.send('e01', 'a1', 'x', repeat('k', 101)), '23514 ride_messages_client_key_length');

  -- The sender reads its message back by the key; a stranger does not.
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.ride_messages'::regclass AND attname = 'client_key') THEN
    PERFORM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
    SET LOCAL ROLE authenticated;
    EXECUTE $q$ SELECT string_agg(body, ',') FROM public.ride_messages WHERE sender_id = auth.uid() AND client_key = 'local-1' $q$ INTO v;
    RESET ROLE;
    PERFORM rehearsal.want('T18 the sender reads it back by the key', v, 'hola');
    PERFORM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
    SET LOCAL ROLE authenticated;
    EXECUTE $q$ SELECT count(*)::text FROM public.ride_messages WHERE sender_id = '00000000-0000-0000-0000-0000000000a1' $q$ INTO v;
    RESET ROLE;
    PERFORM rehearsal.want('T19 a stranger reads none of them', v, '0');
  ELSE
    PERFORM rehearsal.want('T18 ride_messages has client_key', 'no', 'yes');
  END IF;

  -- Account deletion (anonymize_user_references) moves the rows of both to the anonymous user.
  BEGIN
    UPDATE public.ride_messages SET sender_id = '00000000-0000-0000-0000-000000000099'
      WHERE sender_id = '00000000-0000-0000-0000-0000000000a1';
    UPDATE public.ride_messages SET sender_id = '00000000-0000-0000-0000-000000000099'
      WHERE sender_id = '00000000-0000-0000-0000-0000000000d1';
  EXCEPTION WHEN unique_violation THEN
    PERFORM rehearsal.want('T20 two accounts with the same key can both be deleted', '23505', 'ok');
  END;
END
$t$;
