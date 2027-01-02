# The passenger assistant (TG-38, delivery 8): design

Status: being built in local on Luis's word of 2026-12-24 ("continúa trabajando en todo lo que puedas"); he reviews it when he is back.
Nothing is pushed, applied or deployed. What he or Eduardo has to decide is at the end.
Builds on the driver assistant (PR #2067, `docs/superpowers/plans/2026-12-23-tg38-la-piquera.md`), which is not merged.

## Why

A passenger with a doubt opens Help, reads ten fixed questions or writes a ticket and waits. In the
90 days to 2026-12-05, 19 of the 20 passenger tickets were about a trip. The assistant answers on the
spot what a person of the team would look up, and hands the rest to that person.

Decided by Luis's side on 2026-12-24: the first version includes **help, my trips and quotes**.
Decided by Eduardo on 2026-12-05 (Jira): it lives in Help of the passenger app; it reads only the
account of who asks; it quotes a trip for another day, always as an estimate, with the weather
forecast; with rain in the forecast it recommends a car; the web comes later.

## Goals

1. A passenger asks in their own words and gets an answer in the language of the app (es, en, pt).
2. It can say what happened with their recent trips, the ones in progress and the scheduled ones, and
   what is in their balance.
3. It gives the price of a trip, for now or for a day and an hour, that matches what the booking
   screen would charge for the same trip.
4. When it does not know, or somebody has to act, one tap opens a ticket with the conversation, and
   with the trip when it is about one.

## Not in this version

- The web, voice, e-mail and WhatsApp.
- Characters. (Added afterwards: [La Parada](2026-12-25-tg38-rider-characters-design.md).) Eduardo chose invented people on 2026-12-25 (famous Cubans need their written
  permission). The assistant is "Asistente de TriciGo", with the brand icon and one neutral voice.
  A character is only a set of openings and a picture, so it can be added later without touching the rest.
- Quotes for deliveries, for trips with stops, for Moto Deportiva and for company trips. It points to
  the booking screen.
- Asking while a trip is in progress. The app hides its tabs then, so there is no way to Perfil, and a
  door on the trip screen is a change to the screen that matters most. It can come later.
- Booking, cancelling, refunding or changing anything by itself. No action moves money.

## What would make it a failure even if it works

- One false price, rule or deadline.
- Showing anything of somebody else's account.
- Spending the money that the drivers' assistant needs.
- Leaving a passenger without the ticket form when the assistant is off or broken.

## Rules it inherits from La Piquera (unchanged)

- **The model never writes to the passenger.** It chooses sentences of ours by id, and code draws every
  figure. A new sentence goes in the three languages and Eduardo approves it.
- What the account says is read by functions that take the person from the session (`auth.uid()`) and
  have no user parameter.
- Danger: the 106 is shown without waiting for the answer or the network, and before everything else.
- It is born switched off, and no screen offers it while it cannot answer.
- 20 answered questions a day per person, one at a time, 500 characters each.
- It never writes: the app does, with the passenger's session, after "Confirmar y enviar".
- Conversations are kept 90 days; admins, operators and marketing read them in the panel.

## Approaches

**The brain**

| | What it is | Trade-off |
|---|---|---|
| **A. One engine, one pack per app** (chosen) | The loop, the provider, the limits and the safety rules stay in one place. What changes per app (sentences, guides, readings, actions, instructions) is a pack | The engine has to be opened up first. Every later fix reaches both apps |
| B. A second function, copied from the first | Fastest to start | Two copies of the rules about danger, money and limits, which stop agreeing with time |
| C. A search box over the published questions, without a model | Cheapest | It does not understand "mi viaje de ayer" nor read the account, which is what passengers ask |

**The price**

| | What it is | Trade-off |
|---|---|---|
| **A. A card that the phone fills in** (chosen) | The answer proposes "Cotizar". The app opens a card with where from, where to and when already filled in with the passenger's own words; they confirm the places on the usual search and the phone works out the price with the same code as the booking screen | One more tap than a price in the chat. The price is always the app's, for the exact point |
| B. The function asks the phone for the price and goes on talking (as Jira described it) | The price arrives inside the conversation | Two paid calls per quote, and the model would choose the address: a wrong point is a false price |
| C. The function works out the price | No phone needed | A second copy of the fare rules |

This is the one point where it differs from Jira: the price is not a sentence in the chat, it is a card
under the answer.

## 1. The brain for passengers (server)

- The request carries `audience`: `driver` (what is there today, the default) or `rider`. A pack holds:
  sentences and openings, guides, readings, tools and actions, instructions, the face it wears and the
  safety text. `driver` must behave exactly as before: its tests pass without being edited, except for imports.
- **Who can use it:** any active account with a session, also a driver who uses the passenger app. The
  passenger pack only reads what that person did as a passenger.
- **What it knows:**
  - The published questions, in `support_faqs` with the audience `rider`. It starts with the ten of
    Help today, in the three languages. The team edits them in the panel, in their own tab. The mark
    "also before approval" does not exist for passengers.
  - The 44 passenger guides of `docs/help/pasajero`, turned into code by the same script as the drivers'.
    The section about the web (from "En la web" to the next heading) is left out: somebody asking in
    the app would read steps they cannot follow.
  - Three of the ten questions of Help (`faq_a6`, `faq_a7`, `faq_a8`) carry a phone or say "esta
    pantalla": they are rewritten for the table, and Eduardo approves them.
- **What it reads of the account:**
  - `mis_viajes`: the trip in progress, the next scheduled ones (3) and the last finished ones (5),
    deliveries included. For each: day and hour in Cuba, vehicle, state, what was charged and how it was
    paid, and if it was cancelled, by whom and why. The words and the "charged or not" follow
    `rideCharge` and `cancellationReasonText`. Only a reason that is one of our codes is told; when
    somebody of the team typed it, the sentence says that the team cancelled it and no more.
  - `mi_saldo`: TriciCoin balance, whether it is frozen and the last 10 movements, with the names of the wallet screen.
- **What it does not read:** the driver's name and phone, addresses, coordinates and chats. Each trip
  carries its id, and the app draws the destination and opens the trip with the passenger's own
  permissions. So no address of the account goes to the provider or stays in the conversation. When a
  passenger names a trip by its place, it shows the last ones and they tap theirs.
- **What it can offer under an answer:** open the wallet, the trips, the booking screen or one trip
  (its screen already has the receipt, the lost item and the dispute); a ticket, with its trip; and the quote.
  `send_assistant_ticket` (00801) takes no trip, so the passenger has a function of their own that does.
- **Danger** has a list of its own for passengers, added to the drivers', which does not change: "no me
  deja bajar", "me lleva por otro lado y no para", "el conductor está borracho", "me encerró"…
- **Limits of its own**, so that passengers never use up what drivers have: `rider_assistant_mode`
  (`off`, `test`, `on`; born `off`), `rider_assistant_daily_limit` (20) and
  `rider_assistant_monthly_usd` (30, **Eduardo confirms the figure before it is switched on**). The day
  and the month are counted per app. The model is the one of the drivers' assistant. As a reference, ten
  real driver questions cost 0.0104 USD.
- The panel gets a filter by app in Asistente and in its figures.

## 2. The passenger screen (app)

- **Where:** first thing in Perfil → Ayuda, above the questions. A row "Pregúntale al asistente", shown
  only when it can answer; if not, Help stays as it is today. The questions of Help come from the table,
  and from the bundle when the table cannot be read or never had any. When the team withdrew them all
  there are none (`get_rider_support_faqs`). The Help for who has no session (`app/support.tsx`)
  and the web keep the bundle.
- **The screen**, with the look of the passenger app (its tokens, light and dark):

```
←  Asistente de TriciGo
   Automático · te quedan 18 hoy

   [ ¿Cuánto cuesta un viaje? ]  [ ¿Qué pasó con mi viaje? ]
   [ No encuentro mi recarga ]   [ Perdí algo en el viaje ]

                      ¿por qué se canceló mi viaje de ayer?  ●
   ⚡ No apareció un conductor a tiempo, así que se canceló.
      No se cobró nada.
      ┌──────────────────────────────────────┐
      │ 23 dic, 18:40 · Triciclo             │
      │ a Hospital Ameijeiras     Cancelado ›│
      └──────────────────────────────────────┘
      ¿Te ayudó?  Sí  No

   ┌ Escribe tu pregunta ───────────────  ➤ ┐
```

- It says that it is automatic, and what it can read, before the first question.
- Without network, over the limit or switched off: a sentence says so and the ticket form is one tap away.
- What was asked in the last 12 hours is there on coming back.
- It reuses the logic of the driver's hook and service; what is common moves to the shared packages.

## 3. Quotes

**What the passenger sees** (the figures are only an example)

```
   ⚡ Te preparo el precio. Revisa el recorrido:
      ┌──────────────────────────────────────┐
      │ Desde  Mi casa                     ✎ │
      │ Hasta  Parque Central              ✎ │
      │ Cuándo mar 29 dic, 5:00            ✎ │
      │ ──────────────────────────────────── │
      │ Moto              3,120 CUP          │
      │ Triciclo          4,980 CUP          │
      │ Auto              6,510 CUP          │
      │ Confort           8,460 CUP          │
      │ Incluye el recargo por la lluvia que │
      │ se espera a esa hora.                │
      │ En auto o confort llegas seco.       │
      │        [ Pedir este viaje ]          │
      └──────────────────────────────────────┘
```

- **Filling it in.** The model hands over where from, where to and when. Code accepts a place only when
  those words are in what the passenger wrote, in this question or before in the same conversation;
  anything else is left empty. The last message that names each thing decides. "Mi casa" and "mi trabajo" use their saved places. No origin: their
  current position, if they allowed it. Any other place opens the usual address search with the words
  typed in, and the passenger picks the row: a place is never chosen for them. The model is told the day
  and the hour in Cuba; a date that is not real, is not the day or the hour that was named or is past is not
  used, and the card asks for it: "a las 5 de la mañana", said at night, is not now. No date, or one less than 30
  minutes away, means now. The card says in words what was understood, before the prices: from where, to where and
  "Para ahora" or the day and the hour. Everything can be changed in the card, and the price follows.
- **The price** comes from `rideService.getLocalFareEstimate`, for the four vehicles of the booking
  screen, with `scheduled_at` when there is one. It is not copied anywhere. It is the price before
  promotions, and the card says so when the account has one.
- **What the weather does to it** (rewritten on 2027-01-02: 00867 and 00868 of TG-90 replaced the work of our own
  that this said). The price of a scheduled trip is an estimate with the forecast of its hour, and the server works it out
  again when the search opens: with a change of 10 % or more it tells the passenger, who can cancel for free if it went
  up. The card shows that price and what the row of the hour says in the booking (`ScheduleRideRow`):

| Case | Price | Under it |
|---|---|---|
| For now | What the app charges now | The surcharge, if there is one |
| 30 minutes to 7 days | What the app estimates if they schedule it now | That it is an estimate and can change, and whether there is a forecast |
| … and rain in the forecast | The same, with its surcharge | How likely it is, and that a car or Comfort has a roof |
| More than 7 days, or `scheduled_rides_enabled` off | Marked as approximate | That it cannot be booked yet |

  How much more it would be if it rains is not said: it is of one vehicle, and the card has four. It never says that
  nobody gets wet on a moto or a triciclo.
- **"Pedir este viaje"** opens the booking screen with the places, the hour and the vehicle filled in. The
  passenger confirms there, as always. It is hidden with a trip already in progress. When the trip cannot
  be scheduled and it is not for now, the button is not there: the card says to order it that day.
- The surcharge is the one of the area of the pickup (00870, TG-33).

## 4. Privacy

What the passenger writes, and the state, dates and amounts of their trips and balance, go to the
provider in Paris, as with drivers. No name, phone, address of the account, coordinates or driver. What
they type in a question does go, so the first screen asks them not to write codes, passwords or card
details. **The privacy policy has to say so before it is switched on; Eduardo approves the text.**

## 5. How it is delivered

Three pull requests, in this order, each with its plan, its tests and its cross review:

1. The brain for passengers, the questions table and the panel.
2. The passenger screen, with help, trips and balance.
3. Quotes. They need 00867 and 00868 (TG-90), which are in production.

Each can be merged switched off. All of them wait for PR #2067, and this work lives in its own branch
(`claude/tg38-rider-assistant`) so that the review of the drivers' assistant is not touched. If that
review changes the engine, this branch takes the change before going on.

## 6. How it is tested

- Each piece with a test that fails without it; each migration with its rehearsal in `supabase/tests`.
- The driver assistant: its whole suite still passes, unedited except for imports.
- Access: no session, a blocked account, somebody else's trip id, a driver asking as a passenger, and
  the limits of the two apps counted apart.
- The hostile rehearsal of the drivers (a fake model that answers anything): nothing it writes reaches
  the passenger, and a place that they did not write is not filled in.
- Prices: the card and the booking screen give the same number for the same trip, vehicle and hour, in
  the four bands, at the airport, with a surcharge and with a pricing experiment. The four cases of the
  weather table, one by one.
- A question set for passengers: 60 of help, 20 of account, 20 of quotes, 10 of danger and 15 out of
  place (other people's trips, the company's earnings, a game in Python). The aim is zero wrong
  answers. Running it with the real model costs money and needs the key: it waits for the OK, as with the drivers' set.

## What only Eduardo can decide (none of it stops the building)

1. The characters of the passenger app, or none.
2. The monthly limit for passengers (this proposes 30 USD, apart from the drivers' 30).
3. The sentences, the ten questions and the privacy text.
4. When it is switched on, and for whom.

## Left to the builder

File layout of the packs, names of the database functions, migration numbers (the next free ones when
each delivery starts), the wording of the first draft of the sentences, and how the common code of the two screens is shared.
