# The automatic ride receipt with its breakdown and in the rider's language (TG-36, 00814)

**Goal.** The e-mail that goes out when a ride is completed says why it cost that, with the same lines,
words and sum as the app, the web, the PDF and the "Email receipt" button, in the rider's language.
Decided by Eduardo on 2026-12-23. No price, commission or charge changes.

**Why the database sends facts and not lines.** The lines already have one implementation
(`fare-breakdown.ts`, a copy of `packages/utils/src/farePresentation.ts`). `send_ride_receipt_email`
sends the ride's amounts, snapshots and stops in `data.charge`, and send-email makes the lines with that
code. Writing the sum again in SQL would be a second one to keep equal.

**Why not base, distance and time.** The old e-mail printed them, but they are the generic rates of the
service, not of the band that was charged: in the ride of the rehearsal they give (300 + 1800 + 400) × 1.3 =
3,250 CUP for a charge of 9,837. The receipt says "Trip fare" and, apart, what is added and taken off.

**Why a deferred trigger.** `complete_ride_and_pay` marks the ride completed and only then turns a
TriciCoin ride into mixed and writes `wallet_amount_cup` and `cash_amount_cup`. An e-mail built at the
completion says "TriciCoin" for a ride that was paid partly in cash. Same reason and same shape as the push (00699).

**What is never said.** A ride without the estimate snapshot (6 of 119 completed passenger rides in
production on 2026-12-23), an unreadable breakdown, or lines that do not add up to the charge get the short
e-mail: the total and a link. A ride with no final fare was not charged and gets no receipt.
A resolved dispute does not send the receipt a second time.

**What it costs the charge.** It runs at the commit, where `statement_timeout` does not apply: the function has its
own `lock_timeout` of 500 ms, and any error leaves the ride charged.

**Language.** `users.preferred_language`: what the person chose in Settings, Spanish by default. The app opens in
the phone's language without saving it, so someone who never chose one reads the app in English and this e-mail in Spanish.

**Contract.** `supabase/tests/00814/payloads.json` is what the database queues. The rehearsal completes the
rides and compares; `ride-receipt-charge.test.ts` and `send-email/index.test.ts` turn the same file into e-mails.

**Order.** Needs 00725 (applied in production on 2026-12-18; the migration checks its columns). 1. Deploy `send-email` (and `send-ride-receipt`, same template). 2. Apply 00814. Either order is safe:
the new function reads the old payload as a ride without a breakdown, and the old function ignores the new keys.
Apply at a quiet hour: creating the trigger waits 2 s at most for `rides`. If it fails with 55P03 nothing changed; run it again.
