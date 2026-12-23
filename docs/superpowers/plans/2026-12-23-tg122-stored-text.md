# TG-122: the history shows the text stored with each movement

Eduardo decided it on 23 December 2026 (18:10): each movement of the TriciCoin history also shows the text the server stores with it (the reference of a ride, the note of the team in an adjustment, the code of a bonus), knowing that a person reads the note exactly as the team wrote it. It changes one line of `2026-12-17-tg122-wallet-history.md`: "no raw description".

## Server: 00820

- `get_my_wallet_movements` (00778) gets one more field, `description`. Nothing else changes: same owner check, filters, pages, refusals and grants. `supabase/tests/00820/` compares 425 readings before and after.
- NULL for a gift between two people. Its stored text is the sender's note, which 00778 already gives in `gift_note`, only to the two of them. A second way to it would skip that check. A gift that the team sends from the panel (`admin_send_gift`) has no `gift_note` there, so its text comes in `description`.
- At most 500 characters, the limit of a gift's note.
- The return type changes, so the function is dropped and created in the same transaction, from the running body (md5 of 00778). A `DROP` loses the grants: they are repeated and checked.
- What was considered and left: reading `ledger_transactions` from the app (its policy hides what someone else created, which is most of these texts), and removing in SQL the texts that repeat the title (the title depends on the language of the person).

## Screens

One rule, `movementNote` in `packages/utils/src/ledger.ts`, for the rider app, the driver app (TriciCoin, Ganancias and the exported file) and the web:

- the note of a gift between two people, or the stored text;
- nothing when it only says what the title says: the title contains it, or it is one of the four texts the server writes only to name the kind, in Spanish (exchange rate, reversed gift, cancellation, old transfer);
- plain text in one paragraph, without hidden characters (some turn the direction of a line around). Never HTML, never a link. The stored text takes three lines at most, and up to six in the apps with large text, which are the same words; on the web a gift's note is whole, as before.

The driver's title of a reversed gift was "Reembolso", which said nothing of the gift: it is "Regalo revertido", as in the rider app.

With large text the amount goes under the title. React Native takes the basis of the only flexible child of a row as 0 when it breaks the row (`CalculateLayout.cpp`, 0.83.4), so on a phone only `minWidth` sends it there. Chromium does not show the difference, and a test reads the style.

Without 00820 the field is absent and each history is as before. The order of deployment does not matter.

## Risks

- A note written for the team is now read by the person. The panel says so next to the field, in an adjustment and in a gift.
- The notes written before that are read too, from the moment 00820 is applied. They are read first: the query is in the pull request.
- The function is `SECURITY DEFINER`: the field leaves only through rows that already belong to the caller.
