# The driver assistant, La Piquera

An automatic assistant for drivers, with four fictional characters: Pancho, Yani, Rafa and Mariela.
They differ in how they speak and look, not in what they know. The design and its decisions are in
[the plan](../superpowers/plans/2026-12-23-tg38-la-piquera.md); operating it is in
[the runbook](../runbooks/driver-assistant.md).

## Where it appears

Only when `get_my_assistant` answers `available`: `platform_config.driver_assistant_mode` is `on`, or
`test` and the account is a test account; the caller is a driver (or registering as one) and is not
blocked; the month's spending cap is not reached; and the function said in the last half hour that its
provider would answer (it is asked every ten minutes, and to open it has to answer one small question).
Otherwise no screen offers it.

It is offered in Help, on the home screen while there is no trip or offer, in the wallet, in Documents
when one was rejected, and in the registration. Never during a trip. Inside the registration tickets
cannot be read yet, so a person is reached by WhatsApp with the question written.

## What it can do

The opening line comes from the account, not from the model (`assistantHeadline`, `@tricigo/utils`). An
answer has from one to five sentences, the facts drawn by the app with their label, the official text of
a published question or guide, and at most one action. The model does not write any of it: it chooses, by
id, sentences of the published questions, of a guide, of `facts.ts` about the account it read, and of
`supabase/functions/driver-assistant/phrases.ts`. An id that does not exist is dropped. An answer about
danger always starts with what to do and with a button that dials 106.

Opening a screen needs no confirmation. A ticket, a review request (once every 24 hours,
`request_driver_review`) and a trip report wait for the driver's tap on Confirm, and the app writes them
with the driver's session. Nothing moves money or changes an approval.

An answer that did not help offers a ticket, unless the driver confirmed the card of that answer: that one
stays, also when it could not be sent, and goes again as the same one. A ticket goes through the queue of
the app (`sendCardTicketOrQueue`), so without a connection it waits on the phone and is sent later, once.
The server knows the words of a card (`send_assistant_ticket`, `send_assistant_report`): the same ones from
another card within ten minutes are the ticket or the report that is already there. A driver who leaves
before the answer gets a notice that says how it ended.

Whoever says that they are in danger has the button that dials 106 at once, before the answer and without a
network (`soundsLikeDanger`), and the number is always on the screen.

## Limits and data

`driver_assistant_daily_limit` questions per driver and Havana day, `driver_assistant_monthly_usd` for
everybody, 500 characters per question, one question at a time. `assistant_begin_turn` reserves the
worst case of a question before asking it, so the cap cannot be passed. Conversations are deleted after
90 days and with the account.

The panel's `/assistant` page is read only for admin, operator and marketing. The four settings are saved
by a super admin.

## Checks

The function and its rules have unit tests with a fake provider, the screens have screen tests, and both
migrations have a rehearsal (`supabase/tests/00800`, `00801`). `docs/qa/driver-assistant.md` has the 90
evaluation questions and `docs/qa/tg38-action-traces.md` the 68 sequences of confirmations.
