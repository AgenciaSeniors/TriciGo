# Handler tests for the money and access Edge Functions (TG-47)

**Why.** Of the 55 Edge Functions, 22 have an `index.test.ts` that runs the real handler in vitest. The functions that move money or decide who gets into an account are mostly in the other 33. A check that someone removes from one of them (a session check, an ownership check, a rate limit, the FX freshness gate) breaks nothing today. TG-11 asks for these tests before the 2.0.0 rounds (`docs/qa/plan-2.0.0.md`, section 8).

**Goal.** Each function below gets an `index.test.ts` that runs its real `Deno.serve` handler and covers:

1. **Who can call it:** no session, another account, the service key, the role it requires. Each rejection is asserted with its status and its `error` code.
2. **Its main path:** what it writes or calls, with the values it sends (not just "200").
3. **The checks that protect money or an account:** for each one, a test that fails if the check is removed.

**This changes no behaviour.** If a test shows that a function does something wrong, the test is not bent to pass. We stop, the case goes to Eduardo, and the fix goes in its own PR. A fix to a money or access function needs the cross-review.

## The pattern

It is the one in `CLAUDE.md` ("Los tests de Edge Functions no los corría nadie"), and in `supabase/functions/link-phone/index.test.ts` and `storage-upload/index.test.ts`:

- `vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', …)` with a fake client:
  - its `auth.getUser` answers per test;
  - its `from()`/`rpc()` record every query and return what each test sets.
- `vi.mock('../_shared/rate-limiter.ts', …)`, so the test decides which buckets are full.
- Other remote imports are mocked the same way: `pdf-lib`, `@pdf-lib/fontkit` and whatever `_shared/stripe.ts` imports.
- `fetch` is stubbed with `vi.stubGlobal` for NETOPIA, Resend, D7, Stripe and Tropipay. The test asserts the request body.
- `vi.stubGlobal('Deno', { env, serve })` captures the handler on `await import('./index.ts')`.
- Each folder is added to the `include` list of `packages/api/vitest.config.ts`, with a one-line comment like the others.
- **A test is only done once it has been seen failing.** Remove or weaken the check it covers, run it, see it fail, and put the check back. The PR lists each mutation and the test that caught it.

## Out of scope

- `verify-whatsapp-otp`: it only imports `../verify-otp/index.ts`, which already has its tests.
- Changing any function. See "This changes no behaviour".
- Deno-native tests (`deno test`). `pnpm check:ef-types` stays as it is.

## Deliveries

Three PRs, in this order. Each can run as its own task. The only shared file is `packages/api/vitest.config.ts`, a one-line conflict that is solved by merging `master` into the branch (never a rebase after the cross-review, if one was needed).

### 1. NETOPIA and the diaspora recharge (live money)

| Function | Cases |
|---|---|
| `create-netopia-payment-intent` | No session → 401. A `user_id` that is not the caller's → 403, unless the caller is admin or super_admin. Amount below the minimum or above the maximum → `amount_too_low`/`amount_too_high`. Stale FX rate → 503 `fx_unavailable`. NETOPIA off → `netopia_disabled`. A corporate recharge without an approved account the caller manages → `corporate_account_not_allowed`. Velocity limit → `velocity_limit`. Rate limit → 429. A return URL outside the allowed hosts → `invalid_return_url`. Main path: the `payment_intents` row (user, amount, USD at the current rate, `recharge_type`), the NETOPIA request, and no link returned if NETOPIA gives no `ntpID` (00639). |
| `create-netopia-recharge-intent` | Public (diaspora). Unknown phone → `recipient_not_found`. Frozen wallet → `recipient_wallet_frozen`. A driver recipient gets the `tricicoin` wallet and anyone else `customer_cash`. Limits, FX and NETOPIA off as above. Body too large → `payload_too_large`. Rate limit → 429. Main path: the intent goes to the recipient resolved on the server, never to an id sent by the client. |
| `resolve-recharge-recipient` | Rate limit per IP → 429. Short or invalid phone → `{found:false}` without querying. RPC error → `{found:false}`. Found → only the masked name (`maskRecipientName`), never the full name or the id. |
| `generate-recharge-receipt` | Without the exact service key → rejected. Unknown intent → `payment_intent_not_found`. Intent not completed → `payment_not_completed`. Provider not eligible → `provider_not_receipt_eligible`. The copy to the user goes only to a proven address (`fetchMailableEmail`). Running it twice does not create a second receipt. |
| `mint-netopia-proxy-credential` | Not a POST → 405. Without `NETOPIA_PROXY_HMAC_SECRET` → 503. No session or invalid token → 401 `unauthorized`. Rate limit per user → 429 `rate_limited`. Main path: the username is the expiry, `TTL_SECONDS` ahead, and the password is its HMAC with the secret. A password signed with another secret does not match. |

### 2. Access

| Function | Cases |
|---|---|
| `confirm-email` | Missing or malformed token → `invalid_token`. Expired or used token → `invalid_or_expired`. Address taken by another account → `email_already_taken`. Rate limit → 429. Main path: it writes the email and stamps `email_verified_at` with the exact email in the `WHERE` (00611). The token cannot be used twice. |
| `request-password-reset` | Rate limit → 429. Unknown address and known address give the same answer. Only an address with `email_verified_at` gets the email. Each request that passes the rate limit leaves a `security_audit_log` row (a throttled one returns 429 before auditing, on purpose). |
| `send-login-email-link` | Invalid address → `invalid_email`. Unknown app → `invalid_app`. Rate limit → 429. Unknown address and known address give the same answer. The link goes only to a proven address, and the redirect stays on our own hosts. |
| `set-password-after-otp` | No session → 401. Account without a confirmed phone → 403 `phone_not_confirmed`. Weak password → `invalid_password`. Main path: it sets the password for the caller only, stamps `users.password_set_at` (00664) and writes the audit row. |
| `upload-delivery-photo` | No session → 401. A driver who is not on that ride → `forbidden_not_ride_driver`. Ride in a phase that does not take a photo → `invalid_phase`. Wrong file type or too large → `invalid_file_type`/`file_too_large`. Main path: the path is `delivery-photos/<ride>/…` and `delivery_details` gets the URL. |
| `broadcast-emergency` | No session → 401. Rate limit → 429. A `ride_id` the caller is not part of → the SOS still goes out, without that ride's data (the 00653 rule). The text names people as first name plus initial (`smsPersonName`) and never carries text from the request. Only the caller's own contacts get it. |
| `generate-driver-contract` | Without the service key and without an admin or operator session → 401/403. Operator on their own driver profile → `self_action`. Operator on a staff account → `target_is_staff`. Unknown driver → `driver_not_found`. `force` regenerates the contract, and a second call without it does not. The copy to the driver goes only to a proven address. |

### 3. Payments that are off today (Stripe, Tropipay)

| Function | Cases |
|---|---|
| `create-stripe-payment-intent` | `stripe_enabled` off → `stripe_disabled`, after the session and owner checks and before anything is written or sent to Stripe. It fails closed: a missing row, a DB error or `false` all mean off. The rest are the same cases as `create-netopia-payment-intent` (session, role, limits, FX, corporate, velocity). |
| `create-stripe-recharge-intent` | `stripe_disabled`. The same cases as `create-netopia-recharge-intent`. |
| `process-stripe-webhook` | Not a POST → 405. Bad signature → 400 `invalid_signature`. Another event type, or a session that is not `paid` → 200 without credit. A paid event claims the intent (`pending`/`created`/`failed`/`expired` → `processing`) and credits only through `process_recharge_payment`. An intent already `completed`, or a claim that updates 0 rows, credits nothing. |
| `create-ride-payment-link` | No session → 401. A ride that is not the caller's → 403, unless the caller is admin or super_admin. A method other than `tropipay` → `invalid_payment_method`. Ride not completed → `ride_not_completed`. Payment not pending → `payment_not_pending`. Without credentials → `not_configured`. |

## How it is validated

From a worktree with `node_modules`:

```
cd packages/api && npx vitest run ../../supabase/functions/<function>/index.test.ts   # each new file
pnpm --filter @tricigo/api test                                                     # the whole suite
pnpm check-types
```

Plus the mutation list in each PR description.

## Who does it

This is the case the orchestra is for ("tests for code that already exists", `tricigo-orquestar`):

1. Codex writes each delivery in its own worktree.
2. The orchestra verifies outside the sandbox.
3. Claude reviews the diff and runs the mutations.

Three deliveries can run at the same time, one Codex each. Claude alone also works, one delivery at a time.

## Done when

- The 16 functions have their `index.test.ts`, included in `packages/api/vitest.config.ts` and run by `pnpm test` in CI.
- Each check listed above has a test that fails without it, with the mutation written in the PR.
- Every case where a test found wrong behaviour is reported to Eduardo, with its own fix decided by him.
