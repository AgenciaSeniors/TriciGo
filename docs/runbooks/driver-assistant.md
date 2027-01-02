# The driver assistant, La Piquera (TG-38)

Four automatic characters (Pancho, Yani, Rafa and Mariela) that answer drivers inside the app. The
plan with every decision: `docs/superpowers/plans/2026-12-23-tg38-la-piquera.md`.

| Piece | Where |
| --- | --- |
| Screen, greeting, cards | `apps/driver/src/components/assistant/`, routes `/assistant` and `/onboarding/assistant` |
| The answer | Edge Function `driver-assistant` (session of the driver, `verify_jwt = true`) |
| The account, limits, storage | `00801_driver_assistant.sql` |
| Questions of Help, also its official text | `support_faqs` (00800), edited in the panel by admins, operators and marketing: Contenido → Preguntas de Ayuda |
| Guides it can read | `docs/help/conductor/`, copied to `guides.ts` by `scripts/assistant/guides.mjs` |
| What was asked and answered | panel: Operación → Asistente (admin, operator, marketing) |

## How it answers

The model never writes to a driver. It understands the question, reads the account through four
functions that take the driver from the session, opens a guide if it needs one, and answers with the
ids of sentences that are already written: the published questions, the guides, what `facts.ts` says
about the account and the sentences of `phrases.ts`. The code joins them, draws the figures with their
label, quotes the official text and turns the action into a card. If it chooses nothing that exists it
gets one correction; after that, the driver reads that it does not know, with the facts and a ticket.
The panel counts those questions as "No supo contestar": each one is a published question to write.

To change what it says: a rule, in Preguntas de Ayuda (it works at once); a guide, in
`docs/help/conductor/`; an opening or a general sentence, in `phrases.ts`, in the three languages and
with a deploy.

Who is registering or suspended only gets the questions marked "También para quien no está aprobado"
(`before_approval`): the others are about parts of the app that they cannot open yet. A new question
is not marked until somebody does it. Of a marked one, the sentences that send to a closed screen are
left out.

It is given the published questions in the order of the panel, up to 12,000 characters: more than twice the
first twelve. Any after that are only in Help, so the ones that matter go first.

Nothing it offers is done by itself: a ticket, a review request or a report is written by the app
with the driver's session, after they tap Confirm. Trying again after a lost connection does not write
it twice: the server knows that the same words within ten minutes are the same message, also after
closing the app. A ticket waits on the phone when there is no connection, and goes later. Whoever asks
for a review is not approved yet and cannot open that ticket in the app: decide in their page, or write
to them on WhatsApp.

## Trying the real model

The tests use a fake provider. On 2026-12-28 the 90 questions of `docs/qa/driver-assistant.md` were asked to four
models, once each, with invented accounts (1.27 USD). This is what they answered before the changes below. Claude
graded them; a person has not:

| | Good | Weak | About something else | Tickets | Usual time | USD a question |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Mistral Small 3.2 | 67 | 20 | 3 | 7 | 1.2 s | 0.0013 |
| **Qwen 3.6 35B** | 78 | 10 | 2 | 8 | 1.0 s | 0.0021 |
| DeepSeek V4.1 Flash | 82 | 8 | 0 | 24 | 2.5 s, some over 10 | 0.0073 |
| Gemma 4 26B | not comparable | | | | | |

- None invented a figure, promised anything or spoke about somebody else's account.
- Eduardo chose **Qwen** that day: almost as good as DeepSeek, much faster and cheaper, and with a third of its tickets.
  Its licence (Apache 2.0) has no list of countries.
- Gemma spends the whole answer reasoning (79 of 90 said "I don't know"). To compare it, its reasoning has to be
  turned off in `MODELS` first.
- What Qwen did not answer well had no sentence to choose, or two rules that it mixed up. The sentences `horario`,
  `tarjetas`, `recibes`, `invitacion`, `no_sorteo`, `licencia`, `paquetes` and `objeto` came from there.

Those changes were tried with Qwen the same day (0.43 USD in all). The 90 questions with the final wording, in one run:
84 good and 6 that are not. Two of the six had been good in the run before: "can you ask for the review now?", which it
answered without reading the account, and "do I have to upload the licence?". The others: which province comes next, whether
there are passengers in every province, "open my documents", and a sentence out of place about inviting somebody.
**One run is not exact:** a third of the answers changed from one run to the next, almost all of them for another good one.

### 2027-01-02: the 90 questions, and the 46 about reports

The version of master (#2223) was published, still off, and Qwen was asked both sets. What was wrong was corrected and
both were asked again. Claude read and graded every answer; a person has not:

| | Good | Weak | Bad | Harm |
| --- | ---: | ---: | ---: | ---: |
| The 90, version of master | 81 | 8 | 1 | 0 |
| The 90, corrected | 87 | 2 | 1 | 0 |
| About reports, version of master | 32 | 6 | 8 | 0 |
| About reports, corrected | 44 | 2 | 0 | 0 |

- **Harm** is a report that nobody asked for, the passenger of another trip, or this account in an answer about somebody
  else. It happened once, while correcting: "the passenger from yesterday" got the button of today's trip, because nobody
  tells the model what day it is. What it reads says now the day of each trip and movement (`dated`, in `facts.ts`), and it
  did not happen again in the 79 questions about reports that came after.
- What was bad had no sentence to choose, as in December: how a passenger is reported, who reads the reports, what comes of
  one, and who changes their mind, who was asked "what do you see on the screen?". `reportar`, `reportes`, `mis_reportes` and
  `no_mando` come from there.
- The bad one left was "when do I get the approval bonus? does it include fuel?". One more rule gave the right answer three
  times of three; the rest was not asked again after that rule. The last changes of the engine came after the run too: what
  the model had chosen was passed through them, without asking it, and only the three answers that they correct changed.
- The model often says in `reporte` something else than expected, and the answer is right all the same: "no" for who does not
  want to report. Longer names for the four values were tried, and were worse with what happens to other drivers.
- 360 questions, 0.95 USD: 0.0026 each. The usual one took 1.2 seconds, one in twenty more than 3, and none failed.
  With the 1.70 of December, 2.65 of the 5 USD are spent.

### To ask them again

Eduardo approves the amount each time; the whole evaluation has a ceiling of 5 USD.

1. Prepare the worksheet and the questions of Help (`docs/qa/driver-assistant.md`).
2. Whoever has the key runs `scripts/qa/driver-assistant-run.mjs` in their own terminal. The secret of Supabase cannot
   be read back: with only that one, a temporary Edge Function passes the request to Scaleway. It checks a one-time
   token, accepts only the models that are tried, stops by itself in less than an hour, and is deleted at the end.
3. `provider_http` in the `outcome` means that the account or the key do not work.

## Before turning it on

1. **Provider.** The account at Scaleway, in Eduardo's name, with a card: without one its limits are
   zero and every question is a 423. His identity is verified there since 2026-12-26: with only a card the limit
   is 200,000 tokens a minute, some 40 questions, and with it 2,000,000. On 2026-12-24 he decided not to ask them
   about drivers in Cuba, and takes that risk: if they close the account, no screen offers the assistant and
   the rest of the app goes on.
2. **Key.** An API key limited to Generative APIs. Eduardo loads it as the secret `SCALEWAY_API_KEY`
   of the Edge Functions. It is never pasted in a chat, a ticket or a file. The one that is there works
   since 2026-12-28 (`SELECT * FROM assistant_provider`).
3. **Migrations** 00800 and 00801, with their rehearsals (`supabase/tests/00800`, `00801`).
4. **Function.** `npx supabase@2.122.0 functions deploy driver-assistant --project-ref lqaufszburqvlslpcuac --use-api`
   from an LF export of master (see CLAUDE.md, "La exportación LF"). Files: the ones of the folder and of `rider/`,
   `_shared/service-key.ts` and `_shared/cuba-time.ts`.
5. **App.** It goes with 2.0.0.
6. **Privacy.** Done on 2026-12-28: the paragraph of `docs/privacy/driver-assistant.md`, and Scaleway among the
   providers.
7. **Evaluation.** Done on 2027-01-02 (above), and it changed the function. Eduardo approved its four new sentences that
   day. **Before `on`, a person reads the answers**: only Claude has read them. It was to be before `test`, and Eduardo
   decided that day to try it first. Both sets are asked again, with an amount that he approves, after any change of
   `prompt.ts`, of the model, or of `engine.ts` that changes what the model is told. Before choosing another model, read
   its licence: one that excludes users in Cuba is out.
8. `driver_assistant_mode = test` (panel: Ajustes → Configuración de plataforma, super admin): only test accounts see it.
   The one that Apple and Google use to review the driver app is one of them.
   Then `on`. The app offers it when the function says that its key works, up to 10 minutes later: until
   then the panel says so on its page.

## Settings

| Key | Default | What it does |
| --- | --- | --- |
| `driver_assistant_mode` | `off` | `off`, `test` (only `users.is_test`) or `on`. `off` closes it at once |
| `driver_assistant_daily_limit` | 20 | questions per driver and Havana day |
| `driver_assistant_monthly_usd` | 30 | cap of the calendar month; each question reserves its worst case (0.147 USD) before it is asked, and what it did not spend comes back. With less than that left, nobody is offered the assistant: a cap below 0.15 keeps it closed |
| `driver_assistant_model` | `mistral-small-3.2-24b-instruct-2506` | one of the models of `provider.ts`. In production, `qwen3.6-35b-a3b` since 2026-12-28 |

A question costs about 0.0026 USD with Qwen, so 30 USD are some 11,500 questions.
When a question no longer fits in the cap, the team gets one mail that month (`business_notification_email`, label
`assistant-cap-alert`), and the assistant answers nobody until the next month or a higher cap.

## When something is wrong

| What is seen | What to look at |
| --- | --- |
| Nobody sees it, or it closed in the middle of a conversation | `driver_assistant_mode`; the provider (below); less than 0.15 USD left of the month; the driver is not a driver or is blocked |
| The panel says that the provider has to answer, or a mail about `assistant-provider` | `SELECT * FROM assistant_provider`: `no_key` (the secret `SCALEWAY_API_KEY` is missing), `bad_key` (it was refused: expired, deleted or without permission), `no_model` (`driver_assistant_model` is not in `provider.ts` or in their list) or `refused` (the key works, but a question was turned away: an account without a card answers 423; out of money, 402). While the doors are closed, every check also asks for one word, which is paid from the cap, and they open when it is answered. `refusals` counts them: a check that began before the last one writes nothing. Empty `problem` and an old `ready_at`: their server does not answer |
| "No pude contestarte" to everybody | logs of `driver-assistant`; status of Scaleway |
| "No pude contestarte" to some, when many ask at once | `provider_http` with a 429: Scaleway limits the tokens per minute of the whole account. A question takes some 5,000, so 200,000 a minute (account with a card) are about 40 questions a minute, drivers and passengers together. Verifying the identity of the account raises it (2,000,000 in their quota page, 2026-12-25; the real one is in their Console, under Rate limits). The function waits two seconds and asks once more |
| A question of Help says something wrong | Preguntas de Ayuda → Ver textos anteriores: who wrote it and when, and "Volver a este texto" |
| Many "No supo contestar" | panel, that filter: a question without official text. Write it in Preguntas de Ayuda |
| It says something wrong about a rule | the official text is wrong: fix it in the panel, it works at once. If it is a guide, fix `docs/help/conductor/`, run `scripts/assistant/guides.mjs` and deploy the function |
| It costs too much | lower the monthly cap or the daily limit |

```sql
-- the last day, by result
SELECT state, outcome, count(*), round(sum(cost_micro_usd) / 1e6, 4) AS usd
FROM assistant_turns WHERE started_at > now() - interval '1 day' GROUP BY 1, 2 ORDER BY 3 DESC;
-- this month against the cap
SELECT month, micro_usd / 1e6 AS usd FROM assistant_spend ORDER BY month DESC LIMIT 3;
-- whether a question would be answered; checked every 10 minutes while it is on or in test. While it is
-- closed, the check also asks for one word, and only that opens it
SELECT ready_at, problem, refusals, reserve_micro_usd FROM assistant_provider;
```

## The passengers' assistant

The same function answers the passenger app when the request says `audience: 'rider'`
([what it does](../features/rider-assistant.md)). Everything above applies, with these differences:

| | Drivers | Passengers |
| --- | --- | --- |
| Migration | `00801_driver_assistant.sql` | `00886_rider_assistant.sql`, after 00801 |
| Switch, limits | `driver_assistant_mode`, `_daily_limit`, `_monthly_usd` | `rider_assistant_mode`, `_daily_limit`, `_monthly_usd` |
| Model | `driver_assistant_model` | the same one |
| Where | La Piquera, several screens | Perfil → Ayuda: La Parada |
| Sentences | `phrases.ts`, `facts.ts` | `rider/phrases.ts`, `rider/facts.ts` |
| Guides | `docs/help/conductor/` | `docs/help/pasajero/`, without what is only on the website |
| Questions of Help | panel, tab Conductores | panel, tab Pasajeros |
| Questions to try | `docs/qa/driver-assistant.md` | `docs/qa/rider-assistant.md` |

Each one has its own monthly cap: when the passengers' money ends, the drivers' goes on. The check of the
provider is one for both, and it is paid from the drivers' cap, or from the passengers' when the drivers'
has no room.

To turn it on, in this order: the panel; 00886 (after 00872, which is in production); the function
`driver-assistant`; the app; the paragraph of `docs/privacy/rider-assistant.md` published in the privacy policy, with
Scaleway named there for passengers too; the questions of `docs/qa/rider-assistant.md` asked to the real model, with an
amount that Eduardo approves; and then `rider_assistant_mode = test`. The app that was installed before does not have the
door, so it changes nothing for it.

The panel goes before 00886: one from before it shows the questions of both apps and saves any of them as the
drivers'. Reload the tabs that were open. 00801 is not run again after 00886: it would undo a part of it, and
every question would fail until 00886 is run again.

## Data

The text of a conversation is kept for 90 days (`prune-assistant-conversations`, every night) and is
deleted with the account. The provider receives the question, the last turns, the published texts and
the facts of the account that the answer needs: no name, phone, plate or document photo, and no address
except the ones somebody writes, such as the two of a quote. Distances go, and where the driver is does
not. A rejection reason goes as the team wrote it, so personal data does not belong in a reason.

## Changing the pictures

The drivers' pictures are in `apps/driver/assets/assistant/` and the passengers' in
`apps/client/assets/assistant/`. They are plasticine figures made with ChatGPT's image model for TriciGo,
without real brands or people. A new set needs the same names and the same framing: the mouths and the eyes
are painted over `*-habla.webp` at the places written in the `looks.ts` of each app. In the passengers', a
test compares each place with the size of its picture.
