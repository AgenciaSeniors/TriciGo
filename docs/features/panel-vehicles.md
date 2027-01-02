# Vehicle review queue

The `/vehicle-review` page and the driver detail share
`VehicleReviewCard`. Admins, super admins and operators have
`drivers.review`. Marketing has no queue route. The queue depends
on migration 00745, with no additional feature switch. Missing RPCs
indicate an unavailable feature, distinct from an empty queue.

## Queue and documents

`ops_vehicles(NULL)` lists pending vehicles and approved vehicles with
an unconfirmed real plate, oldest first, for approved or suspended
drivers. Removed vehicles stay out. With a driver ID the same function
returns that driver's vehicles, including removed ones. An applicant's
vehicle goes through the profile review.

The card shows the newest document of each type. A pending vehicle
needs both a vehicle photo and a registration document to enable
approval. For a vehicle without a plate the purchase invoice can fill
the registration slot. A missing document and a failed preview require
different follow-up. A silent refresh failure leaves the previous cards
on screen with a warning.

## Decisions

`ops_review_vehicle` checks the review token for the card the reviewer
saw. After a stale response inspect the refreshed card before deciding.
A rejection needs a trimmed reason of at least three characters. The
driver can read it. A plate confirmation uses the approve decision on
an already approved vehicle. That card offers no rejection. Check the
registration and other accounts sharing the plate before confirmation.

Use local fixtures for pending, unconfirmed, unavailable and changed
cards. Check a missing photo, a vehicle without a plate and the case
where approval also selects the vehicle. Keep decisions and notices
inside the test backend.
