# TG-35 · Support point closing rehearsal

Use synthetic records only. This exercise prepares a daily review for the
[proposed point](https://github.com/AgenciaSeniors/TriciGo/blob/e17c6ac24bdda9555d6baa26043957fd7e4c9473/docs/superpowers/plans/2026-12-18-tg35-cash-points.md).
No point or account is enabled. The operator and independent reviewer
should run the exercise separately and compare exceptions by reference.

## Copy one sheet per point and business day

| Record | Enter before sign-off |
| --- | --- |
| Scope | Point ___ · business day and cutoff zone ___ · receiving account alias ___ |
| Staff | Operator ___ · independent reviewer ___ · handover witness ___ |
| Evidence | Signed movement batch ___ · receipt batch ___ · bank statement ___ · prior claims index ___ |
| Cash in CUP | Opening ___ + posted cash ___ − signed handover ___ = expected ___ · counted ___ · difference ___ |
| Custody | Handover ID ___ · timestamp ___ · recipient role ___ · pending cash held separately ___ |
| Transfers in CUP | Settled matched ___ · unmatched references ___ · pending ___ |
| Exceptions | Reference ___ · reason ___ · custody or trace owner ___ · next check ___ · resolution record ___ |
| Decision | Hold / reconciled ___ · operator time ___ · reviewer time ___ |

1. Confirm every source covers the same scope. Each source must explicitly
   report even an empty day. Preserve the bank's canonical IDs within its
   verified scope. Include reversed claims in the historical index.
2. Trace each receipt to a signed posting, channel and driver credit. Verify
   the original rate, time and USD backing against the card policy. A missing
   rate record requires investigation. Compare integer CUP, with zero fee and
   full credit. Staff compensation never reduces that credit.
3. Count physical cash independently. Reconcile transfers to settled incoming
   statement rows, never to screenshots. A pending cash acknowledgment stays
   with the original reference and a custody note. Do not collect again.
   Record any reversal separately against its original posting.
4. Stop sign-off on any unmatched reference, missing source, pending state,
   unsupported backing or difference. A second person checks the resolution.
   Do not edit a receipt to force a match.

## Practice round

Opening 200, receipts A 1,000 and B 350, handover 900. Expect 650 in
the drawer. Counting 640 gives a shortage of 10. The settled transfer T1
for 5,000 with bank key X adds nothing to the drawer. Compare the 6,350
credited to drivers with the two channels separately. Repeat with an
explicit empty day, zero handover and the original 200 intact.

## Input checks before the matching exercise in #1631

At e17c6ac24 the example assumes clean inputs. With otherwise matching
records it accepts all five malformed samples below. These are assumptions
of a training example. They have not been observed in a live system.
This first pass checks only completeness and receipt shape. A pass still
requires the signed posting, amount, bank uniqueness, count and handover
comparisons above. The backing flag stands for a separate inspection.

Run from the repository root with Node.js.

```sh
sed -n '/^```js$/,/^```$/p' docs/qa/tg35-support-point.md | sed '1d;$d' | node
```

```js
const assert = require('node:assert/strict')
const id = s => typeof s === 'string' && s !== '' && s.trim() === s
const clean = a => Array.isArray(a) && a.every(id) && new Set(a).size === a.length
const receipt = r => r?.status === 'posted' && r.backingChecked === true &&
  Number.isSafeInteger(r.gross) && r.gross > 0 && r.fee === 0 && r.credit === r.gross
function ready({cash, wires, prior, cashRefs}) {
  if (!clean(prior) || !clean(cashRefs) || !Array.isArray(cash) || !Array.isArray(wires)) return false
  const rows = [...cash, ...wires]
  return rows.every(receipt) && clean(rows.map(r => r.ref)) &&
    cash.length === cashRefs.length &&
    cash.every(r => !Object.hasOwn(r, 'bankRef') && cashRefs.includes(r.ref)) &&
    clean([...prior, ...wires.map(r => r.bankRef)])
}
const a = {ref:'A', gross:1000, credit:1000, fee:0, status:'posted', backingChecked:true}
const b = {...a, ref:'B', gross:350, credit:350}
const t = {...a, ref:'T1', bankRef:'X', gross:5000, credit:5000}
const day = {cash:[a,b], wires:[t], prior:[], cashRefs:['B','A']}
assert.ok(ready(day))
assert.ok(ready({cash:[], wires:[], prior:[], cashRefs:[]}))
const errors = [
  {cash:[{...a, fee:1, credit:999},b]},
  {cash:[a,{...b, ref:' A'}], cashRefs:['A',' A']},
  {prior:undefined},
  {cashRefs:undefined},
  {cash:[{...a, status:'pending'},b]},
  {cash:[{...a, backingChecked:false},b]},
  {wires:[{...t, ref:'A'}]},
  {prior:['X']},
  {cashRefs:['A','C']},
  {cash:[a,a]},
  {wires:[{...t, fee:1}]},
]
for (const patch of errors) assert.equal(ready({...day,...patch}), false)
console.log('PASS 2 complete inputs and ' + errors.length + ' holds')
```

The real location, handling rules, reviewer, bank scope, cutoff and accounting
approval remain open. Verify those decisions and the independent plan review
before implementing any money movement.
