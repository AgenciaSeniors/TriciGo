# The weather in the price of a scheduled ride: design

Asked by Luis's side on 2026-12-24. Part A (00834) prices a ride with the weather of its hour. Part B (00835)
moves that price afterwards, decided on 2026-12-25: "the idea is that the price can change with the forecast".
Both are built in this branch. Part B is switched off until the apps that show the question are out.

## The problem

A ride can be scheduled from 30 minutes to 7 days ahead (`SCHEDULE_MAX_ADVANCE_DAYS`, 00739). Its price
uses the time band of its own hour (TG-90) and the weather surcharge **of the moment it is booked**:
`getLocalFareEstimate` always asks `get_weather_surge()`. That price is kept and charged at the end. So:

- It rains now, the ride is on Tuesday: the passenger pays the rain of today (×1.7) on a sunny Tuesday.
- It is sunny now and Tuesday brings a storm: the ride is offered at the dry price, next to others at ×2.2,
  and may find no driver at the hour the passenger counts on.

The app says "El precio es el de esa hora y no cambia". The second half is true and the first is not.

## What there is to know

- OpenWeather gives a forecast of 5 days in steps of 3 hours, in the free plan, with the key that is
  already there. Rides can be 7 days ahead: for the last two there is no forecast.
- A forecast is a chance, not a fact. Light rain appears in many afternoons of Cuba at 20 or 30 %.
- A ride within the next hours is better told by the sky of now than by a 3-hour step.

## Part A: the price of the ride uses the weather of the ride

| The ride is | Surcharge |
|---|---|
| Now, or within 2 hours | Today's, as until now (the rain declared by hand included) |
| Later, with a forecast (up to 5 days) | The one of its hour, with the same multipliers as today's, when rain has a chance of 60 % or more; cold counts by its temperature |
| Later, without a forecast (beyond 5 days, or the forecast is more than 6 hours old) | None |

- The 2 hours close a loophole: scheduling for half an hour later to skip the rain of now.
- The 60 % is `weather_forecast_min_rain_chance_pct`, editable in Settings → Platform config.
- By itself, part A keeps the price as it was booked; part B moves it.
- The passenger reads why: bad weather is expected at that hour and the price includes it, or there is no
  forecast yet and the price has no surcharge.
- With `weather_surge_enabled` off, no ride has a surcharge.
- Support changes the vehicle of a scheduled ride only once its hour has come (`scheduled_not_due`), so
  its quote goes on using the weather of now.

### How it is made

- The rule that turns weather into a multiplier moves from `sync-weather` to `_shared/weather-rules.ts`,
  so the weather of now and the forecast cannot disagree.
- `sync-weather-forecast` (Edge Function, hourly through `cron_http_post`) reads the forecast at the same
  five points of Havana, the worst one wins, and stores one row per 3 hours in `weather_forecast`. A step
  that fewer than three points know is not stored: the storm may be where nobody answered.
- `get_weather_surge_at(p_at)` decides in one place, for the app and the web:
  `{multiplier, source: now | forecast | none | off, condition}`.
- `getLocalFareEstimate` asks it when the ride has an hour. Without the migration it does what it does today.

### Approaches considered

| | | |
|---|---|---|
| **The forecast of its hour, fixed when booking** (built) | The price is the one of that hour and the promise stays | Needs the forecast stored; a wrong forecast stays in the price |
| Never a weather surcharge on scheduled rides | Simplest | On a rainy day a scheduled ride pays the driver less than the one next to it, and nobody takes it |
| No surcharge when booking, and add it when the ride starts | Always the real weather | The passenger learns the price at the door: it breaks "no cambia", and the balance and the company budget were reserved for less |

## Part B: the price follows the forecast after booking

Three ways were on the table:

1. The price stays, always. A rider with a better forecast cancels for free and books again cheaper.
2. The price follows the forecast by itself, both ways. Somebody finds a dearer ride than the one they
   booked, and what was reserved of a balance or of a company no longer covers it.
3. **It goes down by itself and goes up only with a yes** (built). The answer said that the price can change;
   that a rise always needs a yes was ours, and it was confirmed on 2026-12-25.

What was still open, and how it is built:

- **It may go down by itself**, never under the minimum fare. The driver and the platform receive less, as
  for a ride booked on that dry day.
- **A dearer price is asked for**, once per ride, a day before or three hours before. No answer, or a no, keeps
  the price. The question says that in bad weather it can be harder to find a driver, and once the search
  opens the rider can raise the offer ("Sube tu oferta", 00708).
- **If it rains and the rider said no**, the ride goes out at its price. The platform does not add anything.

### How it is made

- `review_scheduled_prices()` runs every 15 minutes and looks at each waiting ride twice: 24 hours and 3 hours
  before. A look that falls between 21:45 and 8:00 is done at 21:00 of the evening before. The timetable is one
  function, `_scheduled_price_next_look`, and the quote asks it whether its price can still move: a ride of
  tomorrow at 7:00 booked at 22:00 will not be looked at, and the booking screen says that it stays.
- The new price is the booked fare without its surcharge, multiplied again. Nothing is quoted anew: the
  server does not work out fares, and a new quote would also bring the changes of the tariff and of the
  dollar. The discounts are worked out on the new price, with the promotion and the partner place the ride
  was booked with, and on the fare without the stops, as at booking (00633). It never goes under the minimum of
  the vehicle or of the zone, both as they were at booking: the ones of today move with the dollar.
- What the question says is what would be charged: the change is made and undone to know it. If the ride
  changed before the answer (a stop), nothing is charged and it is asked again with the new amounts. If the
  rain is no longer expected when the yes arrives, or the fare is shared since, the question is over.
- A price moves only while the search is closed and nobody has an offer of the ride. The answer takes the
  lock of the ride, as an acceptance does.
- A company's ride and a split one only go down: the amount is not of one person.
- `scheduled_weather_reprice_enabled` switches it off. Then no price moves, no question is shown, and the
  booking screen says that the price does not change.

## Out of scope

- The surcharge of the whole country still follows the weather of Havana.
- Rides booked with the apps installed today keep the old rule until they update.

## Order of deployment

1. `sync-weather-forecast` (new). `sync-weather` behaves the same; it is redeployed when convenient.
2. The migrations 00834 and 00835, which also schedule the jobs. 00835 needs 00739, applied in production.
3. The web (merge) and the apps.
4. When the apps are out, `scheduled_weather_reprice_enabled` to true in Settings, Platform config. An older
   app gets the push of the question and has nowhere to answer it: look at `app_opens` first, to see how many
   riders still open one.
