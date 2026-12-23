# TG-122: the history shows the text stored with each movement

Eduardo decided it on 23 December 2026 (18:10): each movement of the TriciCoin history also shows the text the server stores with it (the reference of a ride, the note of the team in an adjustment, the code of a bonus), knowing that a person reads the note exactly as the team wrote it. It changes one line of `2026-12-17-tg122-wallet-history.md`: "no raw description".

## Server: 00820

- `get_my_wallet_movements` (00778) gets one more field, `description`. Nothing else changes: same owner check, filters, pages, refusals and grants. `supabase/tests/00820/` compares 425 readings before and after.
- NULL for a gift. Its stored text is the sender's note, which 00778 already gives in `gift_note`, only to the two people of the gift. A second way to it would skip that check.
- At most 500 characters, the limit of a gift's note.
- The return type changes, so the function is dropped and created in the same transaction, from the running body (md5 of 00778). A `DROP` loses the grants: they are repeated and checked.
- What was considered and left: reading `ledger_transactions` from the app (its policy hides what someone else created, which is most of these texts), and removing in SQL the texts that repeat the title (the title depends on the language of the person).

## Screens

One rule, `movementNote` in `packages/utils/src/ledger.ts`, for the rider app, the driver app (TriciCoin, Ganancias and the exported file) and the web:

- the note of a gift, or the stored text;
- nothing when it only says what the title says: the title contains it, or it is one of the four texts the server writes only to name the kind, in Spanish (exchange rate, reversed gift, cancellation, old transfer);
- plain text in one paragraph, without the characters that turn the direction of a line around. Never HTML, never a link, three lines at most.

Without 00820 the field is absent and each history is as before. The order of deployment does not matter.

## Risks

- A note written for the team is now read by the person. The panel does not say so where the note is written: see the pull request.
- The function is `SECURITY DEFINER`: the field leaves only through rows that already belong to the caller.
