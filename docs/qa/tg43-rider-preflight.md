# TG-43 rider regression preflight

Keep the status in [the original rounds](bugs-rondas.md) until a tester repeats the
case on Android. The screen harness uses React Native Web, jsdom and a simulated
backend. It exercises user actions and requests, with no real rides or charges.

Run from the repository root with the dependencies installed.

```sh
pnpm --filter @tricigo/utils exec vitest run qaRound6 qaRound7 fareSplit chatQuickReplies
pnpm --filter @tricigo/client exec vitest run autoFocusInput searchRowSelection bookRide.screen qaRound8Copy qaRound8Ui transactionTitle rechargeAmountIssue walletTab.screen helpCancellation settings.screen chatDelivery fareSplit rideActiveRoutes rideWatcher rideComplete.screen tabsRefreshOnFocus deliveryCopy proximityMessage rideStatusEffects qaRound2Copy bookDelivery.screen deliveryCategory.screen rideReportFallback.screen qaRound9 rideDetailOldRide rideHistoryFilters --maxWorkers=3
```

| Case | Evidence or related suite | Repeat on a test build with synthetic accounts |
| --- | --- | --- |
| R6-01 | qaRound6, qaRound7, addressSearchHistoryCap.screen | Without a Cuban origin, search for “reparto bahia”. Check that Havana is reachable with and without matching history and that selecting the neighborhood requests pin confirmation. Camagüey may appear first. |
| R7-01 | autoFocusInput, bookRide.screen | Open destination and stop search repeatedly on a slow phone. Watch for a disappearing keyboard. |
| R7-02 | searchRowSelection, addressSearchHistoryCap.screen | Search for a recent place. Check that a result under 100 m away with the same normalized name appears only once. Keep places with different names distinct. |
| R8-01 | qaRound8Copy, transactionTitle | Walk through wallet, top-up, gift, history and detail in Spanish, English and Portuguese. |
| R8-02 | qaRound8Ui, walletTab.screen | On a 360 × 800 display, scroll from the first transaction to the last. |
| R8-03 | rideHistoryFilters.screen checks both option lists and combined requests | Open both menus and check for clipping. Switch from motorcycle to delivery with mixed payment selected. |
| R8-04 | rechargeAmountIssue, qaRound8Ui | Check the limit at 500 and the inline warning above 500 with the sheet open. Stop before payment. |
| R8-05 | helpCancellation.screen opens two answers in each language | Compare both visible answers with the current cancellation policy. |
| R8-06 | settings.screen checks opening, explicit selection and rollback | Dismiss without changes, select, reopen and verify persistence. Repeat with the network offline. |
| R8-07 | qaRound8Ui | Inspect the balance glow on Home and Wallet for hard edges. |
| R8-08 | chatQuickReplies, qaRound8Ui | Compare the available replies before and after pickup. |
| R8-09 | qaRound8Copy, qaRound8Ui | Check the stop quote and final price wording in both payment modes. |
| R8-10 | Completion trigger inspection below | Compare delivered notification text for both currencies, including amounts over 1,000. |
| R9-01 | rideActiveRoutes, rideWatcher, fareSplitSheet | Open the split from each pre-pickup state. Start the trip with the sheet open and check dismissal and loss of the action. |
| R9-02 | fareSplit, rideComplete.screen | Simulate a guest with insufficient funds. Compare payer totals, unpaid state and units on both devices. |
| R9-03 | tabsRefreshOnFocus | Change the fixture while away and return to Wallet and Trips without pulling to refresh. |
| R9-05 | deliveryCopy, proximityMessage, rideStatusEffects | Follow a delivery as sender. Check the arrival wording, proof of delivery and notification. |
| R9-06 | qaRound2Copy, bookDelivery.screen, deliveryCategory.screen (English and Portuguese) | Check vehicle types, categories and name fields in English. |
| R9-07 | qaRound9, deliveryCategory.screen | Use TalkBack to confirm it announces the selected category after switching. |
| R9-08 | qaRound9, rideReportFallback.screen | Disable the features in a test environment. Check lost item and dispute screens in all languages. |

## Completion notification

A read-only catalog check on 2026-12-18 found the enabled, initially deferred
`trg_push_ride_completed` trigger. The formatter uses a comma for thousands,
no dollar sign, and a space followed by `TRC` for `tricicoin` or `CUP` otherwise.
Keep the legacy abbreviation visible in QA notes for copy review. This check
did not execute the trigger or establish what arrives on a handset.

Record build, OS, viewport, language, expected and observed results per case in
Jira. Attach sanitized evidence and keep untested device cases open.
