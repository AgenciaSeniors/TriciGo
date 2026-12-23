# Checking user records by role

The People menu opens `/users`. All four roles in
`packages/utils/src/adminPanelAccess.ts` may open that list and
`/users/[id]`. The help inventory combines both administrator roles.
There is no rollout flag.

## List and profile

The page calls `adminService.getUsersPage` and `getUsersTotal`.
The Team tab matches all four panel roles. The passenger tab selects
the customer role. It can include someone with an unfinished driver
application. Passenger campaigns exclude driver profiles under
migration 00787. Directory membership alone cannot establish campaign
eligibility or consent.

Search covers names, phones and real email addresses. Dates use account
creation in Havana calendar days. The CSV uses the currently loaded
rows. The detail page has its own ride counts independent of the list
dates. The driver link resolves the account to a driver profile through
`panel_driver_profiles`. The two IDs serve different routes.

## Controls and offline check

Marketing gets `UserDetailReadOnly` and `panelReadService.getUserDetail`.
The screen shows activity totals without wallet entries or account
actions. Spending is unavailable even in the full detail. Admins and
operators use `adminService.getUserDetail`. Operators cannot adjust a
wallet. Account blocks and reversals require a reason. Canceling open
passenger rides is a separate opt-in with independent outcomes.
Blocking panel staff and overriding loyalty levels require super admin.

Recheck with synthetic accounts in `userDirectoryFilters.screen.test.tsx`
and `panelRecords.screen.test.tsx`. Compare a passenger with a pending
driver profile against a panel staff member. Check the passenger and
team tabs, then open the passenger record with each role. Leave all
dialogs closed. No export or account change is required.
