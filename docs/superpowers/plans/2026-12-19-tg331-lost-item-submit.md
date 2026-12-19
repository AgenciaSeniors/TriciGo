# TG-331 Driver lost item submissions

## Plan for cross-review

1. On 0fd088a5, render a synthetic report with a distinct category, description and status. Exercise both replies, return arrangements and marking the item returned. Fail the first submission before it reaches the simulated server. Observe the notice and form, then explicitly retry the same action and confirm the new state. Check Spanish, English and Portuguese.
2. Keep the recovery checks in the normal test run. Separately reproduce technical alert text and the missing category name with opt-in failing assertions. Compare with the pending #1593 patch where compatible.
3. Before any product edit, coordinate the base with the #1593 owner and obtain independent plan review for access and dispatch. The route imports lostItemService. Keep its authorization, request payloads and transition rules intact. Loading, competing reads, keyboard behavior and the screen header are outside this test scope.

No live service, account, notification or driver data. Product code and locale changes are deferred.

## Reproduction

From apps/driver, run these commands separately.

```sh
pnpm exec vitest run --maxWorkers=1 lostItemSubmission.screen.test.tsx lostItemRead.screen.test.tsx untranslatedText.test.ts
TG331_REPRO=1 pnpm exec vitest run --maxWorkers=1 lostItemSubmission.screen.test.tsx
```

The first command passed 22 checks with the 18 diagnostic cases disabled. The second passed 12 recovery checks and failed all 18 diagnostics. The initial read succeeded in every case. No response failed after a remote commit. The fixture simulates a lost connection before a write reaches the server.

| Evidence | Result on 0fd088a5 |
| --- | --- |
| Found, not found, arrange return, mark returned in three languages | All 12 alerts displayed the raw TypeError and network failure text. |
| Phone and keys reports in three languages | All six lacked the translated category name. The report description excluded the noun and the status was present. |
| Explicit retry after a failed PATCH | All 12 recovery checks passed. The old status and applicable draft fields survived, both requests targeted the same report, and the second press submitted the expected fields and advanced the screen. |

In an isolated checkout with the #1593 patch at e12c9cc9, the four lost-item suites passed 66 tests with the same 18 opt-in diagnostics disabled. Enabling them reproduced the same 18 failures. As a negative control in the same copy, the retry returned the original reported state instead of found. The Spanish recovery check failed on the missing found status and passed again with the normal fixture. This only checks ordinary submission compatibility. It does not address #1593's concurrent read or write findings.

## Proposed implementation after coordination and plan review

- Use a translated failure notice for all three handlers. Say that the response or return update was not sent and that the driver can try again. Avoid raw backend messages. A direct translator callback to getErrorMessage also needs care. The transport branch requests `errors.network_error`, while the common locale files define `errors.network`. Add a specific localized submission notice or explicitly map the helper output. Check the actual wording in all three languages.
- Show the localized category name next to the category label, separately from the report status. The rider namespace already contains the eight `lost_found.category_*` names in each locale. Confirm them against the driver terminology, including the fallback for unknown categories.
- Promote the opt-in checks to ordinary tests with exact translated notices once wording is available. Keep the retry checks. An error after the server may have committed needs separate reconciliation. Do not add automatic retries.
- On Android and iPhone, open a test report, disconnect before each action and inspect the notice. Reconnect and retry manually. Verify the correct category, status and draft in each language. These device checks are pending.
