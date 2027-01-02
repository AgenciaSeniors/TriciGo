# The passenger assistant

The automatic assistant of the passenger app. The passenger chooses who answers, one of the four of
[La Parada](../superpowers/specs/2026-12-25-tg38-rider-characters-design.md). It is the same Edge Function,
provider and storage as [the driver assistant](driver-assistant.md), with its own pack of sentences, guides, readings and limits. The design and its decisions are in
[the design](../superpowers/specs/2026-12-24-tg38-rider-assistant-design.md); operating it is in
[the runbook](../runbooks/driver-assistant.md).

## Where it appears

Perfil → Ayuda, only when `get_my_rider_assistant` answers `available`: `platform_config.rider_assistant_mode`
is `on`, or `test` and the account is a test account; the account is not blocked; the month's cap of the
passengers is not reached; and the provider would answer. A driver can ask here about their trips as a
passenger. The website does not have it.

## What it can do

As with the drivers, the model writes nothing that is shown: it chooses sentences by id and at most one
action. It reads the last trips of the caller (`assistant_my_rides`) and their TriciCoin balance
(`assistant_my_wallet`), both taken from the session. Addresses and names never reach the provider: the
app reads where each trip went with the passenger's own session.

The actions are opening a screen, opening a trip, a ticket (written by the app after Confirm, once) and
the price of a trip.

A ticket goes through the queue of the app, as the drivers' (`sendCardTicketOrQueue`): it is on the phone before
it is sent. Without a connection the card says "Ticket guardado", and it goes out later, once, with its trip and
only with the session of who wrote it. If the server refuses it, the card says so and the same words go again with
the same id. A card that was confirmed is not replaced by another, also when it failed, and who leaves the screen
meanwhile gets a notice of how it ended. What the passenger wrote is still there if they close the card and open
it again.

## The price of a trip

The model says from where, to where and when. A place is kept only if its words are in what the passenger
wrote in that conversation, and an hour only if they named one, it exists and it is the one that they wrote
(`rider/quote.ts`, `rider/hour.ts`): with "mañana a las 8 de la noche", five in the morning is asked again. The hour and
the day are always read, in figures or in words, also when the model says nothing of them: with "a las ocho" and no
`cuando`, the card asks. "A las 8" can be eight in the morning or at night, and the model chooses. Of two hours in a
message ("a las 5 o a las 8") nobody knows which, and the card asks.

What is said later takes the place of what was said before, and the rest stays. For each of the four (from, to, the day and
the hour) the last message that names it decides, and "no, mejor…" inside a message counts as another one. If the model
brings the old one, or leaves out what nobody changed, the card asks. For the places, `rider/ends.ts` does not look for
the ways to correct one, which never end: it knows the ordinary words of a passenger ("quiero", "cuánto demora",
"somos 4"), and what is left over in a later message is a place that has to be in what the model passes. It counts
when it has a word of its role ("a", "desde", "estoy en"), when the message says little else ("Guanabo entonces"), or
when it has a word of correction ("me equivoqué de lugar, era San Antonio de los Baños"). A word that is missing in those
lists makes the card ask once more, and never gives a wrong price in silence.

An end that is named ("the pickup", "el destino", "donde me recogen", `NAMES`) keeps its role until its place comes,
whatever verbs are between them: "the pickup for my mother should actually be Regla", "la recogida tiene que ser en Regla",
"a origem vai ser Regla", "change the pickup to Regla". With nobody naming an end, "it should be Regla" is "it is Regla",
which is where they go. What they say of an end without a place ("the pickup should be quick") changes nothing.

No rule reads everything, so the card always says in words, before the prices, what it understood: from where, to where,
and "Para ahora" or the day and the hour, and each one can be changed there. That is what covers what the code cannot
read: a place with no word of its role inside a longer comment ("los niños prefieren el acuario"), or an hour that is
only a difference ("adelántalo 1 hora").

Measured with two hundred conversations at a time (100 where nothing changes and 100 where something does, with the old
value), written by somebody who had not seen the code, on 2027-01-02: the last time it asked in 8 of the 100 ordinary
ones, and 12 of the 100 changes were not asked. Before these rules, on the same ones: 24 and 47. To change the lists or
the limit of words, write new conversations first: on the ones already known the numbers are always better.

The same day, 180 more of somebody who had not seen the code, only about ends by their name and verbs like "should be",
"tiene que ser" and "pode ser": before the rule of `NAMES`, 43 of 90 changes were not asked, and 21 of 90 ordinary ones
were. The first time with it, 14 and 32. With what those 46 showed, 0 and 20, which are numbers of known conversations.
In the other 680 ordinary ones the card asks in 37, and it was 40; of the 680 changes, the same 53 are not asked.

What they
said and cannot be used goes in `unclear`, and the card asks for it: empty means that nothing was said, and only
then it takes where they are and now. The card
(`QuoteCard`) looks for each place: "mi casa" and "mi trabajo" are the saved ones, any other is searched (once: if the
server does not answer, only "Reintentar", the connection coming back or a new position ask again) and
the passenger chooses it, and with no origin it uses the position of the phone if it already has the
permission. The price is `getLocalFareEstimate`, the one of the booking: for now with the weather of the pickup's
area, and for later an estimate with the forecast of that hour (`get_weather_forecast_surge`, 00867), which the server
works out again when the search opens (00868). The row of the hour says so, as in the booking. A tap on a vehicle opens
the booking with the trip in it, where a street or a zone still has its pin confirmed on the map, and a pickup that is
only where the phone was can still be asked about (TG-355). It never requests a ride by itself. If another booking
was half made and has stops, or the details of a delivery, it asks before replacing it. Next to another trip it
follows the rule of the home's bar (`apps/client/src/lib/bookingRoom.ts`): there is nothing to tap if no other trip can
be asked for, or if the last one ended and is still open in Home; and with a trip of their own under way, where a second
one is allowed, the new one is for somebody else. Without
`scheduled_rides_enabled`, or for a day beyond the seven that can be scheduled, the price is shown as
approximate and cannot be tapped, and the card itself says what the forecast did to it. On an iPhone the wheel of
the day and the hour opens inside the conversation, which scrolls until its "Listo" is in view.

## Limits and data

`rider_assistant_daily_limit` questions per passenger and Havana day and `rider_assistant_monthly_usd` for all of
them, apart from the drivers' money. The model is the one of `driver_assistant_model`. Conversations are deleted
after 90 days and with the account. The panel's `/assistant` page has a tab for each app.

## Checks

`supabase/functions/driver-assistant/rider/rider.test.ts` with a fake provider, `supabase/tests/00886`, and the
screens in `apps/client/src/screens/__tests__/assistant.screen.test.tsx` and `assistantQuote.screen.test.tsx`.
`docs/qa/rider-assistant.md` has the questions to try with the real model.
