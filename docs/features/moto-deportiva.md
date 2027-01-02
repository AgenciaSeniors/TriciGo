# Moto Deportiva

Any approved driver can work it with a sport moto: there is no list of
pilots (migration 00856; 00679 and 00680 are the history). The rider
home and /book read `get_moto_deportiva_status()` through
useMotoDeportivaStatus. Check configuration per environment.

- **Approved by vehicle.** The driver marks his moto as sport
  (`vehicles.sport_status` goes to `pending`). An operator or an admin
  approves or rejects it with `ops_review_vehicle_sport`; approving
  needs a photo of the vehicle. A new make, model, photo, type or plate
  has the mark reviewed again. In every state it still works as a moto.
- **Requests.** An approved sport moto gets Moto Deportiva and every
  other moto request (`_md_driver_allowed`). When it takes a regular
  moto ride the rider is told (`rides.vehicle_is_sport`).
- **The card.** Hidden while no approved driver has an approved sport
  moto chosen, with `moto_deportiva_card_visible` off, or, while the
  service is unavailable, with `moto_deportiva_show_when_unavailable`
  off. `available` needs one online and free, and is the only status
  that can be requested. `off` and `offline` can show the subscription.
  The server no longer answers `busy`.
- **Not for later.** It cannot be booked for later, for a delivery or
  on a company account: `tg_rides_moto_deportiva_guard` (00679) refuses
  the ride with DETAIL `moto_deportiva_unavailable`.
- **Price.** The same as the moto. It has its own `pricing_rules`,
  which 00856 copies from the moto and the panel edits like those of
  any service; without a band for the hour there is no price. The old
  offset, `moto_deportiva_price_offset_cup`, is 0 and only installed
  apps read it. The minimum in `service_type_configs` is the floor the
  server refuses under, not a price.
- **Avísame.** `set_moto_deportiva_waitlist` toggles an ongoing
  subscription. A sport moto coming online, or approved while online,
  and turning the service or the card on can send a push, at most once
  per `moto_deportiva_waitlist_cooldown_h`. Joining gives no priority or
  guarantee of delivery. Device permissions are a separate requirement.

After 120 seconds in searching, `shouldOfferMotoFallback` permits a
switch on the rider home or the owner's web tracking page. The action
attempts to cancel the existing search before opening a replacement
draft. A changed request can require refreshing the original ride.
Check that the new price is shown before sending another request.
