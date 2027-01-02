# TG-454 · Recover the web wallet after an unsuccessful initial read

[Issue](https://edua56621636.atlassian.net/browse/TG-454) · [cloud reproduction](https://edua56621636.atlassian.net/browse/TG-454?focusedCommentId=14404) · [older PR](https://github.com/AgenciaSeniors/TriciGo/pull/1278). This is a plan for independent money review. No change to product logic, payment services, data or commission policy.

## Why the old patch cannot be taken as a unit

The old PR at 349cc3321a9a21af182636cecb7777d138771129 targets the historical base f67cee41c9a5b521fc8cbe3de05c6363c8e076b4. Master 757db753eb238a9b4182af479222f184b8bc2e11 has moved on. Running the local comparison script from the repository root compares both wallet files against that PR base. Three source overlaps affect the initial effect dependencies, the return from checkout and the refresh handler. This is a line comparison, not a merge. GitHub separately reports a conflict. The comparison uses the actual PR base because the shared ancestor of both current heads predates it.

In apps/web/src/app/wallet/page.tsx lines 222–252, the page publishes the account and balance only after reading both, the provider and its configuration. An exception is logged and the loading flag is cleared. The balance still has its initial zero. Lines 260–284 skip history without an account. Focus can later refresh the amount alone but will not obtain the missing account, so the four history placeholders can persist. The reported 2,500 case is a synthetic recovery sample. A zero successfully returned by the service is valid.

## Proposed scope after approval

1. Keep changes local to the web wallet and a focused web screen test. Reuse localized strings when present. Add only missing strings to packages/i18n/src/locales/{es,en,pt}/web.json. Preserve browser adapters, the existing test projects and the separate rider app. Do not copy the earlier PR's package, test runner or mobile changes.
2. Model the current user's initial load, first-read failure and last successful snapshot separately. Do not derive read success from the numerical balance. Show a localized error with a retry for a failed first read. Show neither a balance, an empty statement nor an indefinite history skeleton while there is no valid snapshot. Do not display service exception details as public copy.
3. Retry the complete account and balance path, including from tab focus after a failed first read. Coalesce simultaneous focus, visibility and manual retries. Set loading before clearing the error. Ignore stale results after unmount, a newer attempt or a user change. Clear the previous user's snapshot before rendering a new user. A later failed refresh for the same user must preserve the valid balance. Only fetch history for the confirmed account. Preserve pagination, ride links, empty and history error states. Provider or exchange-rate failures must not be interpreted as a confirmed zero. Keep payments unavailable without validated configuration.
4. Keep #1427's distinction between credited, pending, declined, closed, canceled and refunded returns. Only a confirmed credit can claim a successful recharge. Recover from a failed first read after a confirmed credit via the same bounded load, without issuing another payment. Preserve receipt polling, cleanup and retry behavior, the recharge anchor, limits and filters. Retain #1503 ride links, #1513 whole-balance equivalents and #1535 handling of unavailable rates.

## Evidence required before release

Use simulated service responses in the existing screen harness. Port the six behavioral cases from #1278 rather than replacing the test runner. Verify a genuine zero, account-only failure, balance-only failure, both failures, provider outage, pending FX, a valid prior snapshot followed by a failed refresh, retry twice in one tick, first load still pending on focus, return after failed load, user change and late resolution. Assert no transient false zero or prior user's data, exactly one history load after initial recovery and no extra write, payment or notification. Verify every supported payment-return outcome, including a decline followed by credit. Keep the intent in the URL until a confirmed credit or refund. Do not contact a provider.

Check the existing walletRideLinks and confirmedRate regressions alongside the new web test, then targeted lint, TypeScript and translation parity. Repeat at 360 px and desktop with synthetic data. Record implementation SHA, replay evidence, review result and CI on the same revision. No real account, transfer or recharge is required. Obtain the money plan verdict before changing application code.

## What was built (23 December 2026)

Branch `claude/web-wallet-reads`, on top of master, with the web part of TG-122 because both read the same wallet. The plan above had no independent review before the code: the cross-review of the pull request covers both.

- `apps/web/src/app/wallet/useWebWallet.ts` holds the reads of one account. The page mounts one per account (`key`), so another person starts from nothing.
- Step 3 changed. Sharing one read left the page waiting for it when the network dropped: a request lives for up to 30 seconds, and the person is back before. Now events within one second are one gesture and share a read. After that, a new gesture starts its own read, and an answer never replaces the one of a read that started later. If a read fails and it was asked again in its first second, it runs once more.
- After a credited payment, the reads that started before it are dropped.
- "Reintentar" of the history reads the history, whatever the balance is doing.
- `/wallet?intent=` says nothing of a payment until the server confirms that it is of the account signed in. The id alone is enough to read a result (00736), so another account could see "Recarga exitosa".
- `/profile/corporate` tells a company balance that could not be read from a 0 (commit 561563d1a, from `claude/tg454-web-wallet-first-read`).

Tests: `walletReads`, `corporateBalanceLoadError`, `rechargeResult`, `walletRideLinks` and `confirmedRate` screen tests. Pictures: `docs/qa/tg454/`.
