# TG-403 · The wait for the passenger's confirmation, on the driver's trip sheet

Follows `2026-12-18-TG-160-destination-confirmation.md` (#1796), which left these out. Driver app only:
the server of today and the one with 00783 (not applied) both have to work.

## What was wrong

| What the driver saw | Cause |
|---|---|
| «Estás a 260m» in the notice, 438 m in the title | The server answers with the straight line; the screen measures the road (TG-78) |
| A yes read when the app came back was never told | The notice hung from `gps_override_confirmed_at` changing between two ticks of the poll |
| On the server of today, no wait at the destination after a yes at the pickup | Nothing clears that yes from the row, and it was read as the answer |
| With a yes, the sheet said nothing and the step stayed outlined | The yes was only a 6 s notice |
| «40 m» left with the arrival still held | The route ends on the road; the pin can be past it |
| With large text the panel pushed the step action off the screen | It had no limit in the footer |

## Decisions

- **One request, one yes.** `arrivalYes` gives a key per request: the UUID with 00783; the ride, the leg and
  the time of the request without it. A request counts for the leg it was made in, and a yes for the request
  it came after, for 5 minutes, as the server does. Each key is told once in a run of the app.
- **One distance: the road's**, the one of TG-78, now measured to the pin itself (`measureLegAlongRoute`,
  `target`), so it is never less than what holds the arrival. The straight line is said in words: «El GPS te
  ubica lejos del punto». Showing the straight line would put two numbers on the screen again.
- **The step action never moves.** The footer hangs from the bottom: what comes and goes is over it. Past the
  room left (`arrivalPanelMaxHeight`) the wait scrolls inside itself.
- **The call is a labelled, neutral button in the panel.** An icon like the rider card's saves 56 dp but says
  less at the moment the driver needs it; orange is for the step. On a ride for someone else it calls who
  booked, the only one who can answer in the app. It uses the phones the trip already shows, with their rules.
- **The sheet and the notice use the same words** (`arrivalWords`).

- **On the server of today the passenger's question stays in its leg** (`riderArrivalPrompt`): a request of the
  pickup is not asked during the ride, where its yes would let the driver mark the destination from anywhere.

## Not here

On the server of today, a yes that crosses a second tap within milliseconds can be stored as earlier than it and
is asked again. The server still takes the next «Llegué», and 00783 removes the case.


The manual arrival still depends on 00783 and its switch. No push tells the driver of the answer: with the app
closed he sees it when he opens it.
