# TG-75 · Keep store review accounts out of QA rounds

Run this check before using a device for a round, including a store build.
Apply it separately to each rider, driver and helper account. Store review
accounts can also carry the test flag (TG-143). Never use them for a QA
round.

## Before the first action

1. Confirm with the round coordinator that the assigned fixture is synthetic,
   marked for testing and dedicated to QA. A familiar name, saved session
   or successful previous round cannot establish its purpose. If its purpose
   is unknown, request a dedicated QA fixture and leave this one untouched.
2. Check the handoff for the same role on other devices. The coordinator
   must confirm exclusive use for this round. A different device, role or
   Jira ticket does not make an occupied fixture free.
3. Match the local test profile to the assignment using the existing
   handoff. If a previous session is present and cannot be matched, stop
   before opening personal screens, capturing evidence or running a helper.
   Do not explore the account to identify it. Use a separate QA workspace
   with a confirmed assignment.
4. Repeat the check after a restart, profile switch or device handoff.
   This applies to profile edits, saved places, wallet activity and ride
   requests alike. A test ride also needs a confirmed QA counterpart.
   Keep the separate dispatch checks in section 4 of the
   [round guide](guia-rondas.md).

## Offline rehearsal

Use the synthetic cases below without opening an app. **Free** means
no other round holds the fixture. **Match** means the workspace matches
the current assignment. **Continue** means proceed to the remaining
round checks. It grants no permission to perform a transaction.

| Scenario | Test flag | Purpose | Allocation | Workspace | Outcome |
| --- | --- | --- | --- | --- | --- |
| Assigned fixture | Yes | QA | Free | Match | Continue |
| Reviewer fixture | Yes | Store | Free | Match | Stop |
| Test flag only | Yes | Unknown | Free | Match | Stop |
| Unknown account | Unknown | Unknown | Free | Unknown | Stop |
| Another device has it | Yes | QA | Busy | Match | Stop |
| Different profile restored | Yes | QA | Free | Mismatch | Stop |
| Previous session unclear | Yes | QA | Free | Unknown | Stop |
| Missing test designation | No | QA | Free | Match | Stop |

Every required check must pass. Treat any other missing or conflicting
information as **Stop**, even if the other role passed.

## If a check fails

Record the blocked step as **not tested**. If a write might already have
occurred, stop further actions and notify the coordinator of the affected
surface and time window. Do not repeat, reverse or clean up the action.
Keep any decision on existing store data separate under TG-75.

For handoff, record the round, role, check result and whether the coordinator
has confirmed release. Keep names, account identifiers and screenshots of
private content out of the report. The next round must confirm its own
assignment even after a release.
