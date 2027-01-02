# Wallet activity and card receipts

The role map allows admins, super admins and operators to open /wallet
and /wallet/receipts. Migration 00668 covers operator reads, including
receipt storage. Operators lack money.act and cannot open /wallet/gifts.
Marketing has neither wallet route.

The wallet page shows only the ledger. Its "Recargas pendientes" tab listed
wallet_recharge_requests, which no app inserts into since card recharges moved
to payment_intents and credit on the payment webhook. The table had 0 rows in
production, and TG-138 part B (00790) removed the tab. adminService.processRecharge
and approve_wallet_recharge remain in code but no screen calls them.

Ledger date bounds use Havana calendar days. The reference filter matches
a full reference_id UUID. An invalid partial entry leaves the prior query
in place. The displayed reference is abbreviated. Each CSV export uses
only the current page of rows.

The circulation figure comes from `get_admin_wallet_stats` (00349). It adds up
every active wallet, including test accounts and the platform accounts, and
the filters do not change it.

A receipt row appears only after its PDF is uploaded
(`generate-recharge-receipt`). Rows without a PDF are old top-ups loaded by
migration 00241 and never get one. Company top-ups produce no receipt.

The receipts view starts at 50 rows. The submitted search matches part of
receipt_no or stripe_payment_intent_id. The count and PDF count include
test rows. Monetary sums exclude test accounts and require a complete
response with an exact count of at most 1,000 matching non-test rows.
A missing total is shown as unavailable. A missing pdf_storage_path
disables the PDF action. adminService.getReceiptSignedUrl requests a
temporary link only on demand.

For offline checks use two synthetic pages, an invalid reference, a test
receipt, a pending PDF and an incomplete sum. Keep all storage calls,
credits and administrative actions mocked.
