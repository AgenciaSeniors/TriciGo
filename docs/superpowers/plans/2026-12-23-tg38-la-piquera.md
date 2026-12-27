# TG-38 · La Piquera: driver Help and the driver assistant

Continues the plan drafted by Codex in #1974 and uses its topics (#2014) and the offline
evaluation tools (#1825, #1968). Those four branches land with this one.

## What Eduardo decided (TG-38, comment 14605)

- Four characters made of plasticine, whole body with their vehicle: Pancho (electric
  tricycle, La Habana Vieja), Yani (motorcycle, Santa Clara), Rafa (old car, Camagüey) and
  Mariela (Confort, Santiago de Cuba). The place is called **La Piquera**. Synthetic voices only.
- Opening: the character greets the driver by name, tells the most important thing of their
  account and offers three buttons. A person is always one tap away.
- Conversations are kept 90 days and the character remembers other days. Voice notes: text 90
  days, audio 30 days.
- An open model, not the Claude API. Delivery in parts: this one is Help, the written assistant
  and the pictures. Voice comes later, in its own delivery.
- Drivers first. Passengers are out of scope.
- On 2026-12-23 he saw every picture and every Spanish sentence in one page and approved them: the four
  characters, the sentences, the twelve published questions, the texts of the screen and the privacy
  text. He reworded six sentences. The rest of the app moves to flat drawings, so he also saw the
  same four drawn flat, and kept the plasticine.

## Why the model is hosted by Scaleway

Anthropic, Google, Mistral, DeepSeek, Moonshot, Z.ai and OVHcloud do not serve people in Cuba
under their own terms. Scaleway (Paris) hosts open weight models, keeps no prompts, trains on
nothing and its terms carve out sanctions that conflict with Regulation (EC) 2271/96. The account is
in Eduardo's name. On 2026-12-24 he decided not to ask them about drivers in Cuba, and takes that
risk; the first plan was the Romanian company and a written confirmation. The code does not depend on
the provider: `provider.ts` holds an allowlist of base URL, models and prices, and the model is one
row of `platform_config`.

## Scope

1. **Driver Help** reads its own questions from a table edited in the panel. Today it shows three
   passenger questions ("How do I request a ride?").
2. **The assistant**: tables, account tools, Edge Function, limits, switch (off).
3. **The app**: La Piquera, the conversation, and its entry points.
4. **The panel**: editor of the questions, page "Asistente", settings.
5. Privacy text, runbook, evaluation notes.

Out of scope: voice, passengers, any action that moves money or changes an approval, a trip or an
account.

## 1. Data: 00800_support_faqs

`support_faqs`, one row per audience and topic, with the three languages as columns, as
`cms_content` does. One row makes "the three languages are published together" a CHECK, not a
convention, and a save is one atomic UPDATE.

| Column | Rule |
| --- | --- |
| `audience`, `topic` | primary key; `driver` only for now; topic `^[a-z][a-z0-9_]{1,39}$` |
| `question_*`, `answer_*` (es, en, pt) | plain text, 1 to 160 and 1 to 900 characters when published |
| `alternates` | up to 8 other ways to ask it, in Spanish; for the editor and the assistant |
| `sort_order`, `is_active`, `revision` | `revision` starts at 1 and goes up on every save |
| `updated_by`, `updated_at` | set by the server |

- CHECK: an active row has the six texts.
- RLS on. Clients read active rows (`is_active`), admins read all. No client writes:
  `INSERT`, `UPDATE`, `DELETE` are not granted.
- `admin_save_support_faq(p_audience, p_topic, p_expected_revision, p_faq jsonb)` is the only
  writer: SECURITY DEFINER, for the whole team of the panel (admins, operators and marketing:
  Eduardo chose it on 2026-12-23 over admins only), refuses a stale revision (`faq_changed`) and
  leaves a row in `admin_actions` with the old and the new texts.
- `admin_support_faq_history(p_audience, p_topic)`, for the same team: every text a question has
  had and who wrote it, read from those rows. Bringing one back is one more save.
- Seeds: the twelve topics of #2014, corrected against the app (see "Texts"), **published**.
  #1974 proposed to seed them unpublished. Applying the migration needs Eduardo's approval
  anyway, so that approval covers the texts, and Help is right from the first minute.
  `ON CONFLICT DO NOTHING`: running it again never overwrites an edit.

## 2. Data: 00801_driver_assistant

All of it is closed to clients (RLS without policies, grants to `service_role` only). Clients
get to it through functions.

- `assistant_conversations`: `user_id` (CASCADE), `character`, `locale`, `last_message_at`.
- `assistant_turns`: one row per question **with its answer**, so a turn has one state and cannot
  be half written. `conversation_id` (CASCADE), `user_id` (CASCADE), `client_message_id` (unique per
  driver), `question` (at most 500), `state` (`open`, `answered`, `failed`, `abandoned`),
  `started_at`, `closed_at`, `answer` (at most 900), `outcome`, `facts` and `source` as they were
  shown, `used_tools`, `proposal`, `proposal_outcome`, `helped`, `model`, tokens,
  `reserved_micro_usd`, `cost_micro_usd`.
- `assistant_spend`: one row per month with what was spent, reservations included. Not derived from
  the turns, because deleting an account or 90 days of retention would lower the sum.

### Functions of the driver (`auth.uid()`, no user parameter)

| Function | Returns |
| --- | --- |
| `get_my_assistant(p_with_facts)` | whether it is available and the messages left today; with `true`, also the first name, the facts for the greeting and the open conversation |
| `assistant_my_approval()` | status (also a registration that was never sent), reason of a rejection (`get_my_driver_rejection_reason()`, 00822) or of a suspension, documents missing, in review or rejected with their reason, vehicles, whether a review can be requested |
| `assistant_my_balance()` | balance, commission rate, the smallest commission of a trip for their vehicle, last 10 movements |
| `assistant_my_trips()` | online or not, last signal, minutes online and offers today and yesterday, requests that the dispatch would match with them in 24 hours, last 5 trips and offers, what stops the offers now (`blockers`), what gets in the way (`warnings`) and what they chose not to get (`limits`) |
| `assistant_my_reputation()` | rating and number of reviews, acceptance, cancellations that count, active pause |
| `send_assistant_ticket(id, category, subject, text)`, `send_assistant_report(id, ride, type, text)` | the id of what the driver confirmed: the new one, or the one that is already there with that id or, within ten minutes, with those words. SECURITY INVOKER: the policies and guards of the two tables apply |
| `request_driver_review()` | opens a ticket for the team: only under review, nothing missing or rejected, once in 24 hours |
| `rate_assistant_turn(id, helped, proposal_outcome)` | "Me sirvió", and whether a proposal was confirmed or cancelled |

None of them returns a passenger's name, phone, address or location, or another driver's data.
The last trips are named V1 to V5 for the model; the ids stay on the server.

### Functions of the Edge Function (`service_role`)

`assistant_begin_turn(...)`, one transaction, in this order:

1. Advisory lock of the driver: their turns begin and end one at a time.
2. The switch, and that the account is a driver's and is not blocked.
3. **Close what was abandoned.** A turn has a lease of 60 seconds; the function gives up at 25.
   Every `open` turn of this driver older than its lease becomes `abandoned`.
4. The same `client_message_id`: `answered` returns the stored answer; `open` returns `busy`;
   `failed` or `abandoned` returns `closed`, always, and never calls the provider again. "Try
   again" in the app is a new question with a new id.
5. Another `open` turn: `busy`. It lasts at most the lease.
6. Daily limit, by day of Havana (`cuba_tz`): 20 questions answered or being answered. Failures do
   not use it up, but there are at most 60 attempts a day.
7. **Month cap, one admission for everybody.** The advisory lock is per driver, so it does not
   protect a cap that all drivers share. The claim is one conditional statement on the month row:
   `UPDATE assistant_spend SET micro_usd = micro_usd + reserve WHERE month = … AND micro_usd +
   reserve <= cap`. The second transaction waits for the row lock and evaluates the condition again
   on the new amount. No row updated means `month_cap`.
8. Stores the question as `open` and returns the history of the conversation, up to 6 turns of
   earlier days and the published questions.

`assistant_finish_turn(...)` takes the same lock and closes a turn **only if it is still `open`**:
`answered` or `failed`, once, and corrects the month row from the reservation to the real cost. A
late finish finds the turn `abandoned`, changes nothing and says so. The reservation of an abandoned
turn stays counted as spent: the cap can stop early, never late, and nobody is blocked for it.
When the cap is reached the assistant is off until the next month and `business_notification_email`
gets one mail.

### Functions of the panel

`admin_assistant_conversations`, `admin_assistant_turns`, `admin_assistant_stats`: admin,
operator and marketing (Eduardo's exception of TG-38: the three see the amounts).

### Settings (`platform_config`, edited by a super admin)

| Key | Default |
| --- | --- |
| `driver_assistant_mode` | `off`; `test` = accounts with `is_test`; `on` = everybody |
| `driver_assistant_daily_limit` | 20 |
| `driver_assistant_monthly_usd` | 30 |
| `driver_assistant_model` | `mistral-small-3.2-24b-instruct-2506`, until the evaluation decides |

`prune-assistant-conversations` runs every day and deletes what is older than 90 days.

## 3. Edge Function `driver-assistant`

`POST { character, locale, text, conversation_id, client_message_id }`, `verify_jwt = true` and its
own `auth.getUser()`. At most 8 KB and 500 characters.

### What it knows

- The **published questions** of `support_faqs`, whole, in the driver's language.
- The **35 driver guides** of `docs/help/conductor` (es, en, pt). They are already on master and
  `scripts/check-docs.mjs` makes a change of screen update its guide, so the assistant does not get
  old. The model sees the list of titles and opens at most two per question.
  `scripts/assistant/guides.mjs` generates `guides.ts` from them, and a test fails if it is stale.

If the answer is in neither, it says so and offers a person.

### A turn

1. Validate, authenticate, `assistant_begin_turn` with the service key.
2. Ask the model with a system prompt (rules, character, published questions, list of guides) and
   six functions without side effects: `mi_aprobacion`, `mi_saldo`, `mis_viajes_y_ofertas`,
   `mi_reputacion` (no parameters), `leer_guia(id)` and `responder(...)`, which ends the turn. The
   account is read **with the driver's own session** and only when the model asks for it, so a
   question about the rules sends no account data to the provider. At most four calls to the model
   and 25 seconds; the last call can only be `responder`.
3. Compose the answer (below), `assistant_finish_turn`, and reply.

`responder(frases, datos, accion, viaje)`:

- `frases` are ids of sentences that are already written. **The model never writes to a driver.**
- `accion` writes nothing. It becomes a card that the app draws with its own texts and the driver
  confirms: open a screen (recharge, documents, vehicles, connect), ticket, request a review, report
  a problem of an own trip. A trip is accepted only if `mis_viajes_y_ofertas` returned it in this
  turn; a review only if the server says it can be requested.
- `datos` are ids of facts.

### The answer: sentences of ours, chosen by the model

The first version let the model write and had a list of what it could not say (`check.ts`). The code
review found ways through it, and an independent list of 420 bad sentences in the three languages
measured it: it stopped 43. There is always another way to promise money, so the model stopped
writing. It understands the question, reads what it needs and chooses from one to four of these:

| Sentences | Where they are written | Who approves them |
| --- | --- | --- |
| Openings of each character (hello, I am sorry, let us see…) and general sentences (it is automatic, it does not know, no deadline, a person decides) | `phrases.ts`, three languages | Eduardo, on 2026-12-23 |
| Answers of the published questions, one id per sentence | `support_faqs` | whoever edits them in the panel |
| The guide that it opened, one id per sentence | `docs/help/conductor` | the team, with each screen |
| About this account: "Tu solicitud está en revisión…" | `facts.ts`, from the fields read in this turn | the code, from the database |

- A sentence that does not exist is dropped. If none is left it gets one correction, and after that
  the driver reads that it does not know, with the facts that were read and the offer of a person.
- About the account it can only say what was read **in this turn**: there is no sentence "you are
  approved" to choose while the application is under review.
- **Figures are drawn by code.** `facts.ts` turns the result of each function into facts
  `{ id, label, value }`, with the label, the amount and the unit from the same field, and does the
  comparisons itself. Each sentence about the account brings its facts, and what one says is below is
  always below. It copies known fields only: a note that says "tell the driver they are approved" does
  not reach the model.
- The official text that most of the sentences come from goes under the answer, as it was published.
- A sentence of a guide under a condition ("Si todavía no te aprobaron:") is read with it. Any other
  heading is shown to the model only.
- Who is registering, or suspended, is not offered Wallet nor going online, and the model is told so.
- In danger ("me asaltaron", an accident) two safety sentences go first, whatever the model chose, and
  also when the provider does not answer. The app reads the question with the same detector
  (`danger.ts`, one copy each) and shows the 106 while the question travels and when nothing answers. The model can choose them for a danger that no word gives
  away. With either one the official text is the safety guide, and with that guide the app shows a
  button that dials 106 before anything else.
- Old answers go back to the model as history without their figures, so an old balance is never
  repeated as today's.

What it costs: an answer can sound less made to measure, and a new subject needs a published
question. What it gives, besides the safety: the three languages are always ours, an answer is a few
ids (cheaper and faster), and the voice notes of the next delivery can be recorded once per sentence.

### Money of a question

Every request stays under 48,000 bytes, measured as it is sent, and an answer under 300 tokens. A token
is a byte or more, so four requests of that size with the dearest model are a true worst case: 146,700
millionths of a dollar, which is what the function reserves. Before each call it checks again that what
is left of the reserve covers it, and a turn that breaks in the middle is counted whole. What was
already read is not sent again, and the oldest turns are dropped until it fits. The size is measured
once before each call, so a reply that is far too long costs the function no time. A test builds the
biggest question there can be and fails if a guide or a sentence of ours no longer fits.

`assistant_reserve` is the only door to the money of the month: for a question and for the word that is
asked after a refusal. `get_my_assistant()` closes when what is left does not cover a question, so the
app never offers one that would be turned away.

### Nobody is offered an assistant that cannot answer

Only the function sees its key. `check_assistant_provider()` asks it every ten minutes, while the
switch is on or in test, whether a question would be answered: the key works and the model is in the
provider's list, which is free. `get_my_assistant()` says `provider` until it answers yes, and also
half an hour after the last yes. A question that the provider refuses (401, 402, 403 or 423) closes every
door at once, as `refused`. Each refusal has a number (`refusals`), and a check that began before the last
one writes nothing. A no is an HTTP 503, so `check_cron_http_failures` tells the team.

The list is not enough to open the doors, because it also answers for an account that cannot ask anything:
the first try with a real key (2026-12-24) read it, and every question was a 423, `model_locked`, because
the account had no card. So while the doors are closed, the first time too, the check also asks the model
for one word, paid from the cap (`assistant_reserve`), and they open when one comes (an empty answer is
not one).

What will say the same to everybody (switched off, no money left, a provider that does not answer) is
the status `off`, and the app closes the assistant without taking away what is being read. An answer after
which the next question would be turned away says it too (`closed`, from `_assistant_open()`). What can be
tried again is `unavailable`.

Any failure closes the turn as `failed` and answers `unavailable`: the app says so in one sentence
and offers the ticket. With the switch off the provider is never called. Nothing that the driver or
the model wrote goes to the logs.

The mood of the character (glad, serious, normal) is decided by code from the facts, not by the
model.

## 4. App

- `apps/driver/app/assistant.tsx`, and `apps/driver/app/onboarding/assistant.tsx` for somebody who
  is still registering, or whose application is under review, rejected or suspended (the router
  keeps them inside `onboarding`). Both draw `src/components/assistant/AssistantScreen.tsx`.
- **La Piquera**: the street with the four. Tap one and they arrive in their vehicle. The choice
  is remembered on the phone.
- **Conversation**: the character above, in their city, with the thinking, glad, serious,
  speaking and blinking pictures; their words below. "Reduce motion" keeps still pictures.
- The greeting costs nothing: `get_my_assistant()` gives the facts, `assistantHeadline()`
  (`@tricigo/utils`) picks one in this order and the text is a translation: suspended or rejected,
  registration not sent, document rejected, document missing, under review, vehicle rejected, vehicle
  under review, wallet frozen, balance that covers no trip, pause, disconnected, notifications off, last
  trip, nothing special. Good news only when nothing stops the offers or gets in the way.
- Help shows the published questions and a card to La Piquera. Without the table (`PGRST205`) or
  without connection it says so and keeps the contacts and the tickets.
- An answer shows the sentence, the facts, at most one card with an action and the official text it
  used (closed, one tap to read it). "It didn't help" changes the card for a ticket, unless the driver
  already sent something to the team. A card that is left while it is being sent tells how it ended in a
  notice, and the same words within ten minutes are one ticket: the server knows it (`send_assistant_ticket`).
  Without a connection a ticket waits on the phone and goes later, once (`sendCardTicketOrQueue`, TG-334).
- Entry points, only when the assistant is available and never during a trip: Help, home (a button
  that disappears with an offer too), wallet, application under review, a rejected document, and **the header of the
  registration**. On 2026-12-23 there were 900 drivers with the registration unfinished, more than
  the 708 approved: they are the ones who need to know what is missing.
- `onboarding/pending` and the assistant give the same reason of a rejection: both read
  `get_my_driver_rejection_reason()` (00822).
- Pictures: WebP with transparency, one set per character, in the bundle. The characters move with
  the level of the phone (`useMotionLevel`): on a `basic` one only the pose changes.

## 5. Panel

- `/content/driver-faqs` (admin, operator, marketing; `help.write`): list, three languages side by
  side, publish or withdraw, "somebody else changed it" with what they saved, and the earlier texts
  with who wrote each one and "Volver a este texto", which fills the form. After a conflict, only what
  was changed here goes over what they saved.
- `/assistant` "Asistente" (admin, operator, marketing): month spend against the cap, questions
  answered, handed to a person, not useful, not known; list with filters and search; the
  conversation as the driver saw it, with the facts, the source, the functions used and the
  proposal. Read only.
- Settings: the four keys.

## 6. Texts

Checked against the code, not only against the guides. Corrections to #2014: paying a recharge by
card works only from outside Cuba (`region_unsupported`), so the answer sends whoever is abroad to
tricigo.com/recargar; a suspended account uses "Contactar soporte"; nothing repeats the "24
working hours" of `onboarding.pending_sla`, which nobody has verified.

Changed on 2026-12-23, after Eduardo approved the texts: the answer about the fare says the same
rules as the rider's one of #2050 (TG-36), which reached `master` that evening: the band of Cuba's
hour, the stops by their detour, the minimum of the airport and the wait up to a limit. They were
checked against production. `fareFaq.test.ts` ties the two.

## 7. Tests

- Rehearsals of both migrations, red without them, green applied twice, with negative checks of
  every lock: closed tables, grants, a stale revision, another driver's data, day limit at Havana
  midnight, idempotent question, review twice, retention, deleted account. And these two:
  - **An abandoned turn.** Begin and never finish; go past the lease; repeat the same
    `client_message_id` twice (`closed` both times), send another question (admitted), finish the
    first one late (nothing changes). One reservation counted, no second charge.
  - **The month cap with two different drivers** in two real sessions, with room for one
    reservation: one is admitted, the other gets `month_cap`, and the sum never passes the cap. The
    same rehearsal without the condition in the `UPDATE` has to fail.
- Edge Function, with a fake provider: no session 401; character that does not exist 400; message
  21; month cap; another account's conversation; action without confirmation; text that tries to
  manipulate it; function with invented arguments; provider down, slow or with rubbish; **switch
  off: the provider is not called**.
- **Whatever the model writes, a driver reads sentences of ours**: the sentences that the code review
  used to get through ("Mira, Estás aprobado.", "La devolución de tu saldo está asegurada."), in the
  three languages, as an id, next to good ids, as loose text and after reading the account.
- **The biggest question of each kind** (long history, emoji, repeated guides, endless arguments) stays
  under the size that was reserved.
- The 20 `account-*` fixtures of `scripts/qa/driver-assistant-cases.mjs` through `facts.ts`: each
  one gives the facts that its criterion asks for.
- Screens (`@tricigo/screen-test`): Help in three languages, withdrawn question, late answer,
  offline; La Piquera, greeting by status, answer, card that writes only when confirmed, limit,
  off, 200 % text, reduce motion; panel editor and conversations by role.
- `packages/utils`: headline order, characters, copy of the required documents in SQL.
- `scripts/qa/driver-assistant-run.mjs` runs the 90 cases through the same engine and fills the
  worksheet that master already scores. In this branch it runs only against the fake provider.
- The 90 conversations of `docs/qa/driver-assistant.md` are run once there is a key and
  permission to spend. No model is called in this branch (see "What the real model showed").

## 8. Order to release

1. 00800 and 00801 (each with Eduardo's approval). 2. Merge: panel and web. 3. Deploy
`driver-assistant`. 4. The app travels with 2.0.0. 5. Privacy text published. 6. Card in the account
of Scaleway, evaluation, key loaded by Eduardo as a secret, `test` mode. 7. `on`.

To go back: `driver_assistant_mode = off` turns it off at once; a question is withdrawn from the
panel.

## Risks

| Risk | What contains it |
| --- | --- |
| It invents a price, a deadline or a promise | it does not write: every sentence is published or in the code, and every figure is drawn from its field |
| It says something about the account that is not true | the sentences about the account are made from the fields read in this turn |
| It chooses a true sentence that does not answer | the driver can say "No me sirvió" and reach a person; the evaluation measures it before anybody sees it |
| Somebody makes it act | it has no function that writes; every card is confirmed in the app |
| It shows another person's data | session of the driver, no user parameter, no personal data of others in the tools |
| It costs too much | 20 a day, month cap with one admission for everybody, prices in code |
| A turn dies halfway | lease of 60 seconds, closed by the next question, reservation kept |
| It does not know too often | the panel lists those questions: each one is a published question that is missing |
| The provider closes the door | switch, no screen offers it while the provider does not answer, change of provider in one file |
| It sounds serious things as jokes | neutral tone rule, mood by code, evaluation of the 10 serious cases |

## Verification commands for the reviewer

From the root of the repository, with Node 22 or newer and no installed dependencies:

```sh
# the offline evaluation tools that this plan reuses
node --test --test-concurrency=1 scripts/qa/driver-assistant*.test.mjs
# today's driver Help shows the passenger questions, in the three languages
node --input-type=module -e "
import { readFileSync } from 'node:fs';
for (const l of ['es', 'en', 'pt']) {
  const { profile } = JSON.parse(readFileSync('packages/i18n/src/locales/' + l + '/common.json'));
  console.log(l, profile.faq_q1);
}"
grep -n "FAQ_KEYS" apps/driver/app/profile/help.tsx
# the pending screen reads a table that a driver cannot read
grep -n "admin_actions" apps/driver/app/onboarding/pending.tsx
grep -rn "CREATE POLICY.*aa_select" -A3 supabase/migrations/*.sql | tail -4
# what the design leans on
sed -n '/CREATE OR REPLACE FUNCTION public.get_my_offer_pause/,/^\$/p' supabase/migrations/00726_*.sql
grep -n "tg_support_tickets_client_guard\|tg_incident_reports_client_guard" supabase/migrations/00653_*.sql
grep -n "cuba_tz" supabase/migrations/00670_*.sql | head -5
# the guides that the assistant reads, in the three languages, and the check that keeps them current
for l in es en pt; do ls docs/help/conductor/*/*.$l.md | wc -l; done
node scripts/check-docs.mjs
# the cases that facts.ts has to answer
node scripts/qa/driver-assistant.mjs rubric | grep -c criteria
```

The live definitions of the functions and tables named here were read from production on
2026-12-23 (read only); the scaffolds of the two rehearsals will carry them with their md5.

## Plan review

Work id `tg38-piquera-plan`, Codex, areas access, schema, edge-functions and native.

**Round 1 (2026-12-23): BLOQUEADO**, two blockers and one reservation, all accepted.

- **B1, an abandoned turn blocked the driver forever.** Fixed with the lease, the states of
  `assistant_turns` and the rule of who can close a turn (section 2), and its rehearsal (section 7).
- **B2, a number typed by the driver, or taken from another field, passed the check of figures.**
  Fixed by taking the figures away from the model: section 3, "Facts", and the tests of answers
  that lie with real numbers.
- **R1, the lock per driver does not protect a cap that everybody shares.** Fixed with the
  conditional claim on the month row and a rehearsal with two different drivers.

**Round 2 (2026-12-23): FIX_CONFIRMADO** for B1 and B2. R1 and what follows did not get a new
opinion: the rehearsal of the cap and the code review cover them.

Added after round 1, outside the findings: the driver guides as a source, and the entry point in the
registration.

## Code review

Work id `tg38-piquera`, Codex, on the pull request.

**Round 1 (2026-12-23): BLOQUEADO**, three blockers and one reservation, all accepted.

- **F1 and F2, sentences that the check let through** ("Mira, Estás aprobado." with a rejected
  application; "La devolución de tu saldo está asegurada."). Fixed by taking the words away from the
  model, not by adding patterns: section 3, "The answer".
- **F3, a question could go over the size that was reserved** by asking for the same guide many times.
  Fixed with a limit on every request: section 3, "Money of a question".
- **R1, the screens offered the assistant without a key of the provider.** Fixed: section 3, "Nobody is
  offered an assistant that cannot answer".

**Round 2 (2026-12-23, on `91b139858`): FIX_CONFIRMADO.** The examples of F1, F2 and F3 fail on the
commit of the first round and pass on this one. R1 was fixed too, and that round did not look at it.

**A whole review of the branch as it goes to `master` (`tg38-piquera-v2`)** was asked for after it: the
answer had been redesigned since round 1, and three things changed after round 2. The size of a request
is measured once per call (it was once per reading: a reply without limit took 78 seconds in CI); an
answer about danger dials 106; what a sentence says is below is always below.

### What this review changed (2026-12-24, on the reviewers' computer)

Read whole before the round of Codex, with the screens rendered and the database rehearsed. Each fix has
its test, and each test fails without its fix.

| What was wrong | Now |
| --- | --- |
| "No recibes ofertas porque tu saldo no alcanza": the dispatch never looks at the balance. `accept_ride_v2` does, except in the trips that a company pays (00677) | three lists: what stops the offers, what gets in the way, what the driver chose |
| It said that nothing was in the way with «Solo mensajería», a maximum distance or long trips off | it names them |
| Requests of deliveries counted for who does not carry, and zero for who had no vehicle yet | the rule of `find_best_drivers`; no number when it is not known |
| A trip canceled by the system was "canceled by the team" | "Cancelado" |
| The smallest commission was rounded down, and accepting asks for it rounded up | rounded up |
| Who is registering, or suspended, was sent to Wallet, to go online or to their profile | not offered |
| "Si todavía no te aprobaron" got lost: the sentence under it was read by who is approved | it goes with it |
| "Me están asaltando", "they are following me" were not danger; without a network nobody in danger got the 106 | one detector for both, tested with 175 phrases, and the button in every state |
| A card left on its way said nothing, and the same words were a second ticket | a notice, and the same id |
| "Everything is in order" with a frozen wallet, a vehicle under review or no signal | what it is |
| An account locked by the provider (423) was still offered to everybody | `refused` |
| In the panel, "save mine" undid what the other person had changed | three-way |

**The review by Codex of all that (2026-12-24): BLOQUEADO**, eleven blockers, all of them true, and
four reservations. What changed:

| What it found | Now |
| --- | --- |
| F01 the reserve counted three characters for a token, so a turn could cost more than what was set aside | bytes, checked again before each call |
| F02 an answer of the model that was not text broke the turn after it was paid, and it was closed as free | what is not text names nothing, and a turn that breaks is counted whole |
| F03 the word that is asked after a refusal was paid outside the cap | `assistant_reserve`, the same admission as a question |
| F04 "me están golpeando" and other violence in progress did not show the police | more words in the three languages, and the number is always on the screen, whatever they write |
| F05 "te quedaron" left out the tip and what TriciGo pays for a discount | the rule of Ganancias, or nothing |
| F06 a refusal, or a month without money, kept offering new questions | status `off`: the app closes and what was said stays |
| F07 the assistant was offered when the month could not pay for a question | `get_my_assistant()` asks for room for one |
| F08 a check that began before a refusal opened the doors again when it came back | each refusal has a number, and only an answer undoes one |
| F09 who is registering or suspended was sent to screens that are closed for them | only the steps and the figures they can use reach the model and the answer |
| F10 a driver without a signal yet was told that no offers would come | the same rule as `find_best_drivers` |
| F11 closing the app and sending the same words again wrote them twice | the id comes from the words, and the server remembers which ones it has |
| R01 "too far" for a request that was inside the radius, because the distance shown is rounded | only when it is, whatever the rounding hides |
| R02 the other ways to ask a question (`alternates`) never reached the model | they do |
| R03 the ticket of an answer that did not help was recorded as what the answer offered | only the original offer is |
| R04 the questions left on the screen were not the ones that were admitted | one function for both |

**Second round (2026-12-24): FIX_NAO_CONFIRMADO.** Six confirmed (F02, F03, F04, F05, F07, F10), and a case of each of
the other five that could still be reproduced. They are fixed too, each with its test, and nobody has reviewed that:

| What was left | Now |
| --- | --- |
| F01 the size of a request did not count the name of the model nor the settings: some 130 bytes, one ten-thousandth of a dollar | the size of what is sent, all of it |
| F06 somebody in danger is answered also when the key is refused, and the app did not know that it was the last answer | `closed` in the answer, also when it is asked for again |
| F08 an empty answer counted as one, and of two checks at the same time the older one could open the doors | there has to be a message in it, and a check that is refused is one more refusal |
| F09 a published question can be edited, and "Abre la pantalla de recarga" named no screen of the list | of what the team writes, who is not approved reads what explains and the steps of the registration, nothing else (that was still a list of words: see below) |
| F11 with the disk of the phone broken, the same words went twice | nothing is kept on the phone |

Read again before a third review (2026-12-24), two of those five were still open:

- F08: `"message": null` counted as an answer, because `typeof null` is `'object'`.
- F09: with 31 sentences written for it, the list of words let 17 through ("En ganancias puedes ver…").
  No list knows what a text that changes without a deploy says, so the team says it: each question has
  a mark in the panel, "También para quien no está aprobado" (`support_faqs.before_approval`, 00800), and
  `assistant_begin_turn` only sends the marked ones to who is not. A new one is not. Of the twelve,
  eight are: approval, documents, notifications, topup, payment, pricing, vehicles and coverage. The
  words stay as a net under it, for the sentence of a marked question that sends to a closed screen.

And the first questions to the real model (10, 0.0104 USD): seven good, one wrong and two "no lo sé". In
those three nobody had written the answer. `evaluation.test.ts` now checks that each of the 60 questions
about rules has a sentence of ours to answer it with, and seventeen were missing.

**The third review (`tg38-piquera-v3`, 2026-12-24, on `685ad24a3`): BLOQUEADO**, eight blockers, all of them true,
and a reservation. Six are about sentences that said more than what is known:

| What it found | Now |
| --- | --- |
| F01 a gift received was "Regalo enviado", and a tip or a penalty "Ajuste": the ledger's type is not what the movement is | what the history of the wallet says (`_wallet_movement_kind`, 00778), its net and which way it went |
| F02 the last question that the month could pay left the field open for one that would be turned away | `closed` in that answer, worked out after giving back what it did not spend |
| F03 `{}`, `[]` or an empty text counted as the word that opens the doors after a refusal | a letter or a number that is not a thought; it is asked like a question and with room to answer |
| F04 after thirty tickets with the same words, a lost answer wrote the next one twice | the server decides what is the same, under a lock of the driver |
| F05 with the clock of the phone wrong, the same words within ten minutes were two, or two days were one | the server's clock |
| F06 "La tomó otro conductor" when the passenger had canceled (00753) | "Ya no estaba disponible" |
| F07 an offer that was taken back when they turned on «Solo mensajería» counted as received | it does not (00781), as in the acceptance rate |
| F08 "demasiado lejos para que te llegara": worked out from where the driver is now, not from where they were | how far it is from where they are now, and no cause |
| F09 (reservation) "ayer no estuviste en línea" on a day with offers | only without offers, and as what it is: there is no record |

Found while fixing them: an offer whose time was over was still "Esperando tu respuesta" until the cron wrote it down; a
zero of minutes online next to an offer of the same day is not shown; and 00801 refuses to be applied before 00726, 00745,
00778, 00781 or 00800, which it reads.

**Second round (2026-12-24, on `6b60ed34d`): FIX_NAO_CONFIRMADO.** Six of the eight confirmed (F01, F03, F05 to F08), and in the
other two a case that needs two lost answers in a row. Both are fixed, with their tests, and nobody has reviewed that:

| What was left | Now |
| --- | --- |
| F02 a question that was paid and failed, whose first word of the database was lost, with no money left: "try again" | a turn that already ended says `closed` too, when it is finished again and when it is asked again |
| F04 a second card that found the first one by its words forgot it: trying again when the ten minutes were over wrote another | each card keeps the one it ended up in (`assistant_sent_cards`, only its driver reads and adds) |

Before asking for the fourth review, everything else that is written was read again for the same kind of case, an answer that is
lost, and the branch was joined with master (`1776e0ec6`):

- Asking for the review of the application twice in ten minutes, because the first answer was lost, is the same request.
- An answer whose first and second "it was stored" were lost: the app asks again with the same id, and is not charged for another.
- A question of Help that was saved and whose answer was lost: Save again finds it done, and does not say that somebody else changed it.
- A card that failed does not say that it was not sent, because nobody knows.
- master hides the documents of a vehicle that was deleted: the card of the assistant goes next to the first rejected one that shows.

**New or changed sentences, for Eduardo to approve** (Spanish; the other two languages are next to them):

- A card that failed, before the fourth review: "No pudimos confirmar que llegó. Revisa la conexión y prueba otra vez: no se envía
  dos veces." (it said "No se envió…").
- `facts.ts`, after the third review:
  - The last request: "A unos 62 km de donde estás ahora" and "El último pedido quedaba lejos de donde estás ahora."
  - "No hay registro de que ayer estuvieras en línea." and, as its figure, "Ayer, en línea: Sin registro".
  - An offer that ended without them: "Ya no estaba disponible".
  - The names of the movements, those of the history of the wallet: "Regalo revertido", "Propina recibida", "Propina
    enviada", "Transferencia recibida", "Transferencia enviada", "Penalización por cancelación", "Pago de viaje".

- `phrases.ts`, of the second pass (approved by Eduardo on 2026-12-25, with the two of "What the real model showed"):
  - "Esa parte de la app se abre cuando tu cuenta esté aprobada."
  - "Las ofertas llegan solo mientras estás en línea."
  - "Mientras estás en línea, el mapa de la pantalla de inicio marca las zonas cercanas con más demanda,
    cuando las hay."
  - "Un viaje puede pagarse una parte en efectivo y otra en TriciCoin: al terminar, la app te dice cuánto
    cobrar en efectivo."
  - "No tienes que estar mirando la app: si estás en línea y permitiste los avisos, la oferta te llega al
    teléfono."
  - "Cada pedido se ofrece primero a los conductores que están más cerca de la recogida."
  - "Si no respondes a tiempo, la oferta vence y puede tomarla otro conductor."
  - "El saldo TriciCoin no se puede retirar en efectivo."
  - "Si hay un bono por la aprobación, aparece en tu saldo TriciCoin cuando aprueban tu cuenta."
  - "El código de referido sirve para invitar a otro conductor, no para calificarlo."
  - "Cuando aprueben tu cuenta te llega un aviso al teléfono, si los permitiste, y al abrir la app ya puedes
    conectarte."
  - "Cierra la app por completo y ábrela otra vez con internet: así se actualiza."
  - "La revisión no se paga, y nadie puede adelantarla a cambio de dinero."
  - "Una bicimoto se registra como moto."
  - "Si un aviso llega sin sonido, revisa en el teléfono el volumen, el modo silencio y el sonido de los avisos
    de TriciGo Conductor."
  - "El ahorro de batería puede retrasar o cortar los avisos: quítale las restricciones a TriciGo Conductor en
    los ajustes del teléfono."
  - "En los ajustes del teléfono, en TriciGo Conductor, se ve si permitiste los avisos. Sin ese permiso no
    llegan ni suenan."
- The safety text for who is not approved: "Si hay peligro, pide ayuda de inmediato. Si conduces, detente en
  un lugar seguro antes de usar el teléfono." and "En Cuba, marca 106 para la policía, 104 para una ambulancia
  o 105 para los bomberos."
- Always on the screen, in small letters: "¿Hay peligro? Llama al 106".
- In the panel, the mark of a question: "También para quien no está aprobado" · "El asistente se la lee a
  quien se está registrando o está suspendido, que no puede abrir Perfil, Ayuda ni Billetera. Márcala si lo
  que explica también le sirve."

- `phrases.ts`, of the first pass: "Si crees que te cobraron de más, una persona del equipo revisa el movimiento y decide si
  corresponde una devolución." (approved on 2026-12-25) · for who is not approved, "Si hay peligro, llama a la policía al 106."
- `facts.ts`: "Tu saldo no alcanza para la comisión de ningún viaje: solo puedes aceptar los que paga una
  empresa." (without the second half for who is not approved) · "La app no manda señal desde hace unos
  minutos: las ofertas pueden no llegarte." · "Tienes activado «Solo mensajería»: te llegan envíos y no
  viajes de pasajeros." · "En Configuración limitaste la distancia máxima: no te llegan pedidos con la
  recogida más lejos." · "En Configuración apagaste «Aceptar viajes largos»: esos no te llegan." · "Tu
  vehículo fue rechazado: corrige lo que dice el motivo." · and as reasons, "tu ubicación está fuera de
  Cuba" and "tu cuenta la tiene que revisar el equipo".
- Greeting: "Tu vehículo está en revisión. Cuando lo aprueben te podrás conectar." · "El equipo congeló tu
  billetera, y solo una persona del equipo puede revisarlo." · "Las notificaciones están apagadas en tu
  teléfono: puede llegar una oferta sin que te enteres."
- Danger, in the app: "Lo primero es que te pongas a salvo. Si hay peligro, llama a la policía al 106."
- The privacy text, three things that it did not name (`docs/privacy/driver-assistant.md`, added on 2026-12-26).

### Two computers, one branch (2026-12-26)

What this review changed was in a branch of the reviewers' computer, and the pull request had moved on
without it: `master` had brought the queue of the phones (TG-334), the movement level (TG-457) and the reason
of a rejection (00822), and two findings of a review of the pull request had been fixed on their own (a
confirmed card was replaced by another; the questions of Help stayed in the language they were opened in).
Both are in one branch now. Where they did the same thing in two ways:

| What | How it is |
| --- | --- |
| A ticket of a card | it goes through the queue of the phone, and the queue calls `send_assistant_ticket`: without a connection it waits, and the same words from another card are still one |
| A card that the driver confirmed | it stays until the server refuses it or the driver leaves it aside. What they had written stays too when an open card gives way to a ticket |
| The provider | `refused`, its number and the word paid from the cap; and that word is asked for whenever the doors are closed, not only after a refusal |
| The reason of a rejection | `get_my_driver_rejection_reason()`; 00801 refuses to be applied before 00822 too |
| The amounts of a trip | neither knew the rule that `master` brought the day before (TG-102): they are in the currency of that trip. The greeting said that a trip paid in cash left TriciCoin |
| The button on the home | the home of `master` measures its sheet since TG-110: the button is placed with the others of the map (`homeAssistantBottom`), and is not drawn where it would touch the header or the banner of the zones with demand |

In the afternoon `master` brought 29 more commits, and four of them touched this:

| In `master` | Here |
| --- | --- |
| The Mapbox logo and its "i" sit on the left edge, over the sheet, and follow it while it moves (TG-8) | the button follows it too, over the logo. It reads the place of the sheet from the same store (`useHomeMapCovers`), so the home is not drawn again with each movement |
| A trip of several people is offered only to a vehicle with seats for them, and a parcel to one that carries it (00861) | `_assistant_trips` counts the requests around with the same rule, `_chosen_vehicle_carries`. 00801 refuses to be applied before 00861 |
| Nobody is suspended for a negative balance any more (00833), and the home says "Escribir a soporte" | the guide about going online said "Recargar TriciCoin". It names the button that is there |
| One back button and one margin for every screen (TG-104), and the title of the panel's pages | the screens of the assistant and its two pages of the panel have them |

### What the real model showed (2026-12-25)

On the reviewers' computer, Mistral Small 3.2 was asked 100 questions of drivers, first free to write and then with a
function always required. The runbook has the figures. What code could fix is in this branch too, without the
passenger assistant it was written next to:

- A call that brings sentences is the answer, also with its name empty or wrong. A name that Scaleway would refuse
  never goes back to it, and neither do words and calls in the same message.
- It always has to call a function (`tool_choice: required`), and says in a few words what is asked before it chooses
  (`pide`, which nobody reads). A reading named among the sentences is a request for it. When it writes its own words
  it is asked the same again: told that they are not used, it gave up.
- The screen that was asked for opens although it chose no sentence, and "I want to report a problem of my last trip"
  brings its button.
- "I don't know" and the offer of a person are said once. A hello does not open an answer. Who only got "I understand"
  is asked what happened.
- In danger, both sentences go first also when it is the model who sees it, and nothing about claims, screens or what
  the assistant does not do.
- The guide about the assistant itself is only for who asks about it: it was the answer to a promotion and to the next
  province.
- After a 429 it waits two seconds before asking again, and a turn goes on when the driver leaves: one that is not
  closed keeps the money that was reserved for it.
- Two sentences: "Si acabas de pagar una recarga, espera unos minutos y mira los movimientos. Si ya pasó más tiempo,
  no vuelvas a pagar: una persona del equipo la busca." and "El saldo TriciCoin sirve para pagar la comisión de tus
  viajes, también de los que cobras en efectivo."

An independent read of the joined code, on 2026-12-26, found what those rules had left open:

- A reading named next to an opening, to "I don't know" or to a screen was not made, and that was all that the driver
  read. It is made first, unless one of the sentences already answers.
- An opening next to an id that does not exist was taken as an answer. It gets the correction, like any other id.
- The button to report brought the last trip, whatever the answer was about ("two days online and no offers"). It comes
  only when the answer is about a trip, with that one, and not to who was reported ("un pasajero me reportó").
- "Se resuelve recargando" could go next to "no vuelvas a pagar". Who has already paid is not told how to pay, by any
  sentence.

**Not fixed, because they need a phone:** whether the keyboard of an iPhone covers the field of a card,
whether TalkBack reads an answer twice, and the title at 360 px. In the panel, a link of the menu still
leaves the form without asking.
