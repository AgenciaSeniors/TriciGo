# TG-403 · The wait for the passenger's confirmation, on the driver's trip sheet

Follows `2026-12-18-TG-160-destination-confirmation.md` (#1796), which left these out.

## What it needs

**2.0.0 in both apps and 00783 applied** for the yes tied to its request: on the sheet, in the notice and in
the step button. The driver app tells the server by the columns the row already brings
(`hasArrivalRequestColumns`), not by a version written by hand.

| Server | What the driver has |
|---|---|
| Without 00783 (today) | The wait and the yes of before: it waits only from the answer of «Llegué» and while the row has no yes, which is when the passenger app of today asks. The yes is a notice, when its time changes on the row. |
| With 00783 | The wait read from the row, the yes of that request on the sheet and told once, the step button leading again, and no promise past 5 minutes or 500 m. |
| Both | New today too: the wait over the button, its reason in words, the call, and the one distance. |

The passenger app and the web do not change here. A first version also waited on the server of today after a yes
at the pickup. The passenger app of today does not ask in that case, so nobody could answer (review B1).

## What was wrong

| What the driver saw | Cause |
|---|---|
| «Estás a 260m» in the notice, 438 m in the title | The server answers with the straight line; the screen measures the road (TG-78) |
| A yes read when the app came back was never told | The notice hung from `gps_override_confirmed_at` changing between two ticks of the poll |
| With a yes, the sheet said nothing and the step stayed outlined | The yes was only a 6 s notice |
| «40 m» left with the arrival still held | The route ends on the road; the pin can be past it |
| With large text the panel pushed the step action off the screen | It had no limit in the footer |

## Decisions

- **One request, one yes.** `arrivalYes` gives a key per request, its UUID, and each key is told once in a run
  of the app. A yes counts for 5 minutes, as on the server. Without 00783 there is no UUID and it is always null.
- **One distance: the road's**, the one of TG-78, now measured to the pin itself (`measureLegAlongRoute`,
  `target`), so it is never less than what holds the arrival. Leaving the road for the pin it only goes down: what
  is left shrinks with what the driver has come nearer, with no threshold (review R1). Where the road still goes
  round (a U-turn, a one-way pair: from 3 to 5 times the straight line) it is the measure of TG-78, or the error of
  the GPS would move the number on his own street. The straight line is said in words: «El GPS te ubica lejos del
  punto». Showing it would put two numbers on the screen again.
- **The step action never moves.** The footer hangs from the bottom: what comes and goes is over it. Past the
  room left (`arrivalPanelMaxHeight`) the wait scrolls inside itself.
- **The sheet keeps the driver's place.** Its three heights are never the same (`tripSheetSnapPoints`): gorhom keeps
  an index and takes the first height equal to where it stopped, so with two equal ones the sheet stayed down after
  the passenger's answer (seen on the emulator, 3 of 3). While it waits, the middle one is 24 dp over the lowest.
- **The call is a labelled, neutral button in the panel.** An icon like the rider card's saves 56 dp but says
  less at the moment the driver needs it; orange is for the step. On a ride for someone else it calls who
  booked, the only one who can answer in the app. It uses the phones the trip already shows, with their rules.
- **The sheet and the notice use the same words** (`arrivalWords`).

## Five details of the same screens (added 2026-12-23)

Found on the emulator at 360 dp, on master too. Before and after: `docs/qa/arrival-wait/offer.jpg` and `trip.jpg`.

| What | Before | Now |
|---|---|---|
| «Aceptar viaje» | Two lines from text at 112 %, out of its button from 130 %; two lines at 100 % in Portuguese | When the two do not fit in a row it goes on top, full width, with «No me sirve» under it. At 100 % the boxes are where they were |
| The offer at 200 % | Cut at the top, and nothing scrolled | The offer scrolls; the bar, the two buttons and the time left stay in view |
| The label of «Aceptar viaje» | White on `#FF4D00`, 3.33:1 | Dark, 5.9:1 (decided by Eduardo, 2026-12-23) |
| `buttonLg`, `buttonMd` | A line as tall as the letter (16, 14) | 21 and 18. Only the offer card uses them |
| «No me sirve», «Vence en 58s» | 3.87:1 | 9.0:1 |
| Stars to choose | 1.11:1 in light; white, as if chosen, in dark | 4.1:1 in both |
| «Voy en camino» | White on `accent[300]`, 2.02:1 | Dark on `#FF4D00`, 5.7:1 |

The label of the step button is dark in every phase but `in_progress`, where white is 5.6:1: with white on the others
(2.3 to 4.1:1) «Llegué», on the same orange, would have changed color right after «Voy en camino».

## Not here

- **On the server of today a yes at the pickup still opens the destination for 5 minutes** (00537, review B2). It is
  the server that takes it, from any version of the app; 00783 closes it. This change neither uses nor announces it.
- **On the server of today, «Llegué» at the destination after an old yes at the pickup** still gives its notice and
  the passenger is not asked, as before. 00783 clears that yes when the ride moves on.
- **Cutting across a block from an earlier street** the number can go up once, when the nearest street changes. The
  navigation asks for another route at 35 m off the one it had; without a line it cannot.
- The manual arrival still depends on 00783 and its switch. No push tells the driver of the answer: with the app
  closed he sees it when he opens it.
