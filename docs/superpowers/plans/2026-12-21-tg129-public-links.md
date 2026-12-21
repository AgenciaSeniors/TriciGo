# TG-129 · F03 · Public service links

[Reservation](https://edua56621636.atlassian.net/browse/TG-129?focusedCommentId=14125)

1. Render all four public pages with the guide and fare reads unavailable. Require a single booking link per page with the correct service and the existing label. Confirm each plain /book URL fails.
2. Store the booking slug in the public service definition. Keep it separate from fare-table vehicles. Delivery may quote multiple vehicles but its booking intent is mensajeria. Auto opens the standard car, Moto opens the standard motorcycle and Triciclo opens the basic tricycle. Pass just that slug to the existing booking URL.
3. Recheck the public service tests, FAQs, layout and metadata. Follow the rendered links in an isolated browser against the local F03 booking candidate with a saved motorcycle. Check the selected service and both endpoints without requesting a ride.

Only the public renderer and its registry change. No change to fare data, eligibility, booking state, links from generic location pages or authentication. This does not fix the signed-out redirect or replace the independent review of the separate booking candidate.
