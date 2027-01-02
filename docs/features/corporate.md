# Company travel and the driver Corporate entry

The rider profile opens the company travel dashboard at `/profile/corporate`.
The driver app uses the same path for `FleetDashboard`. It passes the driver
profile's user ID to `useFleetScreen`. The driver article describes the
membership cards on that screen. The separate fleet article covers owner
actions. Neither screen requires a feature flag.

## Company requests

The public web page `/empresas` links to `/empresas/registro`. The registration
page requires a session and links back to `/profile/corporate` after submission.
The app and both web forms use `corporateRequestFlow`. Each open form
retains a request ID for its applicant, including when another browser
tab has already received the result. The two web routes share a stored
pointer in the same browser. A fresh request on another device can have
a different ID. The company name alone does not identify a retry.

`corporateService.submitClientRequest` checks the current user and calls
`submit_corporate_client_request_keyed` (00793). The server binds the
applicant and request ID to the normalized input and the resulting
account. The first submission uses the registration transaction from
00791. A retry with the same input returns that account. Changed input
under the same ID triggers a conflict. The client never retries through
the unkeyed function if 00793 is unavailable. The contact, sector,
size, monthly rides, payment, invoice and comments are saved with the
request (00796, TG-251). An admin sees them on the company page while the
request is pending.

On reopening, `get_corporate_client_request_receipt` can recover the
original result. An unreadable local pointer stops submission. A failed
status refresh after confirmed receipt keeps the result visible. A late
answer after an account switch must stay hidden from the new applicant.

Run the synthetic replay screens without a live submission.

```sh
(cd apps/client && ../../node_modules/.bin/vitest run --maxWorkers=1 companyRequestReplay.screen corporateRequestForm.screen)
(cd apps/web && ../../node_modules/.bin/vitest run --maxWorkers=1 companyRequestReplay.screen)
```

`getMyAccounts` returns approved companies for active employee memberships.
The request view appears in the absence of approved memberships.
`getRequestStatus` excludes fleet accounts. An unavailable read can also
yield null, so seeing a form does not prove a previous submission failed.
A rejected applicant sees the reason when present and an empty form below
it, in the rider app and in the web profile, to send the request again.

## Paying a ride from the company

The booking sheet of the rider app (`PayerChoice`, TG-486) and web `/book` let
whoever works for an approved company choose who pays ("Cobrar a"). Every
trip starts paid by the rider. A company ride is prepaid: the company
balance has to cover the estimate, counting the rides already in progress
(00625).

`corporateRideRefusal` (`@tricigo/utils`) is the one rule for why a company
would not pay by its own limits: kind of ride, cap, month and hours (Cuba's,
at the time the ride is for; the server does not check them). `createRide`
asks it, and so does the app, which writes the reason by the button before
the request (`corporatePayerProblem`). Only the server knows the balance
and what the rides under way take of the month
(`tg_rides_validate_corporate`), so for those the tap asks it.

```sh
(cd apps/client && ../../node_modules/.bin/vitest run --project screens corporatePayer.screen)
```

## Removing an employee, or suspending the company

A person's open rides are decided by the database (00855, TG-492), not by
the screen that removes them:

- With a driver assigned or under way, the ride goes on and the company
  pays it.
- Without a driver, scheduled or searching, it is canceled with the reason
  `company_no_longer_pays`. That frees the money it held, and the person
  gets a push and an SMS. It never becomes a ride they pay.
- If its driver leaves it later, `dispatch_ride` cancels it instead of
  offering it to others. If the driver only lost signal, it waits for
  them like any other ride (00686).

The app and the web read `corporate_open_rides` first and show both
numbers in the question. `remove_corporate_employee` removes the person
only if those are still the numbers; if a driver took one meanwhile it
answers `rides_changed`, and the screen asks again. Older builds remove
with a plain update of `is_active`, and the same rule runs. On a server
without 00855 the screens show no numbers and remove as before.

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
