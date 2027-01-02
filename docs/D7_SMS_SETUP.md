# Login SMS setup and verification for D7 and Digits Cloud

[The SMS router](../supabase/functions/_shared/sms.ts) selects a provider for
each phone prefix. The WhatsApp fallback was retired in June 2026. The second
SMS provider is Digits Cloud (TG-30, TG-37).

## Setup checklist

- D7 Networks needs an approved account, an approved sender for the destination
  and prepaid credit. The [D7 adapter](../supabase/functions/_shared/d7.ts)
  reads `D7_API_TOKEN` and uses `TriciGo` unless `D7_SENDER_ID` overrides it.
- Digits Cloud needs credit and an approved login template that matches the
  ten-minute validity period. The [Digits adapter](../supabase/functions/_shared/digits.ts)
  uses `DIGITS_PUBLIC_KEY` and `DIGITS_SECRET_KEY`. Without an explicit
  `DIGITS_OTP_TEMPLATE`, the provider uses its default template.
- Keep credentials in the Edge Function secret store. Never put them in
  `platform_config`, this guide, a ticket or a test fixture.
- Check both providers' balance monitors independently. For D7, a fresh
  empty-balance reading moves D7 to the end of the configured chains. Detection
  can take up to 30 minutes. A reading older than two hours no longer changes
  the order.

## Expected routing

[Migration 00727](../supabase/migrations/00727_sms_routes_digits.sql) seeds
`platform_config.sms_routes` only when the row is absent. The configured table
can change without a deployment. The longest matching prefix wins.

| Seeded route | First attempt | Backup |
| --- | --- | --- |
| `+536`, including `+5363` and `+5364` | Digits Cloud | D7 |
| Other numbers, including `+535` | D7 | Digits Cloud |

If the route table is missing, unreadable, invalid or takes more than 1.5 seconds
to load, the router uses D7 alone. This is particularly important for `+536`,
where D7 has accepted requests that subsequently failed.

For a login code the router tries the next provider on rejection or an
acceptance timeout (20 seconds for Digits, 10 for D7). Both attempts carry the
same code. A timeout can still result in two charges. Once a provider accepts,
a slow tracking write does not trigger a second send. A later delivery failure
does not automatically retry the code. Delivery receipts from Digits and
retry policy are tracked in TG-152.

## Verify locally without sending messages

From the repository root, run the routing, phone normalization and sender
tests. They replace the providers or the network with local test doubles.

```sh
pnpm --filter @tricigo/api exec vitest run \
  _shared/sms.test.ts _shared/sms-real.test.ts _shared/sms-phone.test.ts \
  send-sms-otp/index.test.ts send-sms/index.test.ts send-bulk-sms/index.test.ts
```

## Interpret a delivery report

1. The [login handler](../supabase/functions/send-sms-otp/index.ts) returns
   `provider: 'd7'` on success even when Digits handled the request. During
   the 60-second cooldown the same response can mean no new SMS was sent.
   A 503 can indicate paused delivery or an unconfigured route. A 502 means
   no provider confirmed acceptance in time.
2. Use `sms_deliveries.provider` and the request ID to identify the accepting
   provider. A `sent` row records acceptance. Digits rows may stay there even
   after delivery. If the row is missing, check for a timeout or a failed
   tracking write before drawing a conclusion.
3. To evaluate login success, compare distinct requesting numbers that
   completed SMS verification against all distinct requesting numbers in
   each cohort, using the same period and allowing the last codes to expire.
   Keep `+5363`, `+5364` and the `+535` control separate. Report only aggregate
   counts, the UTC window and the definition of success. A provider delivery
   receipt alone cannot establish a successful login.

The [TG-37 measurement](https://github.com/AgenciaSeniors/TriciGo/pull/1437)
covered 4.5 days. Six of eight `+536` numbers signed in, compared with 138 of
156 other numbers. The broader cohorts and shorter period leave the original
seven-day comparison in TG-30 open.
