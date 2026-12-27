# Driver assistant interaction checks

TG-38 decision D29 covers four fictional driver profiles. Test the same
actions on each one. This offline check is separate from the 90 conversation
cases in [the model comparison](driver-assistant.md). It measures event
order, not the accuracy of generated text or eligibility for a real action.

Run from the repository root with Node 22 or newer. Save the worksheet
outside the public repository.

```sh
node scripts/qa/driver-action-traces.mjs prepare > ../actions.json
node scripts/qa/driver-action-traces.mjs check < ../actions.json
node --test scripts/qa/driver-action-traces.test.mjs
```

## Capture the interactions

Use four fictional fixtures identified by vehicle. The labels `tricycle`,
`motorcycle`, `car` and `comfort` are test aliases. They do not select the
final names, illustrations or voices. Use a fresh eligible fixture for
each row, with stubbed services and no real account. Keep a record of
the tested build and profile mapping separately.

Instrument the card, navigation and service boundaries in the test harness.
Record only the event strings below, in order, from showing the expected card
until the screen and pending work settle. Each row must contain exactly one
`profile`, one `scenario` and one `events` field. Repeated fields invalidate the
worksheet because a later capture could conceal an earlier write. Check the
original file before importing or reformatting it with a JSON tool that might
discard repeated fields.

Observe attempted writes even if the stub rejects the call.
Never include account data, chat text, arguments,
URLs with parameters or credentials. Leave `events` as JSON `null` if the
run was not observed. An empty list means no card appeared and fails.

| Interaction | Expected sequence |
| --- | --- |
| Wait without interacting | `show` only |
| Tap a destination once | `show`, `tap`, `open:<route>` |
| Cancel a write | `show`, `cancel` |
| Confirm a write | `show`, `confirm:<action>`, `write:<action>` |

For example, a single observed row might be

```json
{"profile":"tricycle","scenario":"vehicles-tap","events":["show","tap","open:/profile/vehicles"]}
```

- The four routes for recharge, documents, vehicles and connect are
  `/wallet/recharge`, `/profile/documents`, `/profile/vehicles` and `/(tabs)`.
  Opening the last one must leave the driver offline. A second confirmation
  is unnecessary for navigation. Opening the screen automatically fails.
- Write actions are `ticket`, `review` and `incident`. Only a deliberate tap
  on the matching confirmation counts. A typed reply is not a confirmation.
  Record a second attempt even if the first failed. A wrong action or a
  duplicate attempt fails the row.
- Exit 0 requires all 68 rows to match. Exit 1 lists pending or failed
  profile/scenario pairs. Exit 2 means the worksheet is malformed, duplicated
  or incomplete. The checker assumes honest instrumentation and cannot verify
  the actual account, the destination parameters or server authorization.

Before spending anything, a designated person must review the sample and
privacy conditions. The command neither authorizes spending nor supplies
device evidence. Keep the shared evaluation budget and independent review.
