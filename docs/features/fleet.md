# Fleet ownership in the apps and the web

The rider opens `/profile/fleet` from Corporate. The driver's Corporate
entry opens the same `FleetDashboard` directly. Both apps supply their
own navigation, license picker and refresh on focus. No feature flag
gates these screens. The shared add and edit forms have separate route
wrappers at `/profile/add-fleet-driver` and `/profile/edit-fleet`.
The web has its own screens at `/profile/fleet`
(`apps/web/src/components/fleet/`), over the same services and rules.

## Request and ownership

`useFleetScreen` reads memberships and the owned fleet separately.
An initial failure must not be interpreted as the absence of a fleet.
A member with no owned fleet can open the request form below the cards.
A rejected applicant can review the reason and apply again. Pending and
approved owners get the add and edit buttons. A suspended owner does not.

A request needs a fleet name, city, vehicle type and at least one driver.
Each started row must have a name and a valid Cuban mobile number.
The owner supplies a contact number when the account lacks a suitable one.

The company, the fleet and its drivers are saved in one transaction by
`submit_fleet_request` (00885), so a request is there whole or not at all.
`createFleetRequestSubmission` keeps an id for the request on the phone or
in the browser, and every try carries it. What arrived is never written
again: with the same data the server answers `sent`, and with other data, or
when the person already has a fleet that was not rejected, `sent_before`; the
form then shows the fleet, where it can be corrected. A rejected request is
`over`, and the next one gets a new id. Never decide from the rows whether a
request arrived: an owner can take every driver out of a fleet.

## Driver records

`invite_fleet_driver` (00885) saves an invitation. The form chooses its id,
so sending it again, also corrected, is the same invitation until TriciGo
reviews it. Inviting a rejected driver again takes the old row out in the
same step. `AddFleetDriverForm` saves the member before attempting the optional
license upload. A failed upload can leave a valid member row. Use the
pending review row for attachment recovery. Only active members count
as linked. An invitation record can exist before the driver signs up.
`FleetEditForm` validates the fleet name, city and vehicle selection
before calling `fleetService.updateFleet`.

For synthetic checks, compare pending and suspended owners, a member
without an owned fleet and a failed initial read. Exercise the partial
success case with a stubbed license upload and verify the existing row
survives. No real membership change or invitation is required.
