-- rehearsal-exempt: seeds one platform_config row with ON CONFLICT DO NOTHING; there is no function, table or policy to rehearse.
-- TG-37 delivery 2: Digits Cloud is the second SMS provider (_shared/digits.ts).
--
-- The route table of _shared/sms.ts (delivery 1): for each prefix, the providers to try in order.
--   +536 (the Cubacel +5363/+5364 numbers D7 accepts and never delivers): Digits first, then D7.
--   Every other number: D7 first, then Digits when D7 does not accept.
-- While platform_config.sms_balance_status is 'empty', _shared/sms.ts tries D7 last on every route.
--
-- Safe in any order with the functions' deploy: code without the Digits provider drops the unknown
-- name 'digits' and sends through D7, and without DIGITS_PUBLIC_KEY / DIGITS_SECRET_KEY the Digits
-- provider fails fast and the next one is tried.
--
-- ON CONFLICT DO NOTHING: a table already set (from the panel or by hand) is kept.
-- Prefixes have at most 6 digits, never one number: platform_config is readable with the
-- publishable key (00517).
INSERT INTO public.platform_config (key, value)
VALUES ('sms_routes', '{"default": ["d7", "digits"], "+536": ["digits", "d7"]}'::jsonb)
ON CONFLICT (key) DO NOTHING;
