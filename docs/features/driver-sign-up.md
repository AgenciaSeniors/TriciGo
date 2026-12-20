# Applying to drive

The web page at `/conductores` links to both app stores. Registration
runs in the driver app. The form collects personal details, a vehicle
and supporting documents before the review step. The verified phone
can stay in place. A replacement goes through SMS verification.
A new email address gets a separate verification attempt. Failure
to send that link does not block the application.

Migration 00745 allows a motorcycle or tricycle without a plate. The
vehicle form uses the no-plate option and stores a sentinel for this
case. Cars require a plate. The document step still asks for vehicle
registration. Its label does not change to the purchase invoice wording
used elsewhere. Consult [Driver documents](driver-documents.md) for
the required uploads and retry behavior.

## Submission and recovery

- The in-memory draft and existing uploads can be at different stages.
  A profile in `pending_verification` can already exist before submission.
  The first incomplete step can appear again after a restart.
- Review requires complete personal and vehicle details, five required
  uploads and acceptance of the terms. The operating license slot and
  marketing consent are optional for submission. Uploading a document
  does not verify it.
- `submitForVerification` must return the updated row in
  `under_review`. A write matching no row fails. Approval is a later
  decision. The pending screen checks status again, opens the app on
  approval and offers document correction on rejection. A suspension
  takes the driver to a different message with a support action.

In local fixtures, resume with a missing document, check the terms
gate and simulate a failed submission or status read. Do not upload
real documents or trigger a verification message.
