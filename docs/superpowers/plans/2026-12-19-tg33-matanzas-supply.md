# TG-33 · Matanzas pilot driver availability

[Decision](https://edua56621636.atlassian.net/browse/TG-33?focusedCommentId=13099) · [Reservation](https://edua56621636.atlassian.net/browse/TG-33?focusedCommentId=13117) · base `0fd088a5`

## Scope

Check observed signals for the pilot independently of pricing and dispatch. Use only anonymized counts, keep real operational results outside Git and do not declare readiness. No network, schema, UI or service changes. The opening date, availability targets and provincial prices remain undecided.

## Plan

1. Define an offline input for snapshots of the approved Matanzas cohort. Exercise missing snapshots, zero counts, coverage by hour in Cuba, a repeated or skipped clock hour, and invalid data.
2. Summarize the observed time slots. Preserve hours with no evidence. Reject inconsistent or individual records. Keep groups separate so a profile seen in multiple hours is never counted as multiple distinct drivers.
3. Run the CLI with a synthetic fixture, confirm the negative controls and document how operations can repeat the check without sharing raw data.

### December follow-up · local clock

Apply the Cuba time rule to each instant. Test the November 2026 transition
without a repeated hour, local midnight in December, and a real fallback
outside the exception. Preserve elapsed slot counts. Recheck reports grouped
with unadjusted time zone data before using them to plan coverage.

## Prepare the aggregate

Use one report for the whole cohort and one for each current vehicle type needed by operations. The [offline script](../../../scripts/qa/matanzas-supply.mjs) accepts a single JSON object via stdin. It has no database client. Only an authorized reporting environment should prepare the aggregate.

1. Choose a common start and exclusive end at complete UTC hour boundaries. For a recent two-week view, use the previous 14 complete dates on the [Cuba clock](../../../packages/utils/src/date.ts) defined by migration 00670. Convert both boundaries separately to UTC. For example, December 5–18, 2026 runs from December 5 at 04:00Z up to December 19 at 04:00Z. Use the same rule when collecting and labeling slots. Clock changes can make this window shorter or longer than 336 hours.
2. Use approved `driver_profiles` with `province = 'matanzas'`, linked to active, non-test users. This is the declared province in [the panel filter](../../../packages/api/src/services/panel-read.service.ts). The corresponding level-4 polygon code is CU-04. Neither the registration nor the hourly snapshot establishes where a driver worked.
3. For a vehicle breakdown classify each profile once by the current active, non-removed vehicle, using the latest created row and ID as a tie-breaker. Keep missing vehicles in `unclassified`. The current vehicle may differ from the one used at the time. A delivery-only profile must not be treated as a confirmed passenger driver. Confirm mode, service eligibility, location and actual hours with operations before assigning shifts.
4. Build one slot per UTC hour in the interval. Left join [the hourly snapshots](../../../supabase/migrations/00621_launch_pulse_and_driver_outreach.sql) by `hour_start`. Match the cohort against the snapshot's driver profile IDs inside the reporting environment. For a present snapshot, count distinct matching profiles, including zero when there are no matches. For an absent snapshot keep a null. Sort by UTC time before collecting the counts.
5. Export only the seven fields below. Count `seen` distinctly across the entire interval in the same cohort. Summing the hourly counts would repeatedly count drivers who stay connected. Never export arrays of IDs, coordinates or contact data.

| Field | Meaning |
| --- | --- |
| province | `matanzas` |
| vehicle | `all`, `unclassified`, `triciclo`, `moto`, `auto`, `confort` or `bicicleta` |
| approved | Distinct approved profiles in this cohort |
| seen | Distinct cohort profiles observed at least once in the available snapshots |
| from | First UTC hour, inclusive |
| until | End UTC hour, exclusive |
| online | Chronological counts or null, one entry per elapsed hour |

## Run locally

Synthetic example from the repository root:

```sh
node scripts/qa/matanzas-supply.mjs <<'JSON'
{
  "province": "matanzas", "vehicle": "all", "approved": 4, "seen": 2,
  "from": "2026-01-10T05:00:00Z", "until": "2026-01-10T09:00:00Z",
  "online": [2, null, 0, 1]
}
JSON
```

This input covers local midnight through 03:59. It reports two hours with at least one signal, one known zero and one missing snapshot. The peak is two distinct profiles observed within the same hour. Two drivers can have non-overlapping shifts within that hour.

## Use the results

Read `totals` first and then `havana`, grouped by local clock hour from 0 to 23. For each row, `expected = missing + zero + positive`. Both occurrences of a repeated local hour count. A skipped hour creates no observation. A null peak means there was no snapshot at all for the row. The fraction of recorded hours with a signal is `positive / (zero + positive)` when that denominator is positive.

- Resolve missing observations before treating a period as uncovered.
- Prioritize local driver confirmation in clock hours with repeated measured zeros. Compare the same window across vehicle types before scheduling outreach.
- An observed signal is evidence of a heartbeat. Confirm actual pickup coverage and willingness to accept rides separately. Do not use this report to set prices, enable the pilot or infer a guaranteed number of simultaneous drivers.

## Checks

`node --test scripts/qa/matanzas-supply.test.mjs` passed nine cases, including the 2026 summer time extension, the 2027 fallback, an all-missing cohort, a complete synthetic fortnight, input validation and redaction. A disposable control used UTC labels and converted missing samples to zeros. Five cases failed. The example above, syntax checks and ESLint passed. Real counts remain in Jira.
