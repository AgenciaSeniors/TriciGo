# TG-35 · Cash recharge points for drivers

Status on 2026-12-18: proposal for independent review. Eduardo approved
in-person points on November 28. No location, monetary policy, implementation
or rollout has been approved here. Baseline 4dafc144.

## Why an existing approval cannot be used as the driver operation

| Evidence in the repository | Constraint |
| --- | --- |
| `apps/admin/src/app/wallet/page.tsx` → `adminService.processRecharge` → `approve_wallet_recharge` in migration 00211 | Admin approval locks a pending request and selects customer_cash. It has no cash point or daily till. |
| `apps/driver/app/(tabs)/wallet.tsx` → `walletService.getSummary` and `getBalance` | Both pass tricicoin. Migration 00591 resolves an account by user **and type**. A driver can also have customer_cash. Verify both accounts after every test. |
| `apps/driver/app/wallet/recharge.tsx` → `paymentService.createRechargeIntent`, polling and receipt reads | Keep the card flow separate. A point cannot declare an intent paid. |
| `admin_adjust_wallet` in 00468 and the ledger anchor trigger in 00467 | A discretionary positive adjustment uses a fresh key and an unbacked CUP directive for anchored accounts. It cannot establish cash custody or safely deduplicate a retried sale. |

These are repository findings. Confirm the live definitions through the
approved review process before writing a migration. No wallet was queried.

## Decisions needed before implementation

- Identify the pilot points, responsible people, hours and location safety
  rules. Decide how a point hands over cash and who signs off differences.
- Set minimum, per-operation and daily caps, fee payer and recipient,
  whether limits include fees, and the business-day cutoff. Keep a point
  disabled if any required parameter is missing. Never default to unlimited.
- Decide whether cash buys fixed CUP or an anchored credit. For fixed CUP,
  verify the unbacked split survives revaluation. For an anchored credit,
  specify backing, confirmed server rate, acceptable age and rounding.
  Record the applied rate and integer amounts. Reject an unavailable or
  stale rate before accepting cash. Never silently switch policies.
- Approve the accounting counterpart, shortage handling, reversal authority,
  record retention and treatment of cash accepted before a lost response.

## Proposed flow and review boundaries

1. **Identify.** Bind an authenticated attendant to one active point with
   an independently revocable membership. Keep this capability separate
   from admin and operator. Derive the caller on the server. Limit exact
   confirmed-phone resolution to the transaction, rate-limit it and show
   minimal masked confirmation. Never provide a directory, balances or
   phone numbers in logs. Bind a short-lived reference to the intended
   driver, point and attendant. Recheck confirmation, eligibility, account
   status and self-credit at posting, including multi-role users.
2. **Quote before taking cash.** The server validates integer CUP against
   the active rules and returns an expiring quote with gross, fee, credit,
   policy version, currency and operation reference. Persist the reference
   across retries and reconnects. A changed quote needs confirmation.
   If the point cannot validate the quote, stop collection. If it already
   holds cash and status is unknown, record the exception and resolve the
   same operation before accepting another payment.
3. **Post once.** In one server transaction authorize the caller, lock
   point and membership against revocation, then claim the unique operation
   and its point/day capacity. Use a consistent lock order including the
   wallet and recheck the quote and limits under lock. Derive day from
   server time in America/Havana if the local cutoff is approved. Test
   midnight, DST and concurrent attendants. A committed replay from the
   authorized caller returns the original receipt even after quote expiry.
   Reject a reused key with different terms. Never consume a second allowance.
4. **Record.** Select tricicoin server-side. Use a reviewed posting RPC
   with a unique ledger transaction linked to the operation, ledger entries,
   approved counterpart, anchor directives and immutable point cash entry.
   No direct balance writes. Before coding, verify the sanctioned posting
   path maintains the cached balance as well as the anchor. The anchor
   trigger alone does not prove that. Link an admin_actions audit entry to
   the actual actor, point, amount, account and reference without granting
   admin privileges. Roll back all effects on any error, including audit
   failure. Never reuse the legacy request approval for a driver credit.
5. **Deliver.** Commit a receipt reference and one durable notification
   event with the posting. Retry delivery independently, deduplicated by
   operation. A missing push never retries the credit. The driver's wallet
   refreshes on focus and shows the receipt for that account. Display only
   active points with approved addresses and hours in app and web. Keep
   existing recharge available when the new feature is absent or disabled.
6. **Reconcile.** Compare each point/day's immutable cash movements, signed
   handovers, counted closing cash and transaction references. Separate
   gross cash, fees, net credit, refunds and unsettled exceptions. Flag
   orphaned, duplicated and mismatched references even if totals match.
   Freeze closed periods. Use linked compensating entries for authorized
   reversals, preserving the original terms. A shortage or insufficient
   funds requires investigation. Never erase a receipt or silently credit
   another wallet to balance the till.

## Access and delivery sequence

- Review money, access and schema together. Use a dedicated restricted
  SECURITY DEFINER entry point with a fixed safe search path, qualified
  objects and explicit caller, ownership and role checks. Revoke PUBLIC
  and anon execution. New tables need RLS and explicit least-privilege
  grants. No direct client writes to cash, limits, audit or ledger rows.
- Gate point administration and reconciliation through panel route lists,
  capability checks and RPC authorization. Exercise all four panel roles,
  point membership, a different point and a deactivated attendant. Test
  successful empty reads for inaccessible rows. A rejected query alone
  does not prove row isolation.
- Stage a separate migration after review. Rehearse it twice locally,
  implement service and screen contracts behind a disabled switch, then
  request independent code review. Re-evaluate Edge Function and native
  areas when delivery paths are selected. Disable new quotes and credits
  on rollback while retaining receipt lookup and reconciliation.
- Publish point listings and coordinate TG-32 help only after operational
  approval. Keep passenger credits out of the first driver operation.

## Synthetic reconciliation example

Integer CUP, illustrative zero fees, opening cash 200, two completed
operations of 1,000 and 350, one rejected attempt, handover 900.
A retransmission of the first receipt must leave closing cash at 650.
A count of 640 is a shortage of 10. A duplicate or missing posting must
be detected separately from the cash count.

```js
const assert = require('node:assert/strict')
const posted = [['A', 1000], ['B', 350]]
const attempts = [...posted, ['A', 1000], ['C', 500]]
const accepted = attempts.filter(([id]) => id !== 'C')
const closing = rows => 200 + rows.reduce((n, [, cup]) => n + cup, 0) - 900
assert.equal(closing(accepted), 1650) // Deliberately double-counted retry
assert.equal(closing(posted), 650)
assert.equal(640 - closing(posted), -10)
const wrongRefs = [['A', 1000], ['C', 350]]
assert.equal(closing(wrongRefs), 650)
assert.notDeepEqual(wrongRefs, posted)
```

## Acceptance tests to write after plan review

| Scenario | Assertion |
| --- | --- |
| Migration rehearsal in supabase/tests | Fails without the migration, passes after applying twice. Verify grants, function privileges and negative direct writes. |
| Driver also has a rider account | Exactly one credit in tricicoin. Rider and corporate balances stay unchanged. Ledger, cash, audit and receipt share one reference. |
| Self, unconfirmed phone, changed phone, suspended account, inactive point, unauthorized point or expired quote | Zero postings, allowance use and notifications. |
| Negative, zero, fractional, out-of-range and boundary amounts | Approved boundaries only. No overflow. Repeat at the day boundary with a pending retry. |
| Two terminals reach the last available allowance | Exactly one valid claim commits. Duplicate submission or timeout with the same key returns one receipt. |
| Inject a failure before commit and after commit | First leaves no effects. Second recovers the original receipt. A failed notification never creates a second posting. |
| Rate change and reversal after spending | Check each approved policy against revaluation, original rounding, cash custody and insufficient funds. |
| QA devices and a supervised pilot | After authorization, test a 1,000 CUP example within configured limits, push, receipt, wallet refresh and ride eligibility. Independently sign off the first week's reconciliation. |

## Verification commands for the reviewer

Run from the repository root. The five existing API suites establish
baseline behavior only. The arithmetic example checks the fixture only.

```sh
git grep -n 'processRecharge' -- apps/admin/src/app/wallet/page.tsx packages/api/src/services/admin.service.ts
git grep -n 'getSummary\|getBalance' -- 'apps/driver/app/(tabs)/wallet.tsx'
git grep -n 'ensure_wallet_account(v_req.user_id' -- supabase/migrations/00211*
sed -n '/^```js$/,/^```$/p' docs/superpowers/plans/2026-12-18-tg35-cash-points.md | sed '1d;$d' | node
(cd packages/api && ../../node_modules/.bin/vitest run wallet.test wallet-balance-offline payment.test exchange-rate.test panelPaging --maxWorkers=2)
```

## Plan review

Pending independent review for money, access and schema. No verdict,
migration, credit, notification or device run is implied by this document.
