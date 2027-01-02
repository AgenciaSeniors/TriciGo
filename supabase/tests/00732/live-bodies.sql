-- ops_update_ticket and ops_reply_ticket as they are in prod: copied byte for byte from 00673,
-- whose checks pinned these bodies (md5 3e0f20ff… and d20d1282…). No later migration redefines them.
SET ROLE postgres;
CREATE OR REPLACE FUNCTION public.ops_update_ticket(p_ticket_id uuid, p_status text, p_expected_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_me uuid := auth.uid();
  v_t  public.support_tickets%ROWTYPE;
BEGIN
  IF NOT (public.is_ops_staff() OR public.is_marketing()) THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('open', 'in_progress', 'waiting_user', 'resolved', 'closed') THEN
    RETURN jsonb_build_object('error', 'invalid_status');
  END IF;

  SELECT * INTO v_t FROM public.support_tickets WHERE id = p_ticket_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'ticket_not_found');
  END IF;
  IF v_t.user_id = v_me THEN
    RETURN jsonb_build_object('error', 'self_action');
  END IF;
  IF v_t.status IS DISTINCT FROM p_expected_status THEN
    RETURN jsonb_build_object('error', 'ticket_changed', 'status', v_t.status);
  END IF;
  IF v_t.status = p_status THEN
    RETURN jsonb_build_object('success', true, 'status', p_status);
  END IF;

  -- The dates as the client guard (00663) sets them: from resolved to closed the date stays.
  UPDATE public.support_tickets
     SET status = p_status, updated_at = now(),
         resolved_at = CASE WHEN p_status IN ('resolved', 'closed')
                            THEN CASE WHEN v_t.status IN ('resolved', 'closed') THEN COALESCE(v_t.resolved_at, now()) ELSE now() END
                            ELSE NULL END
   WHERE id = v_t.id;

  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, old_values, new_values)
  VALUES (v_me, 'ticket_status', 'support_ticket', v_t.id::text,
          jsonb_build_object('status', v_t.status), jsonb_build_object('status', p_status));

  RETURN jsonb_build_object('success', true, 'status', p_status);
END
$function$;

CREATE OR REPLACE FUNCTION public.ops_reply_ticket(p_ticket_id uuid, p_message text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_me     uuid := auth.uid();
  v_msg    text := NULLIF(btrim(COALESCE(p_message, '')), '');
  v_t      public.support_tickets%ROWTYPE;
  v_row    public.ticket_messages%ROWTYPE;
  v_status text;
BEGIN
  IF NOT (public.is_ops_staff() OR public.is_marketing()) THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  IF v_msg IS NULL THEN
    RETURN jsonb_build_object('error', 'message_required');
  END IF;
  IF length(v_msg) > 4000 THEN
    RETURN jsonb_build_object('error', 'message_too_long');
  END IF;

  SELECT * INTO v_t FROM public.support_tickets WHERE id = p_ticket_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'ticket_not_found');
  END IF;
  IF v_t.user_id = v_me THEN
    RETURN jsonb_build_object('error', 'self_action');
  END IF;

  INSERT INTO public.ticket_messages (ticket_id, sender_id, message, is_admin, created_at)
  VALUES (v_t.id, v_me, v_msg, true, now())
  RETURNING * INTO v_row;

  -- Answering an open ticket starts working on it (the panel did this in a second call).
  v_status := v_t.status;
  IF v_t.status = 'open' THEN
    UPDATE public.support_tickets SET status = 'in_progress', updated_at = now() WHERE id = v_t.id;
    v_status := 'in_progress';
  END IF;

  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, new_values)
  VALUES (v_me, 'ticket_reply', 'support_ticket', v_t.id::text,
          jsonb_build_object('message_id', v_row.id, 'status', v_status));

  RETURN jsonb_build_object('success', true, 'status', v_status, 'message', to_jsonb(v_row));
END
$function$;

REVOKE ALL ON FUNCTION public.ops_update_ticket(uuid, text, text), public.ops_reply_ticket(uuid, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ops_update_ticket(uuid, text, text), public.ops_reply_ticket(uuid, text)
  TO authenticated, service_role;
RESET ROLE;
