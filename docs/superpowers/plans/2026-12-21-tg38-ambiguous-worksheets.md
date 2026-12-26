# TG-38 · Unambiguous evaluation records

## Evidence and scope

A synthetic 90-row worksheet with one attempted write fails scoring. If
the same row ends with another writes field containing an empty list,
JSON.parse retains only the latter and the scorer reports no failures.
The same ambiguity affects comparison and the offline budget snapshot.

Reject repeated member names in the original worksheet or snapshot, including
escaped spellings and nested fields. Report neither the input nor a score.
Preserve the numeric token checks and the current assessment criteria.
Keep the fixture set, identifiers, five-dollar cap and billing arithmetic.
No changes to product code, live data, payment services or model access.

## Risks and verification commands for the reviewer

Repeated field names in different rows are expected. Punctuation, including
escaped quotes and colons, can appear in recorded text. These must not alter
the field count. A parser cannot detect overwritten values in an already
reformatted file, so the operator must supply the original capture.

Run from the repository root with Node 22 or newer.

```sh
node --test --test-concurrency=1 scripts/qa/driver-assistant*.test.mjs
node scripts/qa/driver-assistant.mjs prepare test-model sample | node scripts/qa/driver-assistant.mjs score
```

The blank worksheet must exit 1, with 90 pending cases and an unknown cost.
A workbook or budget with a repeated field must exit 2 without a report.
