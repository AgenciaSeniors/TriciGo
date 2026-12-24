# TG-122: the history shows the text stored with each movement

Eduardo decided it on 23 December 2026 (18:10): each movement of the TriciCoin history also shows the text the server stores with it (the reference of a ride, the note of the team in an adjustment, the code of a bonus), knowing that a person reads the note exactly as the team wrote it. It changes one line of `2026-12-17-tg122-wallet-history.md`: "no raw description".

On 24 December he left the technical texts out, and asked for the server to decide it, by the type or the origin of the movement and not by a list of words: a hidden text leaves its movement with the same title and the same amount, and an origin that nobody knows is hidden.

## Server: 00820

- `get_my_wallet_movements` (00778) gets one more field, `description`. Nothing else changes: same owner check, filters, pages, refusals and grants. `supabase/tests/00820/` compares 495 readings before and after.
- The text comes only when the movement was written by a place that writes for the person. The place is the first part of `ledger_transactions.idempotency_key` (`admin_adjust:…`): every function that moves money sets it with its own name, and nobody writes it by hand. The type and the reference are not enough: the cargo bonus and the refund of a dispute share them, and so do the commission of a ride and what a migration moved.
- `_wallet_movement_text_shown(key)` has the list of the ones that are shown. No client runs it, and the key never comes out.

| Shown | Hidden |
| --- | --- |
| a ride's reference: payment, driver's income, commission, corporate, insurance, tip, refund of a dispute | technical: cargo bonus, closed account, card recharges and their refunds, old quotas, what the migrations moved |
| why there is a credit: promotion covered by TriciGo, a rider's cancellation, driver approval | what only names the kind: exchange rate, reversed gift, cancellation |
| the code of a referral or of a sign-up | what one person wrote to another: gift (its note is `gift_note`) and the transfers before the gifts |
| the team's note: an adjustment, a gift from the panel | any origin that is not in the list |

- Production has fourteen adjustments of July 2026 whose note the team wrote for itself: thirteen «Reset bono inicial (…) antes de borrar perfil de conductor…» and one with the key of another movement («… duplicado manual (admin_adjust:…)»). They come from the same place as a note for the person, so the origin cannot tell them apart. Only inside `admin_adjust` the words count: a note that starts with «Reset bono », in any case, or that has `admin_adjust:` in it, is hidden. The panel says next to the field that the person reads it, so the next ones should not be of that kind.
- A new function that writes for the person adds its origin to the list in its own migration. If it forgets, the text is not shown: that is the safe side.
- NULL for a gift between two people. Its stored text is the sender's note, which 00778 already gives in `gift_note`, only to the two of them. A second way to it would skip that check. A gift that the team sends from the panel (`admin_send_gift`) has no `gift_note` there, so its text comes in `description`.
- At most 500 characters, the limit of a gift's note.
- The return type changes, so the function is dropped and created in the same transaction, from the running body (md5 of 00778). A `DROP` loses the grants: they are repeated and checked.
- What was considered and left: reading `ledger_transactions` from the app (its policy hides what someone else created, which is most of these texts), and removing in SQL the texts that repeat the title (the title depends on the language of the person).

## Screens

One rule, `movementNote` in `packages/utils/src/ledger.ts`, for the rider app, the driver app (TriciCoin, Ganancias and the exported file) and the web:

- the note of a gift between two people, or the stored text;
- nothing when it only repeats the title. Which texts are technical is not decided here;
- plain text in one paragraph, without hidden characters (some turn the direction of a line around). Never HTML, never a link. The stored text takes three lines at most, and up to six in the apps with large text, which are the same words; on the web a gift's note is whole, as before.

The driver's title of a reversed gift was "Reembolso", which said nothing of the gift: it is "Regalo revertido", as in the rider app.

With large text the amount goes under the title. React Native takes the basis of the only flexible child of a row as 0 when it breaks the row (`CalculateLayout.cpp`, 0.83.4), so on a phone only `minWidth` sends it there. Chromium does not show the difference, and a test reads the style.

Without 00820 the field is absent and each history is as before. The order of deployment does not matter.

## Risks

- A note written for the team is now read by the person. The panel says so next to the field, in an adjustment and in a gift.
- The notes written before that are read too, from the moment 00820 is applied. They are read first: the query is in the pull request.
- A note of the team is recognised by where it was written, not by what it says. An adjustment made with `admin_adjust_wallet` shows its note, but for the two kinds above: the query in the pull request lists all of them, before applying.
- The function is `SECURITY DEFINER`: the field leaves only through rows that already belong to the caller.
