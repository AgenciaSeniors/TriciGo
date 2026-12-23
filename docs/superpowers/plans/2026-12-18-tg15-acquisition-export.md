# TG-15 · Acquisition code reads and CSV

[Section 3, reservation 12008](https://edua56621636.atlassian.net/browse/TG-15?focusedCommentId=12008) covers the acquisition tab of `/code-performance` at `373eda8d`. Use the real page, services and CSV formatter with fictional rows. Intercept all HTTP, object URLs and the download click. Do not change code configuration, promotion validity, payouts or the application. These tests cannot verify server permissions or a real browser download.

## Plan

1. Give the statistics RPC numeric strings, a linked code and a legacy row without optional counters. Check the displayed totals, rider and driver split, table order and exported rows. Change sorting through the table and compare both orders against explicit expected values.
2. Compare pending, empty, missing backend and ordinary read failures. Verify disabled exports, unknown versus zero totals and recovery by retrying just the statistics request. Check that tab changes never expose the acquisition export on another tab.
3. In a disposable copy, break ordering, counts and error recovery. Require the new checks to fail there and pass on an untouched copy of the base. Run the admin suite with one worker, types, lint, translation parity and PR checks.

## Scope and review

The route imports acquisition, marketing statistics and promotion services. Access and money checklists apply to the behavior reviewed. The proposed screen test and this plan match no sensitive paths. The local review runner is unavailable. Leave changes to the application and services for separate review. Use only intercepted GETs and the read-only `admin_signup_code_stats` RPC.

## Publication scope

[Reservation 12264](https://edua56621636.atlassian.net/browse/TG-15?focusedCommentId=12264) resumes only the acquisition and CSV tests on `fa0d993e`. The separate promotion and referral read changes belong to [PR #1646](https://github.com/AgenciaSeniors/TriciGo/pull/1646). Keep that work outside this diff. Repeat the isolated mutations and run the restored tests against the current base. Check compatibility with the tests for the two neighboring tabs in a disposable copy.

## Verification

- In a disposable copy of `fa0d993e`, export unsorted rows, enable the empty download and send retry to the wrong query. All six screen tests failed.
- Restore the original page. All six passed in the isolated baseline and all six passed on the publication branch.
- In a separate compatibility run, apply only the three changed files of #1646 at `6950f7f8` to the disposable copy. All 14 tests passed across the two files. This branch contains none of that PR's files.
- Run `pnpm --filter @tricigo/admin exec vitest run --maxWorkers=1 acquisitionExport.screen` for these six checks. With both sets present, add `codePerformanceReads.screen` to the same command.

The CSV comparisons cover all 18 columns before and after a user sort. They check localized and quoted cells, linked and legacy records, both first-ride counts and the code available when the separate selector lookup fails. The remaining checks cover delayed replies, genuine zero totals and recovery from a missing or refused statistics query. No account, actual promotion or download was used.
