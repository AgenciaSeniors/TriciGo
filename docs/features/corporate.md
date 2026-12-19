# Company travel and the driver Corporate entry

The rider profile opens the company travel dashboard at `/profile/corporate`.
The driver app uses the same path for `FleetDashboard`. It passes the driver
profile's user ID to `useFleetScreen`. The driver article describes the
membership cards on that screen. The separate fleet article covers owner
actions. Neither screen requires a feature flag.

## Company requests

The public web page `/empresas` links to `/empresas/registro`. The registration
page requires a session and links back to `/profile/corporate` after submission.
The app and both web forms call `corporateService.submitClientRequest` with
the user who opened the draft. The service checks that the user still matches
and calls `submit_corporate_client_request` (00791). The guides cover the
required company name, contact phone, sector and size. Persistence of
optional details is outside these instructions pending TG-251.

A lost confirmation is ambiguous. The request might have committed.
TG-273 tracks a second record when the applicant retries after a lost
success response. Check the request list first. A missing row during a
connection failure is inconclusive. Use the companyRequestReplay fixtures
with TG273_REPLAY=1 to verify the current behavior without real submissions.
This guide does not assume idempotent retries.

`getMyAccounts` returns approved companies for active employee memberships.
The request view appears in the absence of approved memberships.
`getRequestStatus` excludes fleet accounts. An unavailable read can also
yield null, so seeing a form does not prove a previous submission failed.
A rejected applicant can review the reason when present and correct the
request in the web profile. The rider app can show the reason without
displaying another form.

## Role checks

The rider app resolves the employee role per account. Policy editing,
billing and employee changes require the company admin role. A visible
employee list alone does not grant those actions. No payment, invoice or
policy operation is part of these checks.

For a synthetic check, compare a pending application with an approved
membership and verify that a linked fleet does not replace the rider's
company. On the driver side, check a membership with a missing fleet name.
The fallback card omits the owner label. Leaving requires confirmation
and is available for active, approved or pending-signup memberships.
