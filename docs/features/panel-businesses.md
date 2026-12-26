# Company accounts and fleet invitations

The panel exposes /businesses and /businesses/[id] to admins, super
admins and operators. No feature flag is required. The role map in
packages/utils/src/adminPanelAccess.ts gives all three fleets.review.
Only admins and super admins have corporate.clients for ordinary account
decisions, suspension, reactivation and commission changes.

corporateService.listDirectoryPage shows 20 rows ordered by creation time
descending. It asks for one row more to know whether another page exists,
so "Siguiente" is off on the last page, also when it is full. Changing the
status tab resets the page. The detail view requests up to 50 employees
and 20 rides, plus the balance and fleet membership. The employee count
is the length of that result. The commission field accepts 0 through 15
percent. An empty value restores the general rate.

Suspending an approved company cancels its rides without a driver and
tells whoever asked for them; it still pays the rides that have one
(00855, TG-492). The window shows both numbers, from
`corporateService.getOpenRides`. A count that failed says so and does not
stop the suspension: the database applies the rule on its own.

For a pending request that is not a fleet, `BusinessRequestDetails` shows
what the applicant wrote in the form (00796). It needs corporate.clients,
so the operator does not see it. Requests sent before 00796 have no details.

The Flota badge and review section use is_fleet_owner or a linked
driver_fleets row. The account handlers use onboardingService.reviewFleetAccount
only for a linked fleet. A flag alone can expose the section without
providing a reviewable fleet. The ordinary path uses corporateService.
The company buttons act on the account. FleetReview handles each pending
invitation separately. Its heading, driver status and action labels
remain in Spanish in all locales.

A company request loses its contact data when it is decided (TG-251).
The trigger corporate_accounts_close_request (00812) erases the row of
corporate_request_details in the transaction that approves or rejects the
account, and leaves the decision, its time and its author. An approved
company keeps the phone and the email of corporate_accounts, because the
invoice and the company screens use them. A rejected one loses both, and
contact_erased says so in the row. Fleets keep their contact. The name and
the tax ID of the account stay, and so does the digest of the request in
corporate_request_receipts (00793), which no client reads.
The owner of a rejected company can still update the account. The trigger
refuses a phone or an email written back into it, with the same DETAIL. The
only screen that does it is the fleet form sent again after its first try
failed half way: it shows that text, and opened again it is a new request.
A request is decided once, whoever writes. The same trigger refuses, with
DETAIL corporate_request_decided, any other status for a rejected account,
and anything but suspended and approved for an approved one. That covers a
tab of the panel from before 00812, which writes by id alone, and two people
deciding at the same time. Suspending, reactivating and deleting the account
of the applicant work as before. To erase the contact of approved companies too, change
the constant c_erase_contact_on of _close_corporate_request.
approveAccount and rejectAccount only act on a pending account. Otherwise
they throw account_changed and the page loads the account again. They call
admin_decide_corporate_request (00812), which writes the decision and its
row in admin_actions in one transaction. The same person who repeats the
same decision, because the answer was lost, gets the same answer. Without
the migration they write both from the client, as before.
suspendAccount and reactivateAccount throw NOTHING_WRITTEN when the update
answers without the row.
get_corporate_request_details answers the form of a pending request or the
decision of a resolved one, to admins only. A pending answer carries
erased_on_decision from 00812 on. Without it the page does not say that
anything is erased.
If the details say that the request was decided and the account on the page
is still pending, the page hides the contact and the buttons at once and
reads the account again, once on its own. If that read fails, they stay
hidden next to a retry button. It does the same after an action whose
answer did not arrive: any error that is not a refusal of the server means
that it may have been written.
In the directory, Borrado appears only for a rejected company without a
fleet that has neither phone nor email. Any other blank contact is a dash.

Migration 00672 defines ops_review_fleet_account and ops_review_fleet_member.
The former checks the linked fleet, expected pending status and reviewer
relationship to the account. The latter compares the invitation with
the fields shown to the reviewer. Both require at least three trimmed
characters for a rejection. On FLEET_MEMBER_CHANGED the component
reloads the invitations and prompts the reviewer to check the changes.
The panel asks the same of every company, fleet or not, to reject or to
suspend it (`isReasonValid`): the button stays off without a reason, and
the reason is sent without the spaces around it. A rejected company reads
its reason in the app and on the web.

For an offline check, compare a pending ordinary account and a linked
fleet for both roles. Include a pending driver on an approved account,
then change the synthetic invitation between display and review. Check
that the stale decision is discarded. No account, document or balance
was accessed in production for these guides.
