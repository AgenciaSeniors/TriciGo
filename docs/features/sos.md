# SOS from a trip or a driver profile

## Controls and their limits

- Passenger app, active ride. The floating SOS asks for confirmation.
  In the Safety sheet, holding the control for two seconds activates
  it directly. Releasing early cancels the timer. The profile safety
  center has direct service numbers.
- Passenger web, signed-in tracking. The SOS confirmation is available
  in accepted, driver en route, arrived at pickup and in progress states.
  The safety center explains SOS. Its service links are direct calls.
- Driver app. The trip toolbar and the safety center both ask for
  confirmation. The safety center can request a contact broadcast and
  open the dialer without a trip. It skips the incident insert then.
  In the trip view a missing reporter ID skips both network actions.

Each flow requests the phone handler for 106 independently of network
success. The app cannot establish whether a call connected. The contact
broadcast and report are separate attempts. A location may be unavailable.
The passenger flow can fall back from vehicle position to pickup.
A message can therefore describe a different place from the caller's.

## Server and panel

`broadcast-emergency` uses the caller's contacts with automatic sharing
or emergency status. A successful provider response cannot confirm
receipt. The incident trigger also attempts SMS (00475). The limits for
ordinary overseas trip updates in 00743 exclude SOS. On a guest ride
when the requester is absent, the requester flow skips the direct
broadcast. The service and 00771 also guard the two contact paths.
The driver's SOS stays independent.

`createSOSReport` inserts a critical open SOS for a ride. Migration
00668 adds a staff push to active admins, super admins and operators
except the reporter, throttled per reporter for 60 seconds. Test
accounts can still generate a staff alert. The panel banner and bell
share `useSosAlerts`, which refreshes on reconnect. A single banner
links to the incident. Multiple alerts link to the open list. Moving
a case to investigation removes it from open alerts. List rows have
no detail link. The bell links directly to each active SOS.

Admins and operators have the case action controls. The server checks
the expected status in `ops_update_incident` (00673). Marketing has a
read-only incident view without staff alerts, evidence or resolution
notes. Neither a status change nor an empty banner proves a response
by emergency services.

For local checks, intercept the dialer and all network actions. Compare
a short press with a full hold, a declined confirmation, a guest trip,
a missing GPS position and a failed report. Use synthetic incident rows
to compare the three statuses and four panel roles. Never submit an
actual SOS for a check.
