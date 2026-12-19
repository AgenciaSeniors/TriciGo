# Wallet activity and card receipts

The role map allows admins, super admins and operators to open /wallet
and /wallet/receipts. Migration 00668 covers operator reads, including
receipt storage. Operators lack money.act and cannot open /wallet/gifts.
Marketing has neither wallet route.

The wallet page separates pending recharge requests from ledger entries.
adminService.processRecharge uses approve_wallet_recharge for approval.
Rejection checks for a pending row and verifies that an update occurred
under the policy from 00627.

TG-297 affects rejection in the wallet page. The stored confirmation
callback captures the reason from the render that opened the dialog.
With synthetic requests A and B and a mocked processRecharge, type
“Reason A” for A and “Reason B” for B. The first call can receive an
empty reason and the second can receive “Reason A”. Each call should
receive only the current input for that request. Avoid rejection on
this screen until the defect is fixed and both calls are verified.

Ledger date bounds use Havana calendar days. The reference filter matches
a full reference_id UUID. An invalid partial entry leaves the prior query
in place. The displayed reference is abbreviated. Each CSV export uses
only the current page of rows for the selected tab.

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
