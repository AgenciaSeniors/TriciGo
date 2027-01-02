-- ============================================================
-- 00881 — a login code says which provider sent it, and the watch of the codes looks at every Cuban number (TG-152)
--
-- WHY. A resend goes through the other provider (send-sms-otp), and sms_deliveries cannot say which one sent the code: a
--   notice, a campaign or a SOS to the same number has a row like it, and the receipt of D7 replaces what told them apart.
--   And on 2027-01-01 from 22:18 UTC nobody got in with a code (ETECSA had a problem) and no watch said so:
--   check_sms_login_flow (00710) needs 5 numbers in one hour, and some 15 ask for a code in a whole day.
--   check_sms_digits_logins (00730) judges the last numbers that asked, whatever the hour, but only the +536.
--
-- WHAT
--   0. otp_codes.sent_through, which send-sms-otp writes when a provider accepts the code. Apply this before deploying that
--      function: without the column it sends in the order of sms_routes, as today. The table stays closed to the clients
--      (RLS with no policies) and its rows still go two hours after they expire.
--   A. The two settings that widen it: prefixes ["+53"] and the last 4 numbers. They are in production since
--      2027-01-02 (Eduardo): here they only change a database that still has those of 00730. Worked out over the
--      663 requests of 24 days, 4 numbers in a row without getting in happened once, that night.
--   B. The email had "+536" written in it. Now it names the prefixes of the setting, and it says first to look at
--      the notice of outages of the portal of Digits, which did say it that night.
--
-- When it goes out, to whom, and what it copies (8 days of phones, no code) is as before. The body is patched from the
-- live one with its md5. Rehearsal: supabase/tests/00881/run.sh
-- ============================================================

-- ── 0. Who sent the code ──────────────────────────────────────────────────────────────
-- Nullable and with no default: it does not rewrite the table. A login holds it for an instant; if it cannot have it in two
-- seconds the migration stops, and can be run again.
SET lock_timeout = '2s';
ALTER TABLE public.otp_codes ADD COLUMN IF NOT EXISTS sent_through text;
RESET lock_timeout;
COMMENT ON COLUMN public.otp_codes.sent_through IS
  '00881: the provider (a name of _shared/sms.ts) that accepted the last SMS with this code. Null: not known.';

-- ── A. Settings ───────────────────────────────────────────────────────────────────────
UPDATE public.platform_config SET value = '["+53"]'::jsonb
 WHERE key = 'sms_digits_login_watch_prefixes' AND value = '["+536"]'::jsonb;
UPDATE public.platform_config SET value = '4'::jsonb
 WHERE key = 'sms_digits_login_watch_min_phones' AND value = '2'::jsonb;

-- ── B. The email ──────────────────────────────────────────────────────────────────────
DO $patch$
DECLARE
  c_fn    constant regprocedure := 'public.check_sms_digits_logins()'::regprocedure;
  c_old   constant text := 'ef00519e2f912009cb64bcab394b4d33';  -- 00730, read in production on 2027-01-02
  c_new   constant text := '92dbba33bbc47041cfa2f9bc3cf8741d';
  -- What it says, and what it says now. One line each: a copy pasted from Windows patches the same.
  c_texts constant text[] := ARRAY[
    ARRAY['''[TriciGo] Los +536 no entran con el código por SMS: los últimos ''',
          '''[TriciGo] Los '' || array_to_string(v_prefixes, '', '') || '' no entran con el código por SMS: los últimos '''],
    ARRAY['Los códigos a los +536 no llegan</h2>''',
          'Los códigos a los '' || public._html_escape(array_to_string(v_prefixes, '', '')) || '' no llegan</h2>'''],
    ARRAY[''' números +536</b> que pidieron un código de entrada no lo escribieron. ''',
          ''' números '' || public._html_escape(array_to_string(v_prefixes, '', '')) || ''</b> que pidieron un código de entrada no lo escribieron. '''],
    ARRAY['''Los +536 reciben el código por Digits Cloud, porque D7 no les llega. Mientras dure, quien tenga un +536 ''',
          '''Mientras dure, es probable que nadie con uno de esos números '''],
    ARRAY['''<b>no puede entrar por teléfono</b>.</p>''',
          '''<b>pueda entrar por teléfono</b>.</p>'''],
    ARRAY['|| ''<p><b>Qué revisar, en este orden:</b></p><ol>''',
          '|| ''<p><b>Qué revisar, en este orden:</b></p><ol><li><b>El aviso de cortes</b> en el portal de Digits: si ETECSA tiene un problema, lo dice ahí.</li>'''],
    ARRAY['Vigilante de entradas de los +536 (check_sms_digits_logins, 00730). ''',
          'Vigilante de entradas (check_sms_digits_logins, 00730). '''],
    ARRAY['''[TriciGo] Los +536 volvieron a entrar con el código por SMS''',
          '''[TriciGo] Los '' || array_to_string(v_prefixes, '', '') || '' volvieron a entrar con el código por SMS'''],
    ARRAY['Los códigos a los +536 llegan otra vez</h2>''',
          'Los códigos a los '' || public._html_escape(array_to_string(v_prefixes, '', '')) || '' llegan otra vez</h2>'''],
    ARRAY['''<p>Un número +536 volvió a escribir su código''',
          '''<p>Alguien volvió a escribir su código'''],
    ARRAY['Vigilante de entradas de los +536 (check_sms_digits_logins, 00730). No respondas.',
          'Vigilante de entradas (check_sms_digits_logins, 00730). No respondas.']
  ];
  v_def text;
  v_md5 text;
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = c_fn;
  IF v_md5 = c_new THEN
    RETURN;
  ELSIF v_md5 <> c_old THEN
    RAISE EXCEPTION '00881: check_sms_digits_logins has a body this migration does not know (md5 %)', v_md5;
  END IF;

  v_def := pg_get_functiondef(c_fn);
  FOR i IN 1 .. array_length(c_texts, 1) LOOP
    IF (length(v_def) - length(replace(v_def, c_texts[i][1], ''))) <> length(c_texts[i][1]) THEN
      RAISE EXCEPTION '00881: text % is not there exactly once', i;
    END IF;
    v_def := replace(v_def, c_texts[i][1], c_texts[i][2]);
  END LOOP;
  EXECUTE v_def;

  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = c_fn;
  IF v_md5 <> c_new THEN
    RAISE EXCEPTION '00881: the patched body is not the expected one (md5 %)', v_md5;
  END IF;
END
$patch$;

COMMENT ON FUNCTION public.check_sms_digits_logins() IS
  '00730, 00881: copia los códigos de entrada (otp_codes) de los números de sms_digits_login_watch_prefixes y avisa '
  'cuando los últimos sms_digits_login_watch_min_phones números no escribieron el suyo. check_sms_login_flow (00710) '
  'mira lo mismo por hora.';
COMMENT ON TABLE public.sms_digits_login_codes IS
  '00730, 00881: copia de los códigos de entrada de los números de sms_digits_login_watch_prefixes, sin el código. '
  'La escribe solo check_sms_digits_logins, que borra lo de más de sms_digits_login_watch_window_hours + 24 h.';
