# SMS routes, delivery 2: Digits Cloud as the second provider (TG-37) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Login codes to the Cubacel `+536` numbers, which D7 accepts and never delivers, go out through Digits Cloud first. Every other number keeps D7 first and moves to Digits when D7 does not accept. While D7's balance is empty, D7 is tried last everywhere.

**Architecture:** `_shared/digits.ts` is the Digits Cloud sender (HMAC-signed REST API). `_shared/sms.ts` (delivery 1) registers it as `digits`, gives every provider a time limit, and reads `platform_config.sms_balance_status` next to `sms_routes` to try D7 last while its balance is `empty`. Migration 00727 seeds `sms_routes`. The three functions that send SMS (`send-sms-otp`, `send-sms`, `send-bulk-sms`) do not change.

**Tech Stack:** Deno Edge Functions tested with vitest (`packages/api/vitest.config.ts` already includes `supabase/functions/_shared/**/*.test.ts` and the three functions' tests).

Jira: TG-37. Delivery 1: `docs/superpowers/plans/2026-11-29-sms-routes-tg37-delivery-1.md` (PR #1310). Follow-up: delivery 3 (Digits' delivery webhook, the move on a failed DLR and on a resend).

---

## What was measured

- **D7 cannot reach `+5363`/`+5364`** (delivery 1 plan): every send is accepted and the DLR says `un_delivered` ~10 s later. On 2026-12-01, after delivery 1, 15 of 15 codes to `+536` failed and 60 of 60 to `+535` arrived.
- **Prelude failed the same way** (2026-12-01): accepted, then `undeliverable` from ETECSA within 1 s, from a single provider. Discarded.
- **Digits Cloud delivered to a `+5363` phone** (2026-12-05 15:09, from its portal): Pending → Sent → Delivered with DLR `DELIVERED` within a minute, and to a `+5356` phone, whose owner received it. Recipients see the ETECSA short code 8900: the route is inside Cuba. Price $0.01 per segment for Cuba on the account's price list. The account holds $10.48.
- **D7's balance runs out in about 6 days** at the current pace (`sms_balance_detail` on 2026-12-05: $0.49 per hour, ~148.7 h left).
- **D7 accepts sends with no credit** and fails them later (`insufficient_credit` DLRs, 25-11). A move on refusal alone never leaves D7 when it runs dry.

## The Digits Cloud API (public spec `https://api.totp.digits-cloud.com/openapi/v1.json`)

- Server `https://api.totp.digits-cloud.com`. Every request carries `X-Public-Key` (`pk_…`) and `X-SecretHash`, the Base64 HMAC-SHA256 of the exact body bytes keyed with the secret key (`sk_…`, shown once when the credential is created).
- `POST /api/Otp/Send { phone, language, template?, brand?, code?, reference }`: renders a template with **our own code** (4 to 10 digits) when `code` is given; such a code never expires on their side. Within 60 s the same reference, phone and code is a free retry; a different send with that reference is refused until the interval passes.
- `POST /api/Message/Send { phone, text, reference? }`: free text, **off on the account** until an administrator of Digits enables it.
- Every answer is `{ success, message, data }`; `data` echoes the phone. A 401 means a bad credential or signature.
- The delivery webhook (it echoes `reference`) is set up in the portal; its payload and the numeric `status` values are not in the spec.

## Decisions

- **Login codes go to `/api/Otp/Send` with our code.** The same code can go out through D7 and Digits, `otp_codes` stays the only record, and `verify-otp` keeps checking it in our database. `/api/Otp/Verify` is not called.
  - `DIGITS_OTP_TEMPLATE` names the template; unset, the account's default template is used ("TriciGo: tu codigo es ****. Caduca en 5 min."). Our code lasts 10 min (repeated up to 30), so the default text undersells it. A template with our wording is created in the portal and named in that secret later; no deploy needed.
  - `reference` is `tg-<uuid>` per send: never derived from the phone (it shows in their portal and webhook), and a new one per send so their 60 s retry rule never refuses a resend (our own 60 s cooldown already stops doubles).
- **Other texts go to `/api/Message/Send`.** It is refused until Digits enables free text, and a refusal is a provider that did not accept: `sendSms` moves on, which is today's behaviour. When Digits enables it, ride notices and SOS to `+536` start arriving with no deploy.
- **Accepted** means HTTP 2xx, `success === true` and a message id. That id is `requestId` and goes to `sms_deliveries.request_id` with `provider = 'digits'`, `status = 'sent'`, like D7's rows. Without Digits' webhook the row stays `sent`. No watchdog reads `sent` rows as failures: 00566 counts `un_delivered` streaks, 00710/00712 read `rate_limits` and `otp_codes`.
- **Logs never carry the phone or the code.** The answer echoes the phone, so only `path`, HTTP status, `success`, id and `message` are logged, and runs of 6+ digits in `message` are masked.
- **Every provider gets 10 s** (`PROVIDER_SEND_TIMEOUT_MS`), the item delivery 1 left open for this delivery. `sendSms` aborts the request through an `AbortSignal` (`d7.ts` and `digits.ts` pass it to `fetch`) and also stops waiting on its own, so a provider that ignores the signal cannot hold the chain. A send that timed out may still have gone out: the next provider then sends the same text and code once more. That costs one SMS and confuses nobody (same code).
- **D7 last while its balance is empty.** `loadSmsRoutes` reads `sms_balance_status` and `sms_balance_at` next to `sms_routes`, in parallel and under the same 1.5 s limit; a late, failed or stale (over 2 h) balance changes nothing (review round). With `empty` (written by `check-sms-balance` at :07 and :37 when the balance is ≤ `sms_balance_empty_usd`), D7 moves to the end of every list (`demoteProvider`). A balance that cannot be read changes nothing. This is how "when D7 runs out, use Digits" happens without a deploy and without waiting for delivery 3. The worst case is about 30 min between D7 running dry and the next `check-sms-balance` run.
- **The route table** (00727, `ON CONFLICT DO NOTHING`): `{ "default": ["d7", "digits"], "+536": ["digits", "d7"] }`. The migration is safe before or after the deploy (old code drops the unknown name; missing keys make Digits fail fast). To put Digits first everywhere (D7 out of money for good), change the row; no deploy.
- **`send-sms-otp` keeps answering `provider: 'd7'`**, as delivery 1 decided (the demo branch answers the same bytes).
- **Secrets:** `DIGITS_PUBLIC_KEY`, `DIGITS_SECRET_KEY` (loaded by Luis from the portal, never through chat), optional `DIGITS_OTP_TEMPLATE`.

## Acceptance

- The existing SMS suites pass; the assertions that compared D7's options byte for byte now also expect the `signal`.
- New tests: `_shared/digits.test.ts` (signature equal to Node's HMAC, endpoints and bodies, acceptance rules, tracker row, masking, timeout, missing keys), `sms.test.ts` (registry, `digitsProvider`, time limit, balance demotion, a guard that only `sms.ts` reaches `digits.ts` or the Digits API), and `send-sms-otp/index.test.ts` (the stored code reaches Digits first on a `+5355` route, falls back to D7 with the same code, D7 when the keys are missing, Digits first when the balance is `empty`).
- After deploy, a login to a `+536` phone receives the code from 8900 and its `sms_deliveries` row says `provider = 'digits'`; a login to a `+535` phone still comes from D7.

## Risks

- **Digits is small and the Cuba route is local.** ETECSA could close it. D7 stays second on `+536`; nothing else depends on Digits.
- **Digits' balance has no watchdog yet** ($10.48 ≈ 1,000 codes). Turn on the portal's low-credit notice; a balance read like `check-sms-balance` is delivery 3 material (`GET /api/Account/Balance`).
- **A timeout can send the same code twice** (see Decisions).
- **The default template says "Caduca en 5 min"** while our code lasts longer: harmless, fixed by a template.
- **`sms_routes` is still not in the panel's `KNOWN_KEYS`**, so the panel does not validate it; the delivery 1 note stands (reject keys that are not `default` or a 1-6 digit prefix before adding it).
- **`+536` stays excluded from `check_sms_login_flow`** (`sms_login_watch_exclude_prefixes`) until real `+536` logins through Digits are seen; then remove it so the watchdog covers Digits too.

## Verification commands

```bash
cd packages/api && npx vitest run ../../supabase/functions/_shared ../../supabase/functions/send-sms-otp ../../supabase/functions/send-sms ../../supabase/functions/send-bulk-sms ../../supabase/functions/process-sms-dlr ../../supabase/functions/verify-otp ../../supabase/functions/link-phone
pnpm check:migration-grants
```

## Out of scope (delivery 3)

- Digits' delivery webhook (needs its payload, signature and status values from Digits), and moving to the next provider on a failed DLR and on a resend.
- A Digits balance watchdog.
- `KNOWN_KEYS` and validation of `sms_routes` in the panel.

## Tasks

- [x] **1. `_shared/digits.ts`** with `digitsConfigured`, `digitsSignature` and `sendSmsViaDigits`, and `_shared/digits.test.ts`.
- [x] **2. `_shared/sms.ts`:** register `digits`, `signal` on `SmsProvider.send`, `PROVIDER_SEND_TIMEOUT_MS`, `demoteProvider` and the balance read in `loadSmsRoutes`; `_shared/d7.ts` passes the signal to `fetch`. Tests in `sms.test.ts`.
- [x] **3. Handler tests** of `send-sms-otp` through the real Digits sender; the D7 option assertions in `send-sms`, `send-bulk-sms` and `send-sms-otp` expect the signal.
- [x] **4. Migration 00727** seeding `sms_routes`.
- [x] **5. CLAUDE.md** section for delivery 2.
- [x] **6. Zone review** (access, edge-functions, schema; no P0-P2 except one P2 on the log masking). Fixed in the second commit:
  - `scrubDigitsText` hides the phone and the code literally and any run of 6+ digits with separators (the first regex needed 7 characters, so a 6-digit code was not masked);
  - the `{ error }` of a failed `sms_deliveries` insert is logged in `digits.ts` and `d7.ts`;
  - a slow balance read no longer discards the route table (it has its own race inside the same limit);
  - an `empty` status older than 2 h (`sms_balance_at`) is ignored;
  - `d7.test.ts` covers the signal;
  - the migration has a rehearsal (`supabase/tests/00727/`, copied from 00705, with a preset row kept);
  - stale comments in `sms.ts`, `send-sms`, `send-bulk-sms` and `send-sms-otp` updated. Left as notes (CLAUDE.md): the 10 s limit also applies to the last provider, the panel shows the object as `[object Object]`, the 00566 detail line, Digits' IP white list and per-number quota, and `SendTemplate`.
- [x] **7. Cross-review round 1** (`sms-digits-tg37`, Codex): BLOQUEADO, R1-01 (P1): the 10 s limit wrapped the whole `provider.send`, including the `sms_deliveries` insert awaited after acceptance, so a slow insert turned an accepted send into a timeout, the next provider sent the same code and `send-sms-otp` refunded the limits. Fixed: providers call `onAccepted` right after acceptance (before the insert) and `sendSms` returns that acceptance when the limit passes. Tests with the real senders (`_shared/sms-real.test.ts`: insert slow and never finishing, D7 first and Digits first), `sms.test.ts` (accepted then hangs / then throws), `d7.test.ts` and `digits.test.ts` (`onAccepted` before the insert, not on a refusal) and `send-sms-otp` (insert never finishes: 200, one send, no D7, no refund). Without the fix, 6 of them fail.
- [ ] **7b. Cross-review round 2**, PR, Eduardo's OK, merge.
- [ ] **8. Activation:** read `SELECT value FROM public.platform_config WHERE key = 'sms_routes'` (none on 2026-12-06), apply 00727, read it again; deploy `send-sms-otp`, `send-sms` and `send-bulk-sms`; confirm `DIGITS_PUBLIC_KEY` and `DIGITS_SECRET_KEY` exist; a real login to a `+536` phone, and its `sms_deliveries` row with `provider = 'digits'`.
