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

An invitation is saved by `change_fleet` (00885). The form chooses its id,
so sending it again, also corrected, is the same invitation until TriciGo
reviews it. Inviting a rejected driver again takes the old row out in the
same step. `AddFleetDriverForm` saves the member before attempting the optional
license upload. A failed upload can leave a valid member row. Use the
pending review row for attachment recovery. Only active members count
as linked. An invitation record can exist before the driver signs up.
`FleetEditForm` validates the fleet name, city and vehicle selection
before calling `fleetService.updateFleet`.

## Requests that arrive late

A request with no answer can still be on its way, and the service sends it
once more by itself. So every write can reach the server twice, and the first
copy can arrive after something newer. What decides is always the server:

| What is sent | Known by | A copy that arrives late |
|---|---|---|
| A request for a fleet (`submit_fleet_request`) | the id of the request and its receipt | writes nothing: `sent`, `sent_before` or `over` |
| A driver invited, invited again or corrected (`change_fleet`, `invite`) | the version of the fleet | writes nothing: `changed` |
| The data of the fleet and the name of its company (`details`) | the version of the fleet | writes nothing: `changed` |
| The photo saved with a driver (`license`) | the version of the fleet | writes nothing: `changed` |
| A driver taken out (`remove`) | the version of the fleet | writes nothing: `changed` |
| The file of a licence (`storage-upload`) | a name of its own per upload, never replaced | answers that it exists; nobody's photo changes |
| The SMS of an invitation (`resend_fleet_invite`, 00676) | 24 hours between two and three per number | `too_soon`: no second SMS |
| Leaving a fleet (`leave_fleet`, corrected by 00885) | the membership, and only while it is active | changes nothing, also if the driver is back with another one |
| A review of TriciGo (`ops_review_fleet_member`, `ops_review_fleet_account`) | the row or the status that was on the screen | refused: it is not that one any more |

The version is `driver_fleets.last_change`: the id of the last change of the
owner, drivers included. A change says on which versions it was made
(`p_seen`): the one this app read and every change it sent after, answered or
not. It is written only on one of those, and then its own id is the version.
Any old copy is on an older one. The same copy with nothing after it is
answered as done.

- `fleetService` keeps the versions per fleet and sends one change at a time.
  It learns a version only from a read that ended with its drivers.
- What depends on what the screen shows (the data, a driver taken out, a
  photo) carries the version on the screen. A change made from another device
  is `FLEET_CHANGED`: the screen says so and reads again, and nothing is
  written until it shows the fleet as it is.
- The form of the data then follows the fleet in every field the owner did not
  touch, and keeps what they typed (`rebaseFleetEditForm`).
- After its data are saved, a form opened on the ones of before is refused too.
- An invitation refused because its number has a place is over: a copy of it
  does not come in when that driver is turned down.
- What is written without `change_fleet` (the installed apps, the panel) moves
  the version too. A review does not, and it has its own rule (00600).

For synthetic checks, compare pending and suspended owners, a member
without an owned fleet and a failed initial read. Exercise the partial
success case with a stubbed license upload and verify the existing row
survives. No real membership change or invitation is required.
