# Package delivery

The rider booking screen and web `/book` use the `mensajeria` service
choice and submit a cargo ride with the selected vehicle. Web
`/mensajeria` and `/delivery-policy` explain the service. Availability
depends on the configured services and eligible drivers. There is no
separate global delivery switch in the booking forms.

- `deliveryForm.ts` requires a description, recipient name and phone.
  Cuban numbers accept eight national digits with an optional +53.
  Foreign numbers use + and the international number. Weight in kg and
  dimensions in cm are optional. Vehicle compatibility can further
  restrict the available choices. Migration 00733 creates the ride,
  waypoints and package details together before dispatch.
- Under My vehicles the cargo form targets the selected card's vehicle.
  Saving enables cargo for that vehicle and requires a positive weight
  limit and at least one category. An offer can show package information
  and whether the sender travels along. The offer summary excludes
  recipient details and the delivery code (00721).
- On acceptance the recipient may receive a tracking link and four-digit
  code by SMS (00717, 00718). Test senders skip that SMS. The sender can
  copy the code in the active ride, ride details or web tracking view.
  The assigned driver must obtain it from the recipient. Automatic trip
  updates to the sender's trusted contacts require an accompanying sender
  (00704).
- The driver records the pickup photo before starting. At the destination
  the driver validates the code and uploads the delivery photo before
  completing the ride. A successful delivery upload requests advancement
  to the next ride step. The server checks proof and ride state (00720).
  A fresh DriverTripView reads saved progress. A pending or failed read
  can still show an earlier step (TG-172).

Use synthetic fixtures for an oversized package, missing recipient details,
a rejected code and saved proof with a delayed or failed response. Compare
the next step after the response with a cold start on a QA device. Verify
SMS and camera behavior separately from simulated results.
