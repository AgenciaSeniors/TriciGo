# Partner places and eligibility

Admins and super admins open `/partners`. The sidebar is localized. The form
still uses Spanish labels, which the translations keep next to the instructions.
The page reads places through `partnerPlaceService.adminList` and saves through
`adminUpsert` (migration 00561). The optional commission hint comes from
`walletService.getConfigValue('commission_rate')`. Do not infer a fixed rate
from a missing hint. A row displays the configured percentage and the active
flag. Neither proves eligibility or the amount charged.

Migration 00564 restricts the preview to passenger trips. The destination
must fall within the radius of an active place with no expiry or a future
expiry. When several places qualify the preview uses the nearest. The
discount comes out of platform commission and preserves driver earnings.

## Checks with fixtures

Compare the form and the row for an active place with a past end date.
Expect the row to say Activo and the preview to exclude that place.
Check an overlapping pair and a delivery at the same coordinates. Confirm
that the passenger preview chooses the nearer valid place and the delivery
has no discount. Check Cancelar without creating an agreement. These cases
need no customer data or real transactions.
