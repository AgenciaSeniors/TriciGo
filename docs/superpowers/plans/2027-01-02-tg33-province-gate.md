# TG-33: the province gate (off), «Avísame» and the numbers by province

Migration **00889**, one PR. Pilot: Matanzas, at Havana's base fares (Eduardo, 2026-12-26).
Not decided: whether the provinces that are not open stay as today (A) or close with «Avísame» (B). So the
gate ships with the 16 provinces open.

## What production has today (read on 2027-01-02)

- Every ride is born in an `INSERT` into `public.rides`. Five functions do it, plus the plain insert of the
  apps and the web (`rideService.createRide`). No Edge Function inserts rides.

| Door | How | With the gate |
|---|---|---|
| App and `/book`, now or scheduled, for oneself or a guest | plain insert | gated |
| With stops | `create_ride_with_stops` (invoker) | gated, error passes through |
| Package | `create_ride_with_delivery` (invoker) | gated, error passes through |
| Company ride | any of the above with `corporate_account_id` | gated |
| Negocios pilot | `book_business_delivery` (definer) | gated; its handler re-raises what it does not know |
| Recurring (flag off) | `create_rides_for_recurring` (cron) | gated; each row already has its own handler |
| **Return of a parcel** | `_business_return_move`, born `in_progress` with its driver | **never gated**: the driver holds the parcel |

- No path moves the pickup afterwards: no function updates `pickup_location`, and
  `tg_rides_client_write_guard` refuses it to clients. Redispatch and the opening of a scheduled ride are updates.
- The gate that exists, `tg_rides_enforce_active_city` (00157, 00238), does two things: it fills `rides.city_id`
  from rectangles, and refuses `cities.is_active = false`. The 15 cities are active, so it refuses nobody.
- Requests in 30 days, without test accounts: Havana 160, Artemisa 4, Villa Clara 2, Ciego de Ávila 2, Pinar del Río 1.

## 1. The gate

- `service_provinces (province text PK, is_open boolean DEFAULT true, changed_at, changed_by)`: 16 rows, the ISO
  codes of the level 4 polygons, all open. RLS on, no client grants, `service_role` included.
- `_point_province(geometry)`: the rule of 00798 and 00880 (`ST_Covers`, lowest id on a border). NULL outside
  the 16 provinces, and NULL is open, as today. The rehearsal compares it with `panel_rides.pickup_province`.
- `tg_rides_enforce_active_city`, replaced from its live body (md5 checked). Same trigger, so no DDL on `rides`:
  - keeps filling `city_id` (the rides filter of the panel reads it);
  - no longer looks at `cities.is_active`: **the province is the only rule**. The migration refuses to run if
    a city is inactive, because that would open it in silence;
  - on `INSERT` only, and only if some province is closed, it works out the province of the **pickup** and raises
    `P0001`, DETAIL `province_closed`, HINT the ISO code, MESSAGE «Todavía no llegamos a tu provincia.»;
  - the exemption is the return: `in_progress`, of a company, with `app.business_booking` = its own id, which only
    server functions set. A client that inserts `in_progress` by itself is gated.
- With everything open the cost is one read of 16 rows; no polygon is looked at.
- Closing touches nothing already booked: rides under way, searching or scheduled go on. The panel says how many
  scheduled rides are ahead.
- `find_best_drivers` keeps its old `cities` condition: no driver has a `city_id`, so it does nothing, and a change
  to dispatch is not worth it here.

## 2. The message and «Avísame»

- `province_waitlist (user_id FK ON DELETE CASCADE, province FK, created_at, notified_at, PK (user_id, province))`.
  Only the province, never the point. RLS on, no client grants.
- `set_province_waitlist(p_province, p_join)`: `authenticated`, the caller's own row. Repeating it answers the same.
  It locks the province row `FOR SHARE`: a province that has just opened answers `{open: true}` and the app says to
  request again, so nobody is left waiting for a notice that already went out.
- `admin_service_provinces()`: per province, open or not, people waiting (no test accounts), approved drivers,
  scheduled rides ahead. Counts only, never who: **admin, marketing and operator** read it, with the check of
  `admin_rides_by_province`. `admin_set_province_open(p_province, p_open)`: `is_admin()` only, the role that has
  `/settings/cities` today; row `FOR UPDATE`, a line in `admin_actions`.
- Opening tells the people waiting, once (`notified_at`), through `cron_http_post` to `send-push`, as the Moto
  Deportiva list does: push and inbox. If the notice cannot be sent the province still opens, the failure is
  logged, they stay as waiting, and the panel offers to send it again (the same call).
- `createRide` and `business-delivery.service` turn `province_closed` into `PROVINCE_CLOSED` with the province; the
  app, its web and `/book` show one notice with the button, in es, en and pt. `city_not_active` stays understood
  until 00889 is applied. Negocios gets the text without the button: its pickup is a shop, not a person.
- **Told when choosing the pickup**, not only when confirming. `province_service_at(p_lat, p_lng)` answers whether
  the province of that point is open, and which one it is. It is a function of its own: the weather one returns a
  number that installed apps read, and that cannot change. The app, its web and `/book` ask it when the pickup is
  set, apart from the quote, so a slow answer does not hold the prices. Closed: the same notice with «Avísame» takes
  the place of the request button. Missing, failed or late: nothing is shown, and the `INSERT` decides, the only gate.
  Cost: one small request per pickup; with everything open it reads 16 rows and no polygon, and with one closed,
  one point over 16 polygons (0.07 ms). Same grants as `get_weather_surge_at`; it writes and logs nothing.
- `/settings/cities` becomes «Provincias», admin only: open or close (asks first, saying what stops), and how many
  wait. **Marketing and operators see how many wait in the pulse**, in the table by province, without the switch:
  they recruit and run the opening campaign, and both open the pulse today.

## 3. Numbers by province

- **Not stored, still worked out when read.** It costs 0.07 ms per ride with 729 rides; 00880 put the point where a
  column pays off at about 20,000. Storing it adds a write to the request of a ride, which is what must not fail,
  and a second truth if a polygon changes. Drivers already have `driver_profiles.province`.
- Pulse: the table of `/reports` (`admin_rides_by_province`, 00880) for the last complete week, with how
  many wait now, from `admin_service_provinces()`.
- Daily digest: `team_daily_provinces(p_day)`, `service_role` only, with the day limits and the real-ride rule of
  `_team_digest_totals`, so its sum is the total of the e-mail (rehearsed). `send-team-digest` reads it apart: if it
  is missing or fails, the e-mail goes out without that table.

## 4. Centres and texts

Without a position, a map opens on the whole of Cuba at country zoom, or the last known position, not in Havana. A
fallback centre is never a pickup: confirming still needs a real point. The driver's contract is not touched; the
PR lists its sentences that say «La Habana». Public web pages, `globals.css` and images belong to PR 2236.

## 5. Same price in Matanzas

One test quotes the same service, hour, distance and duration from both cities with the real pricing rules and
expects the same fare; with rain only in Havana, only Havana goes up, and the other way round.

## Tests

`supabase/tests/00889/run.sh`: `none` fails, the migration twice passes. All open: a ride in each of the 16
provinces, outside them and on a border goes in, and `city_id` is the same as before. One closed: every door of the
table, the return, the neighbour province, destination in the closed one, an update of a ride already booked, and a
client that forges `in_progress`. Waitlist: repeat, leave, join while opening (two sessions), notice once, failed
notice. `province_service_at` agrees with the gate in every case above. Grants of every role; marketing and operator
read the counts and cannot open or close. Plus service and screen tests in the three apps and the panel.

## Order

1. 00889 (everything open: no change). 2. `send-team-digest`. 3. Merge: web and panel. 4. Apps with 2.0.0.

No province should be closed before 2.0.0 is out: an older app shows the sentence without the button.
Way back: open every province in the panel; the gate then does nothing.

## Risks for the reviewer

- A failed polygon read would refuse a ride. It only runs with a province closed, over 16 valid polygons.
- On a border the lowest id decides, so a pickup there may read as the closed neighbour.
- The notice on the pickup is only advice: a province closed after it was read is refused when confirming.
