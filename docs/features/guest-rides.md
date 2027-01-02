# Booking for someone else

## Availability and eligibility

TG-10 is staged. The booking screens read the JSON boolean
`platform_config.guest_rides_enabled` and default to off on a failed read.
Migration 00769 also installs the `rides_guest_booking_rollout` constraint.
While it exists the server rejects guest bookings regardless of the switch.
The migration reserves the contact-column permissions and Realtime publication
changes for a later rollout after legacy readers are compatible. Check both
gates before publication. The repository does not establish live availability.

The rider home and web booking forms use `allowsGuestRide`. A guest booking
is an immediate passenger ride paid with cash or TriciCoin. No cargo, scheduled,
pooled, split or corporate rides. The booking customer can have one ordinary
and one guest ride active at once. Cargo uses the ordinary slot. The passenger
name is trimmed, whitespace is collapsed and the limit is 60 characters.
The phone must be a Cuban mobile or an explicit international number. The
contact and `requester_rides_along = false` are fixed at booking (00769).

## Who receives what

- The requester remains the customer for payment, chat, cancellation and
  review. Cash is collected from the passenger. The booking account supplies
  the wallet. A tracking link does not grant control of the booking.
- The active driver home renders `DriverTripView`. It loads a short passenger
  name and the available call targets via `rideService.getGuestPickupContact`,
  combining `get_ride_guest_details` and `get_ride_contact_info`. It checks
  ride, driver and active status again before displaying the result. Pickup
  location sharing from the requester's device is skipped on guest rides.
- On the first transition from searching to accepted, 00770 can queue an SMS
  to the passenger with the driver, vehicle, plate and tracking link. Daily
  queue limits are three per requester and two per destination number, by
  UTC day. These are SMS limits, not booking limits. The send-sms function
  claims the event only for a still-valid acceptance while accepted or en
  route to pickup. Reassignment, missing data or delivery failure can leave
  the passenger without an SMS.
- Migration 00771 skips automatic trusted-contact alerts for the requester
  at acceptance and completion and on a requester SOS for this ride.
  It leaves driver SOS behavior unchanged.

In an isolated test setup check the disabled path, same-slot conflicts and
both active trips. Verify that switching trips clears the previous contact
card. Use a stub SMS provider to check the destination, caps and reassignment.
Keep names, phone numbers and tracking links out of test evidence.
