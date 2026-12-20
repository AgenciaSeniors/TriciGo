# Ride disputes

The rider app and web offer formal disputes on completed rides with no
existing dispute when `formal_disputes_enabled` is on (00039). When off, the
app routes the issue to Help with `newTicket=ride_issue` and the ride ID.
The web hides the link. An existing dispute can still appear in the details
of a completed or disputed ride. A support request is a separate workflow.

Both rider forms trim the description and accept up to four optional images.
The forms check for a reason and nonblank text. The shared
`createDisputeSchema` in `packages/api/src/schemas.ts` enforces 10 to 2,000
characters in the service, after any evidence uploads. The driver can read
the description. Use synthetic text and images for testing.

`disputeService.createDispute` inserts into `ride_disputes` and separately
requests a ride status update. The server determines the respondent, initial
status, priority and deadlines (00607). The ride guard permits the transition
from completed to disputed for the opener of an open dispute (00634).
Check the dispute record itself when verifying submission.

The driver trip detail offers a response for an open dispute without
`respondent_replied_at`. This path checks the record independently of the
rider flag. The response form loads the claim via `getDisputeById` and sends
text only. `respondToDispute` scopes the update to the respondent and requests
`under_review` (00400). A reply does not decide the outcome. Case handling
and refund processing are separate (00673 and `process_dispute_refund`).

On a test build, check both flag states and the existing-case view. Try
nine and ten characters, then verify that a fifth image cannot be added.
Reload both ride details after a driver reply and check that the response
action is gone and the rider sees the updated status.
