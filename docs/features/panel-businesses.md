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
