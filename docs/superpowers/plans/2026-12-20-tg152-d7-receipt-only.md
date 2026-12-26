# TG-152 · Keep D7 delivery receipts independent of sending

**Built on 2026-12-23**, see [Outcome](#outcome-2026-12-23). The rest of this page is the plan as it was
written: its results are the ones of the webhook before the fix.

## Scope and method

[Eduardo's decision](https://edua56621636.atlassian.net/browse/TG-152?focusedCommentId=13106)
narrows the first delivery to D7 receipt handling. Run the existing D7
handler over its in-memory test doubles. Simulate a failed status lookup,
a failed timestamp update and two callbacks that read the same state.
Compare with serialization, duplicate and failed write controls. No
provider calls, messaging, environment configuration, OTP flow, live
storage or changes to [#1552](https://github.com/AgenciaSeniors/TriciGo/pull/1552).

## Scope comparison at 757db753

The existing endpoint already receives D7 reports. This proposal covers
the durability and ordering of **incoming** receipts. It cannot retrieve a
report the provider never sent. Historical reconciliation and polling
the provider are outside this proposal.

The 22-file [draft #1552 at c125a4168](https://github.com/AgenciaSeniors/TriciGo/pull/1552)
still combines a receipt merge with code issuance, manual repeats, a
second provider, recovery scheduling and switch configuration. Its
migration 00786 contains both receipt and repeat logic. Switching off
features would leave that wider implementation in the change. Leave the
draft with its owner. Do not reuse its migration, request a deployment or
carry its review conclusion over to this plan.

The T8 rehearsal in that draft covers ordering, provider conflicts and
duplicate delivery time under the new merge. The older handler block from
the status ranking through the end of the file is byte-identical to
master. This is the fallback when the new RPC is missing. The tests below
exercise the existing handler, **not** the draft's new RPC. They add
faults and a deterministic overlap in the in-memory client.

## Reproduction results

| Synthetic case | Observed on master | Desired receipt outcome |
| --- | --- | --- |
| Late sent report, successful lookup | 200, delivered retained | Pass |
| Primary persistence fails | 500, no new row | Pass |
| Status lookup fails before a late sent report | 200, one upsert replaces delivered with sent | Preserve delivered, request retry if the write cannot be resolved |
| Last-event timestamp write fails | 200 despite the failed write | Return a retryable response for failed persistence |
| Same delivered report repeats | First delivery time replaced | Preserve the first delivery time |
| Failure reads sent, waits while delivery commits, then resumes | Both acknowledged, final state un_delivered | Keep delivered |

All 21 existing handler tests pass. With the six probes the result is
23 passed, four failed. The controlled overlap demonstrates a possible
ordering of calls, without claiming a frequency or a production incident.
The checks on read and timestamp errors characterize the fallback. For a
single transactional merge, inject the corresponding transaction error
instead of requiring separate round trips.

## Proposed implementation after review

1. Limit the production change to D7 persistence in
   `supabase/functions/process-sms-dlr/index.ts` and a new independent
   database operation on `sms_deliveries`. Preserve the existing request
   handling, guest exclusion, status mapping and credit alert behavior.
   Never initiate another message from the receipt handler.
2. Serialize the decision and write for a request identifier, including a
   receipt arriving before a delivery row exists. Respect the existing
   unique constraint. Allow only D7 rows to advance. Keep the earliest
   confirmed delivery time and first terminal evidence on equal rank.
   Advance the event timestamp monotonically. Confirm that a later initial
   tracking insert cannot regress a receipt-first row. Retain the existing
   data minimization rules and avoid adding payload fields to logs.
3. Acknowledge a committed insert, advance or intentional no-op. Distinguish
   a missing row from a failed read. Treat a failed write as retryable.
   Keep the pre-migration path safe if the database operation is missing.
   Never substitute an unconditional write for a failed merge. Include tests
   for missing migration, unrelated database errors and duplicate reports.
4. Select an unused migration number only at implementation time. Use the
   narrowest existing service-only execution model. Independently verify
   grants, schema compatibility, retained data and retention policy. No
   OTP linkage, new switches, routing, resend, Digits changes or additional
   access by app clients. Keep the proposal separate from 00786.
5. Before integration, run two local database sessions with synthetic rows,
   an early callback, a repeated callback, a provider mismatch and two
   competing updates. Assert the actual final row and timestamps, including
   the first delivery time. Keep the original guest and alert tests. Review
   migration-first rollout and rollback compatibility separately. No
   release or live traffic is part of this diagnostic.

## Plan review

Work ID `tg152-d7-receipt-only-plan`. Independent review pending for
access, Edge Functions and schema. The runner is unavailable. This is
a fresh boundary after the earlier blocked review. No technical approval
is inferred from the product decision. No further provider or resend
decision is required for the receipt-only experiment.

## Verification commands for the reviewer

In a disposable checkout with installed dependencies, run the existing
suite first, then generate the temporary diagnostic from the two blocks
below. The Python helper extends a copy of the repository's existing
in-memory test client. It uses no external environment values. Run the
generated diagnostic explicitly. It is expected to fail on this baseline.

```sh
pnpm --filter @tricigo/api exec vitest run --maxWorkers=1 process-sms-dlr
# Run the Python block below at the repository root before the next command.
pnpm --filter @tricigo/api exec vitest run --maxWorkers=1 tg152Receipt
```

```python
import pathlib
root=pathlib.Path('supabase/functions/process-sms-dlr')
s=(root/'index.test.ts').read_text()
for src,dst in [
 ('  rows: new Map<string, Row>(),',"""  failRead: false,
  failTouch: false,
  afterRead: null as null | (() => Promise<void>),
  rows: new Map<string, Row>(),"""),
 ('  db.rows = new Map();',"""  db.failRead = db.failTouch = false;
  db.afterRead = null;
  db.rows = new Map();"""),
 ('              return { data: row ?',"""              if (db.failRead) return { data: null, error: { code: '08006' } };
              const hook = db.afterRead;
              db.afterRead = null;
              if (hook) await hook();
              return { data: row ?"""),
 ('            if (row) db.rows.set(id, { ...row, ...patch });',"""            if (db.failTouch) return { error: { code: '08006' } };
            if (row) db.rows.set(id, { ...row, ...patch });""")]:
 assert s.count(src)==1
 s=s.replace(src,dst)
plan = pathlib.Path('docs/superpowers/plans/2026-12-20-tg152-d7-receipt-only.md').read_text()
tests = plan.split('```ts\n', 1)[1].split('```', 1)[0]
with (root/'tg152Receipt.test.ts').open('x') as output:
    output.write(s + tests)
```

```ts

describe('D7 receipt persistence only', () => {
  const id = base.request_id;
  const first = '2026-01-01T00:00:00Z';
  const receipt = (status: string) => dlr({ ...base, status });
  const delivered = () => db.rows.set(id, { status: 'delivered', delivered_at: first });

  it('keeps the final state when sent arrives afterwards', async () => {
    delivered();
    expect((await receipt('sent')).status).toBe(200);
    expect(db.rows.get(id)).toMatchObject({ status: 'delivered', delivered_at: first });
    expect(db.upserts).toHaveLength(0);
  });

  it('requests a retry when the main write fails', async () => {
    db.upsertError = { code: '08006', message: 'synthetic failure' };
    expect((await receipt('delivered')).status).toBe(500);
    expect(db.rows.has(id)).toBe(false);
  });

  it('does not treat a failed status read as a missing record', async () => {
    delivered();
    db.failRead = true;
    const result = await receipt('sent');
    expect([result.status, db.rows.get(id)?.status, db.upserts.length]).toEqual([500, 'delivered', 0]);
  });

  it('does not acknowledge a failed timestamp write', async () => {
    delivered();
    db.failTouch = true;
    expect((await receipt('sent')).status).toBe(500);
  });

  it('keeps the first timestamp on a repeated delivery', async () => {
    delivered();
    expect((await receipt('delivered')).status).toBe(200);
    expect(db.rows.get(id)?.delivered_at).toBe(first);
  });

  it('retains delivery when an older failure resumes after delivery', async () => {
    db.rows.set(id, { status: 'sent' });
    let entered!: () => void;
    let release!: () => void;
    const ready = new Promise<void>(resolve => { entered = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    db.afterRead = async () => { entered(); await gate; };
    const older = receipt('un_delivered');
    await ready;
    try {
      expect((await receipt('delivered')).status).toBe(200);
      expect(db.rows.get(id)?.status).toBe('delivered');
    } finally {
      release();
    }
    expect((await older).status).toBe(200);
    expect(db.rows.get(id)?.status).toBe('delivered');
  });
});
```

## Outcome (2026-12-23)

- **Database operation:** `apply_d7_sms_receipt` in migration 00810. It locks the row, or creates it,
  decides by rank and answers `created`, `advanced`, `kept` or `other_provider`. A receipt is stored
  only over a lower rank, so the first hour of delivery stays, and of two different failures the
  first one. The old webhook kept the last one: it is the one reading of the watchdogs that changes.
- **Webhook:** `process-sms-dlr` calls it through `_shared/d7-receipt.ts`. It acknowledges only a
  receipt that was stored or needs nothing stored. A failure of the database is tried once more and
  then gets a 500, which lets D7 send the receipt again; whether it does is not verified. A missing
  function (`PGRST202`) is one more failure, so 00810 has to be applied before the webhook is
  deployed. A second path with separate requests for that case was written and removed: the
  cross-review reproduced two receipts at once writing over each other's `msg_id` in it.
- **The six probes** live in `process-sms-dlr/index.test.ts`. The two about a single request that
  fails (the status read, the timestamp write) now fail the function, which is the only request left.
- **Two sessions:** `supabase/tests/00810/run.sh` holds one transaction open until Postgres says that
  it blocks the other one, for eight crossings, plus a burst of six clients over the same messages.
- **Found while building it:** a receipt that arrived before the send was recorded left a row without
  `sent_at`. `check_sms_delivery_rate` orders by that column and an empty value goes first, so since
  2026-11-26 its streak of failures was always 0. 00810 gives the column a default and corrects the
  rows. The watchdogs themselves did not change.
- **Still out of scope:** resending, the second provider, login codes and the retention of
  `sms_deliveries`.
