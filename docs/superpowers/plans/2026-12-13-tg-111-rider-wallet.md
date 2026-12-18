# TG-111 rider wallet and fare sharing

## Goal and scope

Reconcile the rider's wallet movements with ride details and explain fare sharing in the rider app, Expo web wallet, and corresponding Next.js screens. Use existing reads, charge data, and ride routes. Driver screens, writes, and migrations are out of scope. Review areas are money, dispatch, and access.

## Wallet

- In `apps/client/app/(tabs)/wallet.tsx` and `apps/web/src/app/wallet/page.tsx`, resolve the unique `reference_id` values of loaded wallet transactions with `reference_type = 'ride'`. Batch signed-in reads of the ride ID, `final_fare_cup`, and payment method. Use the actual ledger debit to identify partial payments. Treat missing, redacted, unreadable, and failed lookups as unlinked rows. Keep the wallet and its pagination usable while lookups are pending. Scope resolved details to the current account and discard responses for a previous account.
- Link verified rows to `/ride/[id]` in Expo and `/rides/[id]` in Next.js. Keep the signed debit or credit from the matching ledger account and preserve receipt controls and non-fare descriptions. For fare debits on mixed or split rides, label the TriciCoin portion against the final fare in CUP. Use the existing description when the final fare needed for the label is absent. Do not parse descriptions or idempotency keys for IDs or amounts.
- In the truly empty state, explain that recharges, gifts, and TriciCoin payments appear here. Link cash ride history to `/(tabs)/rides` and `/rides`, respectively. Keep failed loads and empty filters distinct from an empty wallet.
- The wallet RPC in migration 00729 conditionally redacts `reference_id`. Ride reads are subject to RLS. The invitee can have a wallet debit and still lack permission to open the ride. The existing fallback in the request applies here.

## Fare sharing

- Add the same rider translation in es, en, and pt to `FareSplitSheet` and the web `FareSplitCard`, before the invitation action. Explain equal shares, acceptance, and payment with each person's own TriciCoin. Keep acceptance and charge behavior unchanged. Base estimates on persisted split percentages and the existing rounding helpers. Pending invitations are conditional, and the requester covers the parts of unanswered invitations at settlement.
- Update `RideActiveView`, `FareSplitSheet`, and Next.js tracking to display the requester's and visible participants' shares with `formatCUP`. On web, keep the summary visible after pickup and hide invite and withdrawal actions in statuses where they are unavailable. Use the estimate and the actual server percentages, including any previously assigned shares retained after a withdrawal. In `SplitInviteCard` and `SplitInviteBanner`, use the estimate returned by `getMySplitInvites` and omit a numeric estimate when the source fare is absent.
- In `RideCompleteView`, the applicable tracking summary, and the rider's ride detail, reuse `completedSplitBreakdown` with the fare used by settlement, the requester-only tip, and the settled split rows. Use the requester's own total as the prominent amount when the split breakdown is available, with the ride total labeled separately. Label invitee amounts in CUP as “Charged in TriciCoin” and show only the stored debit.
- The invite RPC in migration 00616 exposes the ride estimate only for unanswered invites. After acceptance, the open invitation surface can retain that estimate and poll the invitee's own split row (migration 00031). Replace the estimate with the recorded `amount_trc` when the split settles. The invitee's cash amount is unavailable in their accessible rows. A new session cannot reload the accepted invitation's ride estimate from that RPC.

## Acceptance and validation

- Add or extend screen tests in each app for wallet navigation and partial payment copy, unlinked missing and forbidden ride rows, and cash-history navigation from a genuinely empty wallet. Cover ledger pagination, account switching or late results where relevant, and preserve the existing wallet error and filter states.
- Add pre-invite copy and active and completed share assertions for both apps. Cover a pending invitation, an accepted split with an odd fare, a wallet shortfall with a cash remainder, and the requester's tip. Check that an invitee with an unanswered invitation sees a CUP estimate when the RPC returns the fare.
- Run the affected screen files individually from their app directory with local Vitest, record a red result before implementation, and run them again after implementation. Run the client and web type checks from the root and `git diff --check`.

## Verification commands for the reviewer

From the root:

```powershell
rg -n 'reference_type|reference_id' packages/types/src/wallet.ts supabase/migrations/00729_driver_stats_truth.sql
rg -n 'estimated_fare_trc|accepted_at IS NULL' supabase/migrations/00616_ride_splits_invitee_card.sql
rg -n 'requesterShareTrc|completedSplitBreakdown' packages/utils/src/fareSplit.ts apps/client/src/components/RideCompleteView.tsx
node node_modules/typescript/bin/tsc --noEmit -p apps/client
node node_modules/typescript/bin/tsc --noEmit -p apps/web
git diff --check
```

From `apps/client`:

```powershell
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/walletTab.screen.test.tsx
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/fareSplit.screen.test.tsx
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/rideActiveRoutes.screen.test.tsx
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/rideComplete.screen.test.tsx
```

From `apps/web`:

```powershell
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/walletRideLinks.screen.test.tsx
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/splitInviteAmount.screen.test.tsx
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/rideCharge.screen.test.tsx
```

## Plan review

Work ID `tg-111-rider-wallet-plan`. Approved by Claude through the orchestration session before implementation. The review confirmed the existing fallback for inaccessible ledger ride references and limited invitee settlement displays to the recorded TriciCoin debit.
