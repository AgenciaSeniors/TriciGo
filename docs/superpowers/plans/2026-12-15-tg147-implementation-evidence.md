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
