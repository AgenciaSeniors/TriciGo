# Recharge: pay again only when NETOPIA says the first payment ended (TG-133)

PR: #1427, branch `claude/tg133-recharge-real-result`. Migration 00736 is in the same PR and is not applied, so it is edited in place.

## Goal

After a declined card payment, a web result page offers to pay again only when NETOPIA itself says that the first payment ended without a charge. Our server asks at that moment.

Today the page decides by time: 15 minutes after a decline it says "declined" and offers to pay again. The cross-review rejected that (`pr1427-tg133`, round 2). `process-netopia-webhook` credits a paid notice that arrives after a decline or after our own 24-hour expiry, however late it is.

Eduardo approved this design on 2026-12-10: close the declined payment at NETOPIA, read its status again, and offer the retry only on 4 or 23. The approval covers the design. Calling NETOPIA's production API, deploying and applying the migration each need his separate OK.

## What NETOPIA documents

Sources: integration guide 2.10 and the PHP and Python SDKs (`github.com/netopiapayments`), and the OpenAPI file at `secure.sandbox.netopia-payments.com/spec`. No source calls any status "final". The classes below are ours.

| `payment.status` | Class |
|---|---|
| 4 canceled, 23 expired | ended without a charge |
| 3 paid, 5 confirmed | charged |
| 8 refunded, 17 reversed, 9, 10 and 16 chargeback | there was a charge: never offer a retry |
| 1 new ("created, not processed") | not final, no card processed yet |
| 12 declined | not final: the guide's table omits it, and the PHP SDK groups it under "Not yet terminated" |
| anything else, no status, or no answer | not final |

An ordinary decline is 12, so reading the status is not enough: the retry would never appear. `POST /operation/expire` is documented as closing a payment link, and 23 is "payment link expired". We have never called it, and the OpenAPI file says it "will be available at a future date". Eduardo will ask NETOPIA's support; the message is on TG-133.

**Unknown until NETOPIA answers:** whether `expire` works for our point of sale, whether it accepts a payment in 12, whether it stops a 3-D Secure authentication in progress, and which status an abandoned payment returns.

## Who this affects

Production, read only, 2026-12-10, since 2026-06-24: 149 NETOPIA payments.

| Outcome | Payments |
|---|---|
| Expired after 24 hours without any notice | 135 (107 people at most; 134 were started in the apps or in `/wallet`) |
| Declined or failed | 9 (2 people) |
| Completed | 5 |

Leaving without a notice is by far the common case. 11 of those 135 were followed by another attempt from the same person within an hour.

## Server

### 1. Migration 00736, edited

- `payment_intents` gains `provider_closed_at timestamptz` and `provider_closed_status smallint`, with a CHECK that both are set or both are null and that the status is 4 or 23. Only the service role writes them; clients already have no write grant on this table (00639).
- `get_recharge_result(uuid)` stops using time:

| Row | Answer |
|---|---|
| `completed` | `credited` |
| `refunded` | `refunded` |
| `failed`, closed at NETOPIA | `declined` |
| `failed`, not closed | `confirming` |
| `created`, `pending` or `expired`, closed at NETOPIA | `closed` |
| `expired`, not closed | `unconfirmed` |
| anything else | `processing` |

- Two switches in `platform_config`, both `false`, with `ON CONFLICT DO NOTHING`: `netopia_close_enabled` (call `expire`) and `netopia_retry_unprocessed` (status 1 also allows paying again when no decline was recorded).

`failed` without a stored ntpID is also `confirming`. The start call may have timed out after NETOPIA opened the payment, so a missing id does not prove that there is no payment page. The payer never received its link, though, and did not come back through `?intent=`.

### 2. Edge Function `check-netopia-payment`

`POST { intent_id }` → `{ result }`, one word. `verify_jwt = false`: the payer often comes back in a browser without a session, as with `get_recharge_result`. It takes nothing else from the request.

1. Limits, through `_shared/rate-limiter.ts`: 20 calls per hour per IP, and per payment one call every 20 seconds and 20 per day. Over the limit: 429, and the page keeps what it showed.
2. Load the intent with the service role. It must be a NETOPIA wallet recharge with a stored ntpID. A missing intent and one of another kind get the same answer, `unknown`.
3. `completed`, `refunded` or already closed: answer from the row, without calling NETOPIA.
4. Ask `/operation/status` with the stored ntpID and our order id. `requeryNetopiaStatus` moves from the webhook to `_shared/netopia-status.ts` with the same behaviour, plus a timeout argument: 6 seconds here, 15 in the webhook. If the answer names another order, it is "not final".
5. By class:
   - **Charged (3, 5):** post the paid notice to `process-netopia-webhook` with our order id and the stored ntpID. This is the only credit path. The webhook asks NETOPIA again by itself, claims the intent, credits it once, sends the push and the receipt. Then wait up to 6 seconds for it, re-read the row and answer from it. The webhook goes on in the background after that, and the page sees the credit on its next read. If NETOPIA's own notice arrives at the same time, the webhook's claim lets only one credit it.
   - **Ended (4, 23):** store `provider_closed_*` with an update that requires the row to be still `created`, `pending`, `failed` or `expired`, then answer from the row.
   - **1 or 12, `netopia_close_enabled` true, and at least 2 minutes since the last change of the row, read again at that moment:** call `/operation/expire`, then ask for the status again. Only the second status decides: the answer of `expire` is logged and never trusted. The 2 minutes are six times the only gap on record between a decline and its paid notice (20 seconds).
   - **1, when it was not closed, `netopia_retry_unprocessed` is true and the row is not `failed`:** `not_started`. It is not stored.
   - **Anything else:** what the row says, `confirming` for a declined payment.
   - **No usable answer** (timeout, not JSON, no status): HTTP 503 `provider_unavailable`, never a result. The service turns 503, 429 and a network failure into `unavailable`.

Nothing is closed in 2, 11, 13, 14 or 15: there may be an authorization, a review or a 3-D Secure step in progress.

### 3. The webhook

Behaviour does not change. If it credits an intent that has `provider_closed_at`, it logs `CRITICAL: paid after NETOPIA said closed`, because that would mean 4 or 23 is not final. The credit still goes through: the person paid.

## Web pages

`/recargar`, `/wallet`, `/profile/corporate` and `/app/*/wallet` share `useRechargeResult`, which also gains `check()`.

| Result | What the person sees | Paying again on this page |
|---|---|---|
| `confirming` | «Estamos confirmando el pago con el banco» and the support contact | Button «Quiero intentar de nuevo», which calls `check()`. The form appears only if the result becomes `declined` |
| `declined` | The bank did not approve it, nothing was charged | Yes |
| `processing`, `unconfirmed` | No notice has arrived. «Si tu banco muestra el cobro, no pagues de nuevo» and the support contact | Button «Salí sin pagar», which calls `check()`. The form appears on `closed`, or on `not_started` with its switch on |
| `closed` | That payment was closed without a charge | Yes |
| `credited` | The balance was credited | «Hacer otra recarga» |
| `refunded` | The money was returned | Yes |

- `check()` runs only when the person taps. Nothing closes a payment on its own: the person may still be on NETOPIA's page trying another card for the same order.
- `/app/*/wallet` has no form. It shows the text, the support contact and the button that opens the app.
- While `netopia_close_enabled` is false, the button «Quiero intentar de nuevo» is not shown for a decline, only the support contact.
- **Support contact:** WhatsApp to the number the web already uses, with the payment's reference in the message: the first 8 characters of the intent id. The full id is not sent, because it opens the result page.

### The common case: the person left without paying

1. **In the app** nothing changes: they can start another recharge at any time.
2. **On the web, without `?intent=`** (opening `/recargar` or `/wallet` normally) nothing changes either.
3. **On a result page**, they tap «Salí sin pagar». The server asks NETOPIA:
   - 4 or 23: they can pay again.
   - 3 or 5: the balance is credited, and the page says so.
   - Anything else, or no answer: no form, only the support contact.

**The rule as built is strict: only 4 or 23.** Status 1 ("created, not processed") is behind `netopia_retry_unprocessed`, off until Eduardo answers. It is not final, because the old link may still work. But, by its description, no card has been processed, so a second charge needs the person to go back and pay there too. With the switch on, 1 also shows the form, with a line that says not to pay on the old NETOPIA page.

## When NETOPIA does not answer

- The function takes 24 seconds at worst: three calls to NETOPIA of 6 seconds and 6 for the webhook. The page stops waiting at 30, keeps the result it had, says the check was not possible now, and lets the person try again after 20 seconds. A valid answer that the payment is still open has its own text.
- **How long someone can be without a retry on that page:** with no answer from NETOPIA, or while `expire` is not confirmed, there is no limit by time. Time proves nothing, which is why the previous version was rejected. They have the support contact with the reference, and support can look the payment up in NETOPIA's console.
- They are never locked out of TriciGo: a new recharge from the app, `/wallet` or `/recargar` is not blocked by an old payment. Blocking it on the server is out of scope.

## Order of release

Each step needs Eduardo's OK.

1. Apply 00736.
2. Deploy `process-netopia-webhook` (it now imports the shared status module) and `check-netopia-payment`.
3. Merge #1427, which deploys the web. Without step 1 or 2 the pages show no retry after a decline, only the support contact.
4. After NETOPIA confirms `expire`: one test in the sandbox, then `netopia_close_enabled = true`.

Turning the switch off again goes back to "support contact only".

## Files

- `supabase/migrations/00736_recharge_result_by_intent.sql`, `supabase/tests/00736/`
- `supabase/functions/check-netopia-payment/index.ts` and its test; `supabase/config.toml`; `packages/api/vitest.config.ts`
- `supabase/functions/_shared/netopia-status.ts` and its test: the status call, the expire call and the classes
- `supabase/functions/process-netopia-webhook/index.ts`: imports the shared call, adds the log line
- `packages/api/src/services/payment.service.ts`: the new words and `checkRecharge`
- `apps/web`: `useRechargeResult.ts`, `RechargeReturn.tsx`, `/recargar`, `/wallet`, `/profile/corporate`
- `apps/admin`: the two switches in the platform config page
- Texts in es, en and pt; the CLAUDE.md section; `docs/review/areas.json`

## Risks

| Risk | Answer |
|---|---|
| Closing a payment that is about to be charged | Only in 1 or 12, only on the person's tap, 2 minutes after the last change, and only with the switch on |
| `expire` answers OK and the payment is charged later | Only a second status of 4 or 23 counts. A later paid notice is still credited and logs CRITICAL |
| Anyone who knows an intent id can close that payment | The id is a random UUID that only the payer's browser and the account's owner have. Closing moves no money: the worst case is that the payer has to start again |
| The public endpoint is used to flood NETOPIA | Limits per IP and per payment, and no call when the row already has a result |
| Double credit | There is no second credit path: the webhook claims the row, and `process_recharge_payment` is idempotent |
| Moving the status call breaks the webhook | Its tests stay as they are and must pass without edits |

## Validation

- `supabase/tests/00736`: each row of the result table; a decline of one minute and of one year, both `confirming`; the CHECK; no client write.
- `check-netopia-payment`: every status from 1 to 23, an unknown one, no status, a timeout, a non-JSON answer and another order's id; `expire` with the switch off, under 2 minutes, in 13 and in 15 (never called); `expire` OK followed by 12 (not closed); 3 goes to the webhook and nothing else credits; the limits.
- Webhook: the current tests without edits, plus the paid notice after closed.
- Screens: each row of the page table on the four pages. With today's code, the decline of more than 15 minutes and the expired payment that is later paid must fail.
- Status 1 with its switch off and on, and on a declined row (never `not_started`).
- Mutations: accept 12 as ended, trust the answer of `expire`, drop the 2 minutes. Each must turn a test red.

## Out of scope

- The apps stop at the first decline (`pollIntentStatus`). That is app work for 2.0.0.
- Stripe is not the active provider. Its recharges have no check: a decline shows the support contact, and coming back from Stripe's own "cancel" keeps the form.

## Verification commands for the reviewer

```bash
grep -n "CLAIMABLE_STATUSES" -A2 supabase/functions/_shared/payment-intent-claim.ts
grep -n "function mapNetopiaStatus" -A14 supabase/functions/process-netopia-webhook/index.ts
grep -n "async function requeryNetopiaStatus" -A64 supabase/functions/process-netopia-webhook/index.ts
grep -n "interval '15 minutes'" supabase/migrations/00736_recharge_result_by_intent.sql
pnpm --filter @tricigo/api exec vitest run --maxWorkers=2 ../../supabase/functions/process-netopia-webhook/index.test.ts
pnpm --filter @tricigo/web exec vitest run --maxWorkers=2 rechargeResult
```

## Plan review

Work id `pr1427-tg133-plan`, round 1 on 5ca50262: approved with reservations, no blockers.

- **R1 (P2), the time budget left out the webhook's own question to NETOPIA.** Fixed above: 6 seconds per call, at most 6 waiting for the webhook, which goes on in the background, and 30 seconds in the page.
- **R2 (P2), no answer and "still open" looked the same.** Fixed above: 503 against a result, with a text for each.
- **R3 (P3), the author's note told the reviewer what not to run.** It should only have said that the dependencies were not installed.
