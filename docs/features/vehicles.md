# Driver vehicles

The driver profile opens `/profile/vehicles`. The old singular route redirects
there. Each card passes its vehicle ID to the edit and cargo settings screens.
There is no feature flag for the list. Migration 00713 records the vehicle on
rides and offers. Migration 00745 adds per-vehicle review and selection.

- An approved driver can add a vehicle up to the limit of three non-removed
  vehicles. A new one starts pending. A motorcycle or tricycle can have no
  plate. The add form requires the vehicle photo and registration, allowing
  a purchase invoice in place of registration without a plate. The operating
  license slot is optional. Retries reuse vehicle and document IDs.
- The edit form requires all three photos. It sends the vehicle ID with the
  registration and vehicle photo. The driver's license belongs to the driver.
  An upload of a new vehicle document for a rejected vehicle returns it to
  pending. The generic Documents list groups by type and its replacement
  action omits the vehicle ID (TG-173). Use the vehicle card for corrections.
- A type or plate change sends that vehicle back to review. If selected, it
  must be offline with no active trip and loses selection. The driver's
  approval is separate. Approval through `ops_review_vehicle` can select a
  newly approved vehicle if none was selected and the driver is offline.
  A Moto Deportiva pilot can work only with a motorcycle.
- `set_current_vehicle` requires an approved vehicle, an offline driver and
  no active trip. Switching vehicles expires pending offers. At most one
  vehicle is selected. `remove_my_vehicle` sets `removed_at` and preserves
  past rides. Removing the selected vehicle also requires the driver to be
  offline without a trip and expires pending offers.

With synthetic records, check two approved cards and a rejected one.
Switch while offline and retry during a trip. Compare the vehicle IDs on
the registration and photo uploads from each edit form. Verify that changing
the selected vehicle's plate leaves the other approvals intact.
