# TG-142 B – quest deactivation screen test

[Part B](2026-12-18-TG-142-passenger-campaign-audiences.md) proposes keeping deactivation available. The existing risky-actions test checks the verb on each row. It never presses it. This test covers the existing deactivation path independently of the pending decision about new rewards.

## Plan

1. Render the admin quests page with an isolated HTTP fixture and two active, unexpired quests. Select the second row by title. Use the actual quest service.
2. Reject its first update. Check an error appears, both rows remain active and the action can be retried. Accept the retry for the matching row. Check one targeted deactivation per click, a single success and the other row unchanged.
3. Introduce regressions in disposable copies. Send the old state instead of the new one, then separately swallow the rejected update. Expect the test to catch both. Restore the untouched page and run the focused screen tests.

## Separate findings to reproduce before a product change

Observed on 94860ed1 in a separate local screen probe with synthetic HTTP. Keep these failures out of the passing expectations.

- Use an empty list, then repeat with a populated list. Open the empty-state action or the header action respectively. Choose five trips, enter 100 and a date range containing today. Each run sent one POST to driver_quests with target_value 5, reward_cup 100 and is_active true. With the proposed block, expect zero create attempts from either control.
- Inspect the form before sending. The Spanish label says “Recompensa (centavos CUP)”. The reload displayed “100 CUP” for that same 100. The English and Portuguese resources also say cents. Check the translated unit against the agreed contract before enabling entry. No amount conversion is proposed here.
- With a saved inactive row, pressing Activate sent one PATCH with is_active true. With the proposed block expect zero attempts. Separately verify that a stale page cannot create or reactivate a quest on the server.
- Remove the target from the fixture after the first read. Simulate a PATCH returning HTTP 204 with zero rows affected. Both activation and deactivation displayed success and changed the local row without a fresh read. A missing row must not produce a success message. A rejected HTTP 400 correctly left the original action available.

The proposed block needs a separate decision and review. The offline screen cannot establish deployed enforcement, payment availability, actual payouts or device behavior. No reward, persistence or access behavior changes here.
