# Sending a TriciCoin gift

The wallet opens `/wallet/gift`. The `/gift/[code]` link supplies a recipient
code. Scanning the QR or entering a code or phone identifies the recipient.
The user still has to choose an amount and send it. The lookup in 00344
uses the same code as referrals. Looking up a gift recipient leaves the
referral history alone.

## Wallet and retry behavior

The passenger app and web choose `customer_cash`. The driver app chooses
`tricicoin`. This matters when a single user has both accounts. In 00343
and 00391, `send_gift` checks the parties, source and available funds.
No dedicated feature flag controls the form. A failed balance read and a
confirmed empty wallet have different recovery paths.

The screens pass a key to `walletService.sendGift` (00518). They keep it
for a retry of the same submission and discard it when the recipient,
amount or note changes. The key belongs to its sender: 00828 stores it as
`gift:<sender>:<key>`. The service also supports an older RPC signature.
Check the ledger before starting another gift after a timeout. Migration
00635 limits a note to 500 characters and checks 20 sends per 86,400
seconds per sender.

For a local check, mock a dual-role sender, a failed balance read, an
unknown recipient and a timeout. Compare the source and key on retry,
then change the amount and check that a new key is used.
