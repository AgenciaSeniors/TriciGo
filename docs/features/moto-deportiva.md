# Moto Deportiva

Migration 00679 adds the eligible pilot list and the availability and
notification functions. Migration 00680 adds the global card switch.
The rider home and /book consume `get_moto_deportiva_status()` through
useMotoDeportivaStatus. Check configuration per environment.

- With `moto_deportiva_card_visible` off, the card stays hidden even
  with a pilot online. With `moto_deportiva_show_when_unavailable` off,
  the server also hides the card while the service is unavailable.
- A missing status or hidden card gives no action. Busy shows an
  occupied pilot. Off and offline can expose a subscription control.
  Only available allows selection. Company and scheduled trips block
  this choice. If the selection stops being eligible, the form can
  switch back to a regular motorcycle.
- `set_moto_deportiva_waitlist` toggles an ongoing subscription. A pilot
  coming online or service activation can trigger a push subject to
  `moto_deportiva_waitlist_cooldown_h`. Joining gives no priority or
  guarantee of delivery. Device permissions are a separate requirement.
- The estimate applies `moto_deportiva_price_offset_cup` to the regular
  motorcycle estimate with a service minimum. Avoid quoting a fixed
  saving in the guide.

After 120 seconds in searching, `shouldOfferMotoFallback` permits a
switch on the rider home or the owner's web tracking page. The action
attempts to cancel the existing search before opening a replacement
draft. A changed request can require refreshing the original ride.
Check that the new price is shown before sending another request.
