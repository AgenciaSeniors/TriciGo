# TG-446, slice S11 of TG-5: what 00844 does, and what it leaves to others

S11 is the message, the page and the link of the recipient of a business shipment. It adds to the plan of
TG-5 (`2026-12-21-tg5-business-deliveries.md`).

- **The name of the shop** in the message and on the page is one that TriciGo staff wrote with
  `admin_set_business_message_name(company, name)`: 2 to 30 letters or digits, no link. The company's own
  name is not used, because its admin can change it at any time. Without a name both say "Un negocio".
  Whoever builds the panel screen of the pilot adds this field next to the switch.
- **A shipment is a ride with a row in `business_holds`** (00847). While no company is in the pilot there are
  none and nothing changes.
- **S9 opens the link to people:** it checks who asks, and calls `_business_link_revoke`,
  `_business_link_renew` and `_business_link_send` (three times a day per shipment). None of them can be
  called by a client. A direct write of `rides.share_token` on a shipment is refused, and a link that stopped
  working cannot be used on any other ride (`retired_share_tokens`), not even one that takes it at that moment.
- **S9 also closes the read:** until then whoever asked for the shipment reads `rides.share_token` straight
  from their own ride, also after leaving the company, and so gets the renewed link too.
- **A page that is open** closes within seconds when the link is revoked while the parcel is on its way.
  One that shows a finished delivery is checked every 15 seconds while the shop or the photo is on it.
- **S7** leaves `client_accompanies` false, so the employee's trusted contacts get no message, and says
  whether the recipient's number can be from another country: 00844 sends to the one it finds.
- **S10** does not offer the "link and code" button for a shipment: in `/track/[id]`, and in the passenger app
  in `RideActiveView.tsx` and `ride/[id].tsx`. `is_business_shipment(ride)` tells them that it is one. Versions
  already installed keep the button.
- **Whoever changes `business_holds`** keeps `ride_id` and `corporate_account_id`: 00844 reads them on every
  accept of a delivery that a company pays for. If it cannot, the ride goes on, `rpc_attempt_log` says
  `lookup_failed`, and the recipient gets the two messages without a name instead of the usual one, which
  would name the employee. `_business_link_send` sends the link again with the name.
