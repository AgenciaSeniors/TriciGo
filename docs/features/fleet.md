# Fleet ownership in the rider and driver apps

The rider opens `/profile/fleet` from Corporate. The driver's Corporate
entry opens the same `FleetDashboard` directly. Both apps supply their
own navigation, license picker and refresh on focus. No feature flag
gates these screens. The shared add and edit forms have separate route
wrappers at `/profile/add-fleet-driver` and `/profile/edit-fleet`.

## Request and ownership

`useFleetScreen` reads memberships and the owned fleet separately.
An initial failure must not be interpreted as the absence of a fleet.
A member with no owned fleet can open the request form below the cards.
A rejected applicant can review the reason and apply again. Pending and
approved owners get the add and edit buttons. A suspended owner does not.

A request needs a fleet name, city, vehicle type and at least one driver.
Each started row must have a name and a valid Cuban mobile number.
The owner supplies a contact number when the account lacks a suitable one.
`createFleetRequestSubmission` reuses the created account when a later
step fails and the owner retries in the same form. Remounting creates a
new submission session. Check existing status before repeating a request.

## Driver records

`AddFleetDriverForm` saves the member before attempting the optional
license upload. A failed upload can leave a valid member row. Use the
pending review row for attachment recovery. Only active members count
as linked. An invitation record can exist before the driver signs up.
`FleetEditForm` validates the fleet name, city and vehicle selection
before calling `fleetService.updateFleet`.

For synthetic checks, compare pending and suspended owners, a member
without an owned fleet and a failed initial read. Exercise the partial
success case with a stubbed license upload and verify the existing row
survives. No real membership change or invitation is required.
