# TG-354 | Retention of ride photos

## Decision before implementation

The [retention decision](https://edua56621636.atlassian.net/browse/TG-354?focusedCommentId=13101)
covers both delivery phases, both parties' dispute evidence and lost items.
[The calendar rule](https://edua56621636.atlassian.net/browse/TG-354?focusedCommentId=13332)
measures two years from ride creation. A ride created on February 29
reaches its anniversary on March 1 two years later. Open cases and legal
holds each extend retention independently. See the [privacy draft](https://github.com/AgenciaSeniors/TriciGo/pull/1823).
Dates, exceptions and wording still need legal validation before implementation.
Retain everything while policy, evidence or approval is missing. This document
changes no jobs, storage objects, application behavior or published policy.

## Scope

1. Trace the current writers and what the TG-128 sweep actually proves.
2. Exercise the proposed decision table with synthetic rows. Include
   dates around the threshold, open cases, shared photos, stale reads,
   failed operations and retry after an interrupted confirmation.
3. Identify what the reviewer must verify before any implementation,
   including a disposable rehearsal and a separate rollout decision.

## What exists at 82b4c71f

[The TG-128 sweep](../../qa/tg128-retention-sweep.md) deliberately keeps
photo references. The T16 assertion in `supabase/tests/00792/tests.sql`
even requires both delivery URLs to survive. Leave 00792 and its rehearsal
intact. A separate worker would require its own tests and approval.

| Source | References and producers | Eligible values after confirmed removal |
| --- | --- | --- |
| Delivery | `delivery_details.pickup_photo_url` and `delivery_photo_url`. The driver app's `DeliveryPhotoSheet` calls `deliveryService.uploadDeliveryPhoto`. The `upload-delivery-photo` function writes to `delivery-photos` under the ride folder and calls `record_delivery_photo` (00720). | Clear only the matching phase to NULL. Preserve the other photo and all delivery details. |
| Dispute | Both `ride_disputes.evidence_urls` and `respondent_evidence_urls`. The client helper `apps/client/src/lib/disputeEvidence.ts` and web `rides/[id]/dispute` page use `storage-upload` with `dispute-evidence` and the path `disputes/{ride}/{uploader}/{file}`. Check both writers in `dispute.service.ts`. | Remove only matching elements, preserving order and all unresolved items. Both arrays require an empty array when exhausted (00038). |
| Lost item | `lost_items.photo_urls` (00041). `lost-item.service.ts` accepts an array. The passenger and web report forms both send an empty array. That says nothing about older rows. | Leave empty or null fields alone. Hold all nonempty paths until the historical writer, bucket and ownership convention are verified. No third bucket is assumed. |

Incident photos are outside the request. Check incident and other references
for sharing before an object can qualify. An upload without a corresponding
row, an unknown origin, an ambiguous reference or an unsupported path needs
separate investigation. Never derive a removal list by scanning a folder.

## Proposed constraints for review

1. Derive the anniversary from ride creation, regardless of upload date.
   Freeze the clock once per batch. Get legal confirmation of the calendar
   time zone and the exact eligibility instant before implementing the
   comparison. A pending decision or an unavailable hold record blocks removal.
   A longer evidence period or a hold takes precedence. Only consider
   completed, canceled or disputed rides. A ride status alone cannot prove
   that its dispute is over.
2. Require durable evidence that the anonymization sweep already processed
   this ride. The aggregate counts in 00792 cannot prove that per row.
   Consider a completion marker written transactionally by a future sweep.
   Treat existing rides without proof as ineligible pending a verified
   backfill. One blank address is insufficient.
3. Recheck every connected case. For disputes the closed states in 00792
   are `resolved_rider`, `resolved_driver` and `closed`. Lost items require
   `returned` or `closed`. In particular, `not_found` stays open. Propose
   holding the entire ride while any case remains open, including incidents
   outside `resolved` or `dismissed` and tickets outside `resolved` or
   `closed`. An unknown state or a failed read also prevents progress.
4. Resolve the stored reference against a verified project, bucket, ride
   and immutable object identity. Require trusted provenance for the owner
   and the generation. Quarantine ambiguous legacy URLs. Check reverse
   references across both phases, both parties and other consumers. If
   multiple records share an object, hold it for reconciliation even if
   one record qualifies. Count unique objects separately from references.
5. Consider a bounded queue with one claim per object and a durable state
   for interrupted calls. Revalidate the record and holds on claim. All
   writers, including reopen, replacement and legal hold paths, must honor
   the same exclusion while a call is in flight. A lease alone cannot
   prevent a new reference appearing between a read and a storage call.
   **Block rollout** until the team can guarantee this coordination and
   define the hold cutoff. A competing worker cannot take an ambiguous
   claim and blindly repeat the call.
6. Confirm each outcome through the Storage API. SQL metadata removal
   alone cannot remove the file. Update only the matched reference after
   success and a final version check. Preserve replacements. On timeout,
   failure, missing acknowledgment or uncertain absence, retain the
   reference and reconcile the claim before retry. Require authoritative
   confirmation of absence for the same previously claimed generation
   after an interrupted success. Isolate failures, bound retries and allow
   unrelated items to proceed. A permanent error requires manual review.

## Calendar boundary checks

The 00792 text sweep uses a strict comparison against a 730-day interval.
A successful sweep alone cannot establish photo age. For a ride created
on 2027-03-01, 730 days lands on 2029-02-28, one day before the anniversary.
For 2028-02-29, day 730 lands on 2030-02-28. Clamping the day to the last
day in February would also be early. For 2028-02-28 the anniversary is
2030-02-28. Never shift all February dates to March.

Run this offline calendar check with Python 3. It compares the explicit
anniversary with the elapsed days including February 29 when present.
Across 146,097 creation dates in a full Gregorian cycle there are 97 leap
day creations and 70,907 dates where day 730 precedes the anniversary.
These are calendar dates only. Neither a timestamp cutoff nor a removal
decision follows from this check.

~~~sh
python3 - <<'PYTHON'
from datetime import date, timedelta
from calendar import isleap

start = date(2000, 1, 1)
days = (date(2400, 1, 1) - start).days
different = leap_days = 0
for i in range(days):
    created = start + timedelta(days=i)
    leap_day = created.month == 2 and created.day == 29
    leap_days += leap_day
    expected = date(created.year + 2, 3, 1) if leap_day else created.replace(year=created.year + 2)
    counts_leap = any(isleap(y) and created <= date(y, 2, 29) < expected
                      for y in range(created.year, expected.year + 1))
    assert expected == created + timedelta(days=730 + counts_leap)
    different += expected != created + timedelta(days=730)
print(days, leap_days, different)
PYTHON
~~~

## Earlier synthetic checks

An offline decision table compared an age-only rule to the proposed
constraints using an artificial UTC clock on 2028-03-01. The age-only rule
missed 13 of 22 expectations. The proposal matched all 22. That run predates
the calendar decision. Its old threshold case below is historical. Repeat
the scenarios around the approved anniversary instant once legally
confirmed. No service or database was exercised.

| Inputs with all other prerequisites satisfied | Expected handling |
| --- | --- |
| Original 730-day rule only, one second before, exactly at, one second after cutoff | Allow only the first. |
| Old canceled ride, active ride, missing policy, no sweep proof | Allow only the first. |
| Disputed ride under review, resolved for rider, resolved for driver | Retain the first. Allow the two resolved cases. |
| Delivery proof, same with an open sibling, hold | Allow only the first. |
| Returned item with unknown path, hypothetical verified returned item, item marked not found | Allow only the second. |
| Shared object, reference changed after claim | Retain both. |
| Error, ambiguous absence, interrupted acknowledgment, later independent success | Reconcile the first three. Settle only the last. |

## Verification commands for the reviewer

From a complete checkout, compare the current writers and the deliberate
retention assertion before designing any migration.

```sh
git grep -nE 'v_threshold|d.status IN|l.status IN|t.status IN|i.status IN' HEAD -- supabase/migrations/00792_*.sql
git grep -n 'photo URLs kept' HEAD -- supabase/tests/00792/tests.sql
git grep -nE 'storagePath|record_delivery_photo' HEAD -- supabase/functions/upload-delivery-photo/index.ts apps/client/src/lib/disputeEvidence.ts
git grep -nF 'photo_urls: []' HEAD -- ':(literal)apps/client/app/ride/lost-item/[rideId].tsx' ':(literal)apps/web/src/app/rides/[id]/lost-item/page.tsx'
```

## Acceptance before any rollout

- Obtain legal validation and confirm historical eligibility, the hold
  register and the final privacy wording. Require the opposite-model plan review
  before implementation. Review future migration privileges, RLS, trigger
  behavior and server-only worker authorization. Use a new migration,
  two-pass rehearsal, a disabled schedule and the repository's
  `public.cron_http_post` convention if a scheduled function is approved.
- Rehearse with disposable synthetic files in verified buckets. Cover
  partial arrays, duplicate references, simultaneous workers, reopening,
  a changed version, a hold arriving during a claim and a second run
  after an interrupted success. Check actual object existence, references,
  unchanged unrelated rows and no change to fare, refund or trip status.
  Verify empty proof rendering in rider history and admin dispute detail.
- Before activation, obtain authorized aggregate counts per verified
  bucket for stored objects, eligible objects, shared references,
  unknown paths and holds. Explain differences before proceeding. Record
  counts and error classes only. Exclude paths, URLs and personal data.
  Run a limited dry run first and require separate deployment and activation
  approval. Pausing new claims cannot restore a removed file.

## Plan review

Pending. The opposite-model runner was unavailable. Future work requires
schema, access and Edge Function review, with dispatch and money checks
for affected ride and dispute paths. No live counts or file rehearsal
were performed.
