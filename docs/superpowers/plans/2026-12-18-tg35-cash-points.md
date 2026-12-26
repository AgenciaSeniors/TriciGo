# TG-35 · Cash recharge points for drivers

[D18, 20 December 2026](https://edua56621636.atlassian.net/browse/TG-35?focusedCommentId=13320)
limits the pilot to one authorized location with an accountable operator,
approved hours, documented cash custody, supervised reversals, a digital
receipt for the driver and daily reconciliation. No location or operator
has been designated. Commission, recharge limits and activation remain
separate decisions. The pilot remains disabled.
The baseline for this follow-up is master `757db753`.

## Pilot acceptance before any cash is taken

- Each point must have an approved operator, custody and handover procedure,
  schedule, fee schedule, limits and accounting terms. An absent rule means
  do not collect cash. Missing values must not become zero fees or unlimited
  capacity. A quote alone is never evidence of a credit.
- For an unknown outcome after cash was already handed over, retain the
  original reference and issue a pending acknowledgment. Staff look up
  the same reference. A missing network response does not prove rejection.
  Do not ask for a second payment or represent the pending state as paid.
- A confirmed digital receipt identifies the point, immutable reference,
  server timestamp, gross CUP, applied fee and credited amount, with the
  currency explicit. The receipt contains no full phone number or balance.
  A delivery retry must display the same receipt. A reversal must reference
  the original transaction and have a separate record.
- Reconcile every point daily, including zero-activity days. Compare signed
  movements and receipts by reference and amount within that point/day.
  Resolve unmatched cash, pending acknowledgments and handovers before
  closing. Distinguish a missing report from a verified empty day.

## Why an existing approval cannot be used as the driver operation

| Evidence in the repository | Constraint |
| --- | --- |
| `apps/admin/src/app/wallet/page.tsx` → `adminService.getAdminTransactionsPage` | The panel opens on the ledger. TG-138 removed the pending recharge tab. There is no cash collection screen here. |
| Legacy `adminService.processRecharge` → `approve_wallet_recharge` in migration 00211 | The service still exists. Approval locks a pending request and selects customer_cash. No app calls this method on the baseline. It has no cash point or daily till. |
| `apps/driver/app/(tabs)/wallet.tsx` → `walletService.getSummary` and `getBalance` | Both pass tricicoin. Migration 00591 resolves an account by user **and type**. A driver can also have customer_cash. Verify both accounts after every test. |
| `apps/driver/app/wallet/recharge.tsx` → `paymentService.createRechargeIntent`, polling and receipt reads | Keep the card flow separate. A point cannot declare an intent paid. |
| `admin_adjust_wallet` in 00468 and the ledger anchor trigger in 00467 | A discretionary positive adjustment uses a fresh key and an unbacked CUP directive for anchored accounts. It cannot establish cash custody or safely deduplicate a retried sale. |

These are repository findings. Confirm the live definitions through the
approved review process before writing a migration. No wallet was queried.

## Decisions needed before implementation

- Identify the pilot point, responsible person, hours and location safety
  rules. Decide how a point hands over cash and who signs off differences.
- Set minimum, per-operation and daily caps, fee payer and recipient,
  whether limits include fees, and the business-day cutoff. Keep a point
  disabled if any required parameter is missing. Never default to unlimited.
- Cash collection is in CUP. Confirm the wallet backing separately. For fixed CUP,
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

Synthetic integer CUP cash only. Fees and credit amounts are deliberately
absent. This example tests cash custody and receipt references, without
setting commercial terms. Opening cash 200, two completed
operations of 1,000 and 350, one rejected attempt, handover 900.
A retransmission of the first receipt must leave closing cash at 650.
A count of 640 is a shortage of 10. A duplicate or missing posting must
be detected separately from the cash count.

The fixture models completed sales and one signed cash handover only.
A verified empty day has two explicit empty reports, zero handover and
the opening cash still in the till. A missing report cannot establish
zero activity. A negative receipt cannot stand in for a supervised
reversal. Pending cases or reversals require separate reconciliation
before this comparison. This example cannot authorize a close.

```js
const assert = require('node:assert/strict')
const posted = [['A', 1000], ['B', 350]]
const attempts = [...posted, ['A', 1000], ['C', 500]]
const accepted = attempts.filter(([id]) => id !== 'C')
const closing = (rows, handedOver = 900) => rows.reduce((n, [, cup]) => n + cup, 200) - handedOver
assert.equal(closing(accepted), 1650) // Deliberately double-counted retry
assert.equal(closing(posted), 650)
assert.equal(640 - closing(posted), -10)
const wrongRefs = [['A', 1000], ['C', 350]]
assert.equal(closing(wrongRefs), 650)
assert.notDeepEqual(wrongRefs, posted)

// Synthetic custody check. Receipt order must not matter.
const receipts = posted.map(([ref, gross]) => ({ ref, gross }))
const batch = (point, day, rows) => ({ point, day, rows })
const correct = batch('point-A', 'day-1', receipts)
const counted = 650
const cashAmount = n => Number.isSafeInteger(n) && n >= 0
const matches = (report, movements, cash, handedOver) => {
  if (report?.point !== 'point-A' || report.day !== 'day-1') return false
  const rows = report.rows
  if (!Array.isArray(rows) || !Array.isArray(movements) ||
      !cashAmount(cash) || !cashAmount(handedOver) ||
      rows.length !== movements.length) return false
  const seen = new Set()
  let till = 200
  for (const movement of movements) {
    if (!Array.isArray(movement) || movement.length !== 2) return false
    const [ref, amount] = movement
    if (typeof ref !== 'string' || !ref.trim() || seen.has(ref) ||
        !Number.isSafeInteger(amount) || amount <= 0 ||
        !rows.some(row => row?.ref === ref && row.gross === amount)) return false
    seen.add(ref)
    till += amount
    if (!Number.isSafeInteger(till)) return false
  }
  return till - handedOver === cash
}

assert.ok(matches(correct, posted, counted, 900))
assert.ok(matches({ ...correct, rows: [...receipts].reverse() }, posted, counted, 900))
assert.ok(!matches({ ...correct, point: 'point-B' }, posted, counted, 900))
assert.ok(!matches({ ...correct, day: 'day-2' }, posted, counted, 900))
assert.ok(!matches(correct, wrongRefs, counted, 900))
assert.ok(!matches(correct, [['A', 350], ['B', 1000]], counted, 900))
assert.ok(!matches(correct, posted, 640, 900))
assert.ok(!matches({ ...correct, rows: receipts.slice(1) }, posted, counted, 900))
assert.ok(!matches({ ...correct, rows: [receipts[0], receipts[0]] }, posted, counted, 900))
// Only completed positive cash receipts belong in this example.
// A reversal is a separate supervised movement, never a negative sale.
for (const invalid of [
  [['A', 1350], ['B', 0]],
  [['A', 1400], ['B', -50]],
  [['A', 1000.5], ['B', 349.5]],
  [[' ', 1000], ['B', 350]],
]) {
  const rows = invalid.map(([ref, gross]) => ({ ref, gross }))
  assert.equal(closing(invalid), counted)
  assert.equal(matches(batch('point-A', 'day-1', rows), invalid, counted, 900), false)
}
assert.equal(matches(batch('point-A', 'day-1', []), [], -700, 900), false)
assert.equal(matches(batch('point-A', 'day-1', []), [], 200, 0), true)
assert.equal(matches(null, [], 200, 0), false)
assert.equal(matches(batch('point-A', 'day-1', []), null, 200, 0), false)
assert.equal(matches(correct, posted, counted), false)
assert.equal(matches(correct, posted, counted, -900), false)
assert.equal(matches(correct, posted, counted + 1, 900), false)
assert.equal(matches(correct, posted, counted - 1, 900), false)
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
git grep -n 'getAdminTransactionsPage' -- apps/admin/src/app/wallet/page.tsx
git grep -n 'processRecharge' -- packages/api/src/services/admin.service.ts
# No matching app calls on 757db753.
git grep -n 'processRecharge(' -- apps || test "$?" = 1
git grep -n 'getSummary\|getBalance' -- 'apps/driver/app/(tabs)/wallet.tsx'
git grep -n 'ensure_wallet_account(v_req.user_id' -- supabase/migrations/00211*
sed -n '/^```js$/,/^```$/p' docs/superpowers/plans/2026-12-18-tg35-cash-points.md | sed '1d;$d' | node
(cd packages/api && ../../node_modules/.bin/vitest run wallet.test wallet-balance-offline payment.test exchange-rate.test panelPaging --maxWorkers=2)
```

## Plan review

Pending independent review for money, access and schema. No verdict,
migration, credit, notification or device run is implied by this document.
