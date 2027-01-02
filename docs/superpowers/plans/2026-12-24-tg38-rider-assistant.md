# The passenger assistant: implementation plan (TG-38)

**Goal:** a passenger asks in Perfil → Ayuda and gets an answer about the app, their trips and their balance, and the price of a trip.

**Architecture:** the engine of La Piquera is opened up: what depends on the app goes in a pack (`driver`, `rider`). One Edge Function, one key, one provider check. The database functions take an audience, `driver` when nobody says it, so what is there today keeps working unchanged. Quotes are priced on the phone by `getLocalFareEstimate`.

**Tech stack:** Deno Edge Function, Postgres 17, Expo / React Native, vitest, `@tricigo/screen-test`.

**Spec:** `docs/superpowers/specs/2026-12-24-tg38-rider-assistant-design.md`

## Global constraints

- The model never writes to the passenger: it chooses sentences of ours by id, and code draws every figure.
- Every sentence in es, en and pt. Tuteo, no voseo. The currency is called TriciCoin.
- `driver` behaves exactly as before: its tests pass without being edited, except for imports.
- The person is `auth.uid()`: no function that a client can call takes a user.
- Born off: `rider_assistant_mode` = `off`. Limits: 20 answered questions a day, 30 USD a month, counted apart from the drivers'.
- No address, name, phone, coordinate or driver goes to the provider.
- Local only: nothing is pushed, applied or deployed.

## Review focus (what the tasks' own tests would not think of)

- A driver who also uses the passenger app: each app shows its own conversation, limit and balance (task 1, T-both).
- A driver mid-question in one app who asks in the other: `busy`, and neither loses its money (task 1).
- A trip booked for another person (`requester_rides_along = false`) next to one's own: both are in progress (task 1).
- A cancelled trip whose reason was typed by the team: the text never reaches the passenger or the provider (tasks 1 and 3).
- An account with no trips and no wallet row (task 3).

---

### Task 1: the database — `supabase/migrations/00886_rider_assistant.sql`

Files: the migration; `supabase/tests/00886/{run.sh,scaffold.sql,tests.sql}`. The scaffold is the one of 00801 plus what riders read (`rides` columns, `customer_cash`); 00800 and 00801 are applied on top of it.

The functions of today keep their name and arguments and mean the drivers' app: no overload is ambiguous,
nothing is dropped, and **the tests of 00801 run unedited on top of 00886**. Next to them, the same with
the audience as a required argument:

- `_assistant_mode(text)`, `_assistant_cap_micro_usd(text)`, `_assistant_daily_limit(text)`, `_assistant_fits(bigint, text)`, `_assistant_open(text)`, `_assistant_left(uuid, text)`, `_assistant_access(uuid, text)` (for `rider`: `ok`, `off` or `not_rider`), `_assistant_cap_mail(date, text)`, `assistant_reserve(bigint, text)`, `assistant_begin_turn(…7 arguments, p_audience text)`.
- `assistant_finish_turn` (same arguments): gives the money back to the audience of the turn.
- `_assistant_conversation(uuid, text)` → the last conversation of the last 12 hours in that app, or NULL. `get_my_assistant` uses it.
- `get_my_rider_assistant(p_with_facts boolean DEFAULT false)` → `{available, reason, limit, remaining}` and, with facts, `{firstName, conversation}`.
- `assistant_my_rides()` → `{active: [ride], scheduled: [ride] (3), finished: [ride] (5)}`; a ride is `{id, at, vehicle, delivery, forOther, status, amount, charge: charged|estimated|not_charged|cancellation_fee, payment, canceledBy: you|driver|team|system|null, reason: code|null}`.
- `assistant_my_wallet()` → `{balanceTriciCoin, frozen, movements: [{kind, amountTriciCoin, at}] (10)}`.
- `send_rider_assistant_ticket(p_id uuid, p_category text, p_subject text, p_text text, p_ride_id uuid DEFAULT NULL) → uuid`. SECURITY INVOKER, same rules as `send_assistant_ticket`.
- `admin_assistant_conversations_of(p_audience, p_filter, p_search, p_limit, p_offset)` with one more column, `user_id`; `admin_assistant_stats(p_audience, p_days)`.
- `check_assistant_provider()`: runs when either app is on.
- `support_faqs` takes the audience `rider`, with ten questions; `admin_save_support_faq` accepts it.
- `assistant_conversations.audience`, `assistant_turns.audience`, `assistant_spend (month, audience)`.

It refuses to run over bodies it does not know (md5 of the ones of 00801 and 00800, or its own).

Tests: T-access (no session, blocked, driver as rider, off/test/on), T-limits (the day and the month of each app apart; the sum of a race), T-both, T-rides (each state, whose cancellation, a typed reason gives `reason: null` and `canceledBy: team`, a guest's trip, a scheduled one waiting, another person's trips never), T-wallet (the driver's `tricicoin` does not show up; the movements are named as the wallet does), T-ticket (own trip, somebody else's trip refused, twice the same is one), T-panel, T-grants (who can call what). RED: `run.sh none`.

### Task 2: the pack — the engine without a word about drivers

Files: create `supabase/functions/driver-assistant/pack.ts` (the interface) and `driver.ts` (the pack of today); modify `engine.ts`, `prompt.ts`, `types.ts`.

```ts
export interface Pack {
  audience: Audience;                                    // 'driver' | 'rider'
  openings: Record<string, (character: Character) => Text>;
  phrases: Record<string, { text: Text; outside?: Text } & Needs>;
  guides: readonly Guide[];
  safetyGuide: string;                                   // its id
  danger(question: string): boolean;
  tools: readonly object[];
  accountTools: readonly string[];
  read(tool: string, data: unknown, locale: Locale, approved: boolean): Reading | null;
  prompt(input: PromptInput): string;
  action(name: unknown, args: Record<string, unknown>, turn: TurnState): Action | null;
  isBad(turn: TurnState, offered: Action | null): boolean;
  isGood(turn: TurnState): boolean;
}
runTurn(input: TurnInput, deps: TurnDeps, pack: Pack = DRIVER): Promise<TurnResult>
```

Test: the driver's suite, unedited. No behaviour of its own.

### Task 3: what the passenger is told — `supabase/functions/driver-assistant/rider/`

Files: `danger.ts`, `phrases.ts`, `facts.ts`, `prompt.ts`, `guides.ts` (generated), `pack.ts`, and their tests; `scripts/assistant/guides.mjs` writes both files of guides; `packages/utils/src/danger.ts` gets `soundsLikeRiderDanger`.

- `guides.mjs`: `docs/help/pasajero` without the sections whose heading is about the web.
- `facts.ts`: `mis_viajes` and `mi_saldo` in the three languages. The reasons are `common:cancel_reason.*`: a test compares them with the JSON files.
- Actions: `billetera`, `recargar`, `mis_viajes`, `pedir_viaje`, `abrir_viaje` (needs a trip that was read), `ticket` (with `viaje`, optional).
- Tests: the hostile model (nothing it writes comes out), danger in the three languages, each state of a trip with its sentence, nothing about somebody else.

### Task 4: the request — `index.ts`

`audience` in the body (`driver` when missing), `character` only for drivers; the pack, the functions it reads with and `p_audience`. A service check that has to pay for one word uses the drivers' money, and the passengers' when there is none. Tests in `index.test.ts`.

### Task 5: the panel and the services

`packages/api`: `riderAssistantService` (get, ask, rate, ticket), `faqService` by audience, the admin calls with the audience. `apps/admin`: the filter by app in Asistente, the tab Pasajeros in Preguntas de Ayuda, the three settings. Tests: the pages' own.

### Task 6: the screen — `apps/client`

`src/hooks/useAssistant.ts`, `src/components/assistant/`, `app/profile/assistant.tsx`, the door in `app/profile/help.tsx`, and Help reading its questions from the table with the bundle as a net. i18n `rider:assistant.*` in es, en and pt. Tests: `assistant.screen.test.tsx` (asks, answers, trip card, ticket with the trip, off, limit, no network, danger without waiting), `help.screen.test.tsx`.

### Task 7: quotes

The weather of a scheduled trip is the one of 00867 and 00868 (TG-90). `cotizar` in the pack (from, to, when; only words of the passenger), `packages/utils/src/quoteRequest.ts` (when → a date in Cuba, or null), `src/components/assistant/QuoteCard.tsx`, "Pedir este viaje" fills the ride store. Tests: the four cases of the weather table; a place that the passenger did not write stays empty; the card and the booking screen say the same number.

### Task 8: closing

Guides of Help for the passenger (`ayuda/asistente`), runbook, question set, CLAUDE.md, whole suites, an independent review of the diff.
