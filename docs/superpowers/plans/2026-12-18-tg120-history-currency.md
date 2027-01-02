# TG-120 · History exports and driver wallet title

1. Reproduce the old unit in both CSV formats and languages, including empty
   exports. Check the alignment of amounts when a Cuban timestamp has a comma.
2. Use the shared currency name for ride fares, wallet amounts and balances.
   Preserve column order, numeric values, payment identifiers and CUP labels.
   Escape the date as one field in the ride export, as the wallet already does.
3. Verify driver screens use wallet.balance_title and retire the unused
   wallet.title in Spanish, English and Portuguese. Keep the admin namespace,
   receipt service, push formatter and pending driver hook changes separate.
4. Parse synthetic CSVs with an independent reader. Run the utility and driver
   tests, type checks, lint, translation parity and repository PR checks.

Consumers that match column names should switch from Tarifa TRC / Fare TRC to
Tarifa TriciCoin / Fare TriciCoin. Wallet headers use (TriciCoin) in place of
(TRC) for both amount and balance. No file or data migration is needed.
