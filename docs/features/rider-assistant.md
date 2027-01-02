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

## The price of a trip

The model says from where, to where and when. A place is kept only if its words are in what the passenger
wrote in that conversation, and an hour only if they named one, it exists and it is the one that they wrote
(`rider/quote.ts`, `rider/hour.ts`): with "mañana a las 8 de la noche", five in the morning is asked again. "A las 8"
can be two hours, and the model chooses; "antes de las 8", "sobre las 8" and "de 5 a 8" are as wide as they say.

What is said later takes the place of what was said before, and the rest stays. For each of the four (from, to, the day and
the hour) the last message that names it decides, and "no, mejor…" inside a message counts as another one. If the model
brings the old one, or leaves out what nobody changed, the card asks (`rider/ends.ts` for the places). What they
said and cannot be used goes in `unclear`, and the card asks for it: empty means that nothing was said, and only
then it takes where they are and now. The card
(`QuoteCard`) looks for each place: "mi casa" and "mi trabajo" are the saved ones, any other is searched and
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
approximate and cannot be tapped.

## Limits and data

`rider_assistant_daily_limit` questions per passenger and Havana day and `rider_assistant_monthly_usd` for all of
them, apart from the drivers' money. The model is the one of `driver_assistant_model`. Conversations are deleted
after 90 days and with the account. The panel's `/assistant` page has a tab for each app.

## Checks

`supabase/functions/driver-assistant/rider/rider.test.ts` with a fake provider, `supabase/tests/00886`, and the
screens in `apps/client/src/screens/__tests__/assistant.screen.test.tsx` and `assistantQuote.screen.test.tsx`.
`docs/qa/rider-assistant.md` has the questions to try with the real model.
