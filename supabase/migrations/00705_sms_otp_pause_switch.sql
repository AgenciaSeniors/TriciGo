-- 00705: switch to pause login-code SMS (send-sms-otp) without a deploy.
--
-- On 2026-11-25 a signup spike emptied the D7 balance. After the top-up, codes were
-- marked delivered but most did not arrive, so every code was money spent on nothing,
-- and there was no way to stop them short of a deploy.
--
-- platform_config.sms_otp_paused = true makes send-sms-otp send no SMS and store no
-- code; it answers 503 with reason 'sms_paused'. The store-review demo numbers keep
-- working. A read error counts as "not paused". SOS, trusted-contact and bulk SMS do
-- not read it. One row update turns it on or off, from SQL or from Settings →
-- Platform config in the admin panel (super_admin only, audited by
-- tg_platform_config_audit):
--   UPDATE public.platform_config SET value = 'true'::jsonb  WHERE key = 'sms_otp_paused';
--   UPDATE public.platform_config SET value = 'false'::jsonb WHERE key = 'sms_otp_paused';
--
-- Only seeds the row, switched off. ON CONFLICT DO NOTHING keeps a value someone set
-- before this ran. platform_config already has RLS and its grants (00007, 00517); the
-- key is not a secret name, so it stays readable like the other tunables.

INSERT INTO public.platform_config (key, value)
VALUES ('sms_otp_paused', 'false'::jsonb)
ON CONFLICT (key) DO NOTHING;
