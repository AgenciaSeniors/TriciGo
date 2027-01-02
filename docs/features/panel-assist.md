# Ride assistance and ownership

The rides list and detail link to /rides/[id]/assist for searching,
accepted, driver_en_route, arrived_at_pickup, in_progress and
arrived_at_destination. Admins, super admins and operators have rides.act.
Marketing can read the rides list but the assist subroute is denied.

rideAssistService reads the search and active contexts. The page polls
every ten seconds and may retain an older view after a failed poll.
Opening the page calls ops_open_ride_assist. For the assigned reviewer,
opening stops the timed handover. Another reviewer must explicitly take
over before acting. Migration 00683 checks the previously displayed owner
in ops_take_ride_assist. Opening this page against a live ride is itself
an operational action.

Migration 00628 provides offers, assignment and changes of service.
An offer can expire. Direct assignment skips app acceptance and needs
a reason. An inactive signal, offline status or a busy driver disables
direct assignment. Service changes can be proposed to the rider or
applied after agreement on WhatsApp. Offer and proposal timing is
configurable through support_offer_ttl_s and support_proposal_ttl_s.
The page uses the expiration returned for each item.

For an active ride, migrations 00660 and 00671 cover assistance and
operator access. AssistActiveRide retains the status and driver seen
when the confirmation opened and includes the displayed total when
completing the ride. A release restarts the search and takes the driver
offline. A completion can charge money. Check ownership transfer, an
expired offer and a changed total using synthetic responses only.
