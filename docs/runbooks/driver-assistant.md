# The driver assistant, La Piquera (TG-38)

Four automatic characters (Pancho, Yani, Rafa and Mariela) that answer drivers inside the app. The
plan with every decision: `docs/superpowers/plans/2026-12-23-tg38-la-piquera.md`.

| Piece | Where |
| --- | --- |
| Screen, greeting, cards | `apps/driver/src/components/assistant/`, routes `/assistant` and `/onboarding/assistant` |
| The answer | Edge Function `driver-assistant` (session of the driver, `verify_jwt = true`) |
| The account, limits, storage | `00801_driver_assistant.sql` |
| Questions of Help, also its official text | `support_faqs` (00800), edited in the panel: Contenido → Preguntas de Ayuda |
| Guides it can read | `docs/help/conductor/`, copied to `guides.ts` by `scripts/assistant/guides.mjs` |
| What was asked and answered | panel: Operación → Asistente (admin, operator, marketing) |

## How it answers

The model never writes a figure. It reads the account through four functions that take the driver
from the session, and then says which facts to show, which official text to quote and which action
to offer. The code draws the figures with their label and `check.ts` refuses a sentence with a
figure, a deadline, a link, a promise (money back, an approval, "voy a avisar"), a claim that the
account contradicts, a way to charge outside the app, "soy una persona" or another language. The model gets one
correction; after that a fixed sentence goes out with the facts and a ticket. The panel counts those
as "Respuesta fija".

It is given the published questions in the order of the panel, up to 18,000 characters: some fifty
like the first twelve. Any after that are only in Help, so the ones that matter go first.

Nothing it offers is done by itself: a ticket, a review request or a report is written by the app
with the driver's session, after they tap Confirm. Trying again after a lost connection does not write
it twice. Whoever asks for a review is not approved yet and cannot open that ticket in the app: decide
in their page, or write to them on WhatsApp.

## Before turning it on

1. **Provider.** Account of the Romanian company at Scaleway, and their written confirmation that the
   service can be used for drivers in Cuba. Without it the assistant stays off.
2. **Key.** An API key limited to Generative APIs. Eduardo loads it as the secret `SCALEWAY_API_KEY`
   of the Edge Functions. It is never pasted in a chat, a ticket or a file.
3. **Migrations** 00800 and 00801, with their rehearsals (`supabase/tests/00800`, `00801`).
4. **Function.** `npx supabase@2.122.0 functions deploy driver-assistant --project-ref lqaufszburqvlslpcuac --use-api`
   from an LF export of master (see CLAUDE.md, "La exportación LF"). Files: the eight of the folder,
   `_shared/service-key.ts` and `_shared/cuba-time.ts`.
5. **App.** It goes with 2.0.0.
6. **Privacy.** The paragraph of `docs/privacy/driver-assistant.md`, approved and published in the
   privacy policy (panel: Contenido).
7. **Evaluation.** The 90 questions with the real model (`docs/qa/driver-assistant.md`), with an
   approved amount. A person grades them.
8. `driver_assistant_mode = test` (panel: Ajustes → Configuración de plataforma, super admin): only test accounts see it.
   Then `on`.

## Settings

| Key | Default | What it does |
| --- | --- | --- |
| `driver_assistant_mode` | `off` | `off`, `test` (only `users.is_test`) or `on`. `off` closes it at once |
| `driver_assistant_daily_limit` | 20 | questions per driver and Havana day |
| `driver_assistant_monthly_usd` | 30 | cap of the calendar month; each question reserves its worst case before it is asked |
| `driver_assistant_model` | `mistral-small-3.2-24b-instruct-2506` | one of the models of `provider.ts` |

A question costs about 0.001 to 0.002 USD with the default model, so 30 USD are some 15,000 questions.
When the cap is reached the team gets one mail that month (`business_notification_email`, label
`assistant-cap-alert`), and the assistant answers nobody until the next month or a higher cap.

## When something is wrong

| What is seen | What to look at |
| --- | --- |
| Nobody sees it | `driver_assistant_mode`; month cap reached; the driver is not a driver or is blocked |
| "No pude contestar ahora" to everybody | logs of `driver-assistant`; secret `SCALEWAY_API_KEY`; status of Scaleway; a model that is not in `provider.ts` gives `unknown_model` |
| Many "Respuesta fija" | panel, that filter: usually a question without official text. Write it in Preguntas de Ayuda |
| It says something wrong about a rule | the official text is wrong: fix it in the panel, it works at once. If it is a guide, fix `docs/help/conductor/`, run `scripts/assistant/guides.mjs` and deploy the function |
| It costs too much | lower the monthly cap or the daily limit |

```sql
-- the last day, by result
SELECT state, outcome, count(*), round(sum(cost_micro_usd) / 1e6, 4) AS usd
FROM assistant_turns WHERE started_at > now() - interval '1 day' GROUP BY 1, 2 ORDER BY 3 DESC;
-- this month against the cap
SELECT month, micro_usd / 1e6 AS usd FROM assistant_spend ORDER BY month DESC LIMIT 3;
```

## Data

The text of a conversation is kept for 90 days (`prune-assistant-conversations`, every night) and is
deleted with the account. The provider receives the question, the last turns, the published texts and
the facts of the account that the answer needs: no name, phone, address, plate or document photo. A
rejection reason goes as the team wrote it, so personal data does not belong in a reason.

## Changing the pictures

The driver's pictures are in `apps/driver/assets/assistant/`. They are plasticine figures made with
ChatGPT's image model for TriciGo, without real brands or people. A new set needs the same names and
the same framing: the mouths and the eyes are painted over `*-habla.webp` at the places written in
`looks.ts`.
