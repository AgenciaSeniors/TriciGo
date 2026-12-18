# TG-147 implementation evidence

Integrated base `f41ab5e7a` includes #1534 (`eb0d73361`). All checks used the task worktree, synthetic rows and local source. No live database or service was contacted.

## Writer verification before implementing movement reads

I searched the migrations for each function name, the key prefixes and refund_transaction_id, followed later patches and compared the saved definitions in `supabase/tests/00668/prod-objects.sql`. The following are repository contracts. The stored snapshot does not establish current production state.

| Event | Effective SQL and references | Required entries |
| --- | --- | --- |
| Paid dispute | `00673_operator_support_and_moderation.sql:661-708` calls `process_dispute_refund` in `00187_process_dispute_refund_admin_only.sql:96-135` (saved definition 00668:5315-5334). The audit payload stores the returned UUID and amount. Type `adjustment`, status `posted`, key `dispute_refund:<dispute_id>`, reference_type `ride`, reference_id **the ride ID**. Check both the dispute's recorded refund and its ride. | Credit the ride customer's `customer_cash` by the audited amount and debit the same amount from the seeded platform's `platform_revenue`. The person opening a dispute need not be the customer. |
| Gift reversal | `00468_anchor_leakage_fixes.sql:273-374` (saved definition 00668:3466). Type `adjustment`, status `posted`, key `gift_reversal:<original_transfer_id>`, reference_type `wallet_transfer`, reference_id the original transfer. The RPC returns the new transfer ID. | Debit the original receiver and credit the original sender for the original amount. `00343_gift_send_rpc.sql:29-38` chooses `tricicoin` for a driver and `customer_cash` otherwise. Current role changes can make that historical account unverifiable. |
| Approved recharge | `00211_secdef_caller_gates.sql:202-246`, patched by `00627_admin_money_through_rpcs.sql:88-120` to refuse self-approval (saved definition 00668:4058-4078). Type `recharge`, status `posted`, key `recharge:<request_id>`, reference_type `recharge_request`, reference_id the request. | One positive credit of the approved request amount to the request user's `customer_cash`. |
| Manual adjustment | `00468_anchor_leakage_fixes.sql:18-97` uses a fresh random key, with the admin as reference. The audit insert carries the account and reason. | No lookup, even with matching account, time, author and reason. |

The target records determine owners. The account lookup follows `00591_lock_ungated_money_rpcs_and_wallet_helper.sql:146-191` by user and account type. The code only selects existing rows. A forged audit payload pointing at a posted manual adjustment or another dispute fails the independent key, target, account and amount checks.

## Baseline observations

Both requested Vitest commands stopped before collecting tests with `[plugin externalize-deps] Error: spawn EPERM` in Vite's Windows path resolution. Per orchestration rules neither command was retried. This startup error is not red evidence.

A separate local Node check transpiled the TS/TSX in memory using TypeScript, ran the new screen callbacks under React and jsdom with the screen-test DOM helpers, fake Supabase, Spanish admin dictionary and Sinon timers, and used Node assertions. It substituted a minimal test registration and assertion adapter, panel role, Next links, client injection and unrelated imports. It did not run Vite or the Vitest runner. On the unchanged integrated production code the result was **0 passed, 35 failed**.

- A1/S1. The existing array method sent `created_at=gte.2026-12-08&created_at=lt.2026-12-09`, omitted the supplied target key, and the form lacked the Cuba time label.
- A2/S2. The first request asked for 20 instead of 21 rows. The person input was absent. No combined selection or lookup retry was possible.
- S3/L1. The vehicle approval map entry was undefined. A driver row had only the actor link.
- S4. Each pending, operator and marketing render sent an audit request. The platform event lacked the automatic badge.
- S5. The row had no change disclosure.
- A3/S5. The adjustment lacked the unlinked label. Valid movements lacked the linked label. Every negative fixture and the timeout case lacked the unavailable state.

After adding four more mismatch fixtures and a role change with the same event ID, I repeated the comparison using `git show HEAD:<path>` for the unchanged page, service and label map in memory, with the working tree screen cases. **0 passed, 40 failed** on the base and **40 passed, 0 failed** with the implementation. This comparison used the same Node adapter on both sides. The earlier 34/35 intermediate result exposed the protected configuration value appearing separately from its side of the comparison. It now occupies the correct Before or After slot.

## Files and checks

| File | Change and evidence |
| --- | --- |
| `packages/api/src/services/__tests__/admin.test.ts` | A1/A2/A3. Replaced bare-date expectations, checked shared equality predicates, abortable count, ordering, lookahead, invalid dates, escaped name patterns, malformed or missing links, mixed read results and 20-key batches. |
| `apps/admin/src/screens/__tests__/panelAudit.screen.test.tsx` | S1 through S5. Real screen and service, fake GET/HEAD responses, synthetic rows, both table and card markup, read-only assertion on every case. |
| `apps/admin/src/lib/__tests__/labels.test.ts` | L1. Extract all 88 catalog rows from the approved plan and require each action and target in es, en and pt. |
| `packages/api/src/services/admin.service.ts` | Validated Havana midnights, shared predicates for the compatibility array, server page and exact total, bounded suggestions, target and account reads and per-action movement validation. |
| `apps/admin/src/lib/labels.ts` | Added four vehicle actions and the vehicle target. |
| `packages/i18n/src/locales/es/admin.json` | Spanish controls, field labels, unavailable states and vehicle copy. |
| `packages/i18n/src/locales/en/admin.json` | English equivalents. |
| `packages/i18n/src/locales/pt/admin.json` | Portuguese equivalents. |
| `apps/admin/src/app/audit/auditPresentation.ts` | Action and type route allowlist, attribution, typed comparison, explicit redaction and protected fallback. |
| `apps/admin/src/app/audit/page.tsx` | Role-keyed mount behind audit.read, current person labels, debounced suggestions, drafts and filters, usePanelList and DataTable pagination. |
| `apps/admin/src/app/audit/AuditChanges.tsx` | Native details and summary, escaped reason and identifiers, separate signed entries, timeout, stale result rejection and retry. |
| `docs/superpowers/plans/2026-12-15-tg147-implementation-evidence.md` | Writer contracts, baseline, checks and limits. |

### Local results

- A1/S1. The in-memory Node HTTP check observed `gte.2026-12-08T04:00:00.000Z` and `lt.2026-12-09T04:00:00.000Z` on all three paths. It also checked January at 05:00Z, the March gap, December rollover, and November 7, 2027 at 04:00Z through November 8 at 05:00Z. Three invalid inputs were rejected. The screen kept the first and last included instants and displayed both on December 8.
- A2/S2. Checked the exact mixed-case target, identical GET/HEAD filters, namesakes, lookup debounce and cancellation, failed lookup and list retry, failed totals, lookahead, full last page, resizing, sorting and stale reads. A 41-event probe produced two sets of 20, 20 and 1 keys.
- S3/L1. A direct Node check compared all 88 catalog destinations and Spanish fallbacks and verified the audit key sets in all three dictionaries. Both layouts had independent actor and target links.
- S4. No requests while the role was pending or restricted. Changing between allowed roles discarded the previous page and a pending ledger read before the account lookup.
- S5. Both layouts opened the native disclosure. Tested protected and mixed values, deleted account data, null, absent, false, zero, empty text, proposals, unchanged status, role, bonus, and an escaped reason.
- A3/S5. No movement request for manual adjustments or proposals. Verified one recharge entry and both sides of refunds and reversals. All 25 negative movement fixtures preserved the event and offered retry. They cover a different stored transaction, dispute, ride, adjustment, type, amount or rider, absent counterentry, unreadable dispute, wrong transfer, sender or receiver, unequal or reversed signs, missing transfer, incorrect recharge account or reference, unapproved or missing request, missing account, unposted or missing transaction, duplicates and incomplete balance. Also checked timeout, independent retry, late navigation and role changes.

### Commands and external verification

The two focused commands below were attempted once on the integrated base with the tests present. Both exited 1 before collection with `failed to load config`, `[plugin externalize-deps] Error: spawn EPERM` at `optimizeSafeRealPathSync`. Run these outside this sandbox for the official Vitest totals, including both existing screen regressions. Their role fixtures already use allowed roles.

```powershell
Push-Location packages/api
node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/admin.test.ts -t 'getAdminActions|audit|Audit|adjustment|Adjustment'
Pop-Location
Push-Location apps/admin
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/panelAudit.screen.test.tsx src/screens/__tests__/panelPeople.screen.test.tsx src/screens/__tests__/panelLabels.screen.test.tsx src/lib/__tests__/labels.test.ts
Pop-Location
```

The fallback was an ad hoc `node -e` in-memory check with TypeScript transpileModule, React act, jsdom, installFakeSupabase and node:assert/strict. It executed the new screen callbacks and independent HTTP and catalog checks. It did not execute the Vitest mock-chain file or the two pre-existing regression files. The reusable test commands above are the intended way to reproduce these checks in the repository runner.

| Command from the root | Final result |
| --- | --- |
| `node node_modules/typescript/bin/tsc --noEmit -p packages/api` | Exit 0, no diagnostics |
| `node node_modules/typescript/bin/tsc --noEmit -p apps/admin` | Exit 0, no diagnostics |
| `git diff --check` | Exit 0, no whitespace errors |
| `git status --short --branch` | Only the twelve files listed above on claude/tg147-impl |

The coordinator runs `node scripts/check-i18n-parity.mjs` and broader checks outside the sandbox. The DOM checks covered both render paths and native disclosure activation. Actual browser layout and keyboard navigation at narrow and desktop widths still need visual confirmation. These tests do not measure deployed latency, grants, RLS or data completeness. No migration, permission change, write or production verification was performed.

## Production confirmation (2026-12-17)

Claude read `pg_proc.prosrc` of the three writers on production on 2026-12-17 (read-only query, reported to this round; this session did not contact production). The live bodies match the repository contracts in the table above, so the three links stay enabled. This resolves review finding P1-02.

| Function | md5 of live `prosrc` | Confirmed contract |
| --- | --- | --- |
| `process_dispute_refund` | `b0663f88ef8b7867010e3ec1c6b796dd` | For a refund > 0 inserts `ledger_transactions` with key `dispute_refund:<dispute_id>`, type `adjustment`, status `posted`, reference_type `ride`, reference_id the ride ID, **created_by `p_admin_id`**. Entries: `+amount` to the ride customer's `customer_cash`, `-amount` to `platform_revenue` of user `00000000-0000-0000-0000-000000000001`. Sets `ride_disputes.refund_transaction_id`. It checks that `auth.uid()` is an admin but not that `p_admin_id = auth.uid()`. Its only production caller, `admin_refund_escalated_dispute` (md5 `8cc92ccd8cfca929768415f5c5f311b1`), passes `auth.uid()`. |
| `admin_reverse_gift` | `87c784a97d0f98d6f08844fba76cb323` | Requires `auth.uid() = p_admin_user_id` and an admin role. Key `gift_reversal:<transfer_id>`, type `adjustment`, status `posted`, reference_type `wallet_transfer`, reference_id the original transfer, **created_by `p_admin_user_id`**. Entries: `-amount` to the original receiver, `+amount` to the original sender, account types from `_gift_wallet_type` at reversal time. Inserts the `gift_reversal` transfer and sets the original's `reversed_at`, `reversed_by`. |
| `approve_wallet_recharge` | `754d9bf4837c140f93553b214a6c79cc` | Requires `auth.uid() = p_admin_id` and `is_admin()`, refuses self-approval. Key `recharge:<request_id>`. If that key already exists it only re-marks the request approved with `processed_by` = the new admin and returns the existing transaction. Otherwise inserts type `recharge`, status `posted`, reference_type `recharge_request`, reference_id the request, **created_by `p_admin_id`**, one `+amount` entry to the request user's `customer_cash`. |

Attribution source of truth: `ledger_transactions.created_by`, set by all three writers. `processed_by` and `reversed_by` can disagree with it (idempotent re-approval), so they are not used.

## Review round 1 fixes

Base `c51fe92ce`. Linux sandbox, `pnpm install --frozen-lockfile`, synthetic rows, fake Supabase. No production or external service was contacted, no SQL or migration changed.

| Finding | Fix |
| --- | --- |
| P1-01 | `admin.service.ts` reads `created_by` with the transaction found through the explicit link (refund transaction ID or exact key) and shows the movement only when it equals the event's `admin_id`. A missing or different actor keeps the event and shows "Monto y sentido no disponibles". The admin ID is never a lookup filter. |
| P1-02 | Section "Production confirmation (2026-12-17)" above. |
| P2-01 | `AuditChanges.tsx` runs one lookup per kind (dispute, gift reversal, recharge), each with its own 8 s deadline, abort and retry. A hung dispute read leaves the dispute with retry and does not hold back the recharge's account lookup. Consequence: a page with all three kinds sends three `ledger_transactions` reads instead of two (existing test updated). |
| P2-02 | `auditPresentation.ts`: a formatter may return `{ text, withheld }`. The bonus formatter flags any key other than `status` and `amount_cup` (00691 stores `transaction_id`), so the comparison shows "Pagado · 80 CUP" and "Valor protegido" without the ID. |

New tests:

- `packages/api/.../admin.test.ts`: "links a recharge movement only to the event of the admin who created the transaction" (two events, same request, different admins; checks `created_by` is selected and no `eq` filter uses an admin ID).
- `apps/admin/.../panelAudit.screen.test.tsx`: "links a movement only to the event whose admin wrote the transaction" (dispute, gift reversal and recharge, each with a second event by another admin), "withholds the movement from an event by another admin on a later page" (inconsistent event on page 1, consistent one on page 2), "keeps a valid recharge when the dispute lookup on the same page never answers" (after 8.1 s the dispute offers retry, the recharge shows +50 CUP without a retry button), "shows the paid amount and marks the internal transaction id as protected". The ledger fixture now carries `created_by: actor.id`, as the writers do.

Red on `c51fe92ce` code with the new tests:

| Command | Result |
| --- | --- |
| `cd packages/api && pnpm exec vitest run src/services/__tests__/admin.test.ts` | 1 failed, 143 passed (the new recharge authorship test returned both events) |
| `cd apps/admin && pnpm exec vitest run src/screens/__tests__/panelAudit.screen.test.tsx` | 4 failed, 40 passed (the four new tests) |

Green after the fix:

| Command | Result |
| --- | --- |
| `cd packages/api && pnpm exec vitest run src/services/__tests__/admin.test.ts` | 144 passed |
| `cd apps/admin && pnpm exec vitest run` | 34 files, 577 passed |
| `pnpm exec tsc --noEmit -p apps/admin` | Exit 0 |
| `pnpm exec tsc --noEmit -p packages/api` | Exit 0 |
| `node scripts/check-i18n-parity.mjs` | Exit 0 (no new keys) |
| `pnpm --filter @tricigo/admin lint` | 0 errors, no warnings in the audit files |
