# Settings hub and administrative controls

Admins and super admins can open the settings hub and its automation,
feature flag and platform configuration pages. The experiments page still
exists at its address, but the hub no longer links to it (TG-138). Operators and
marketing cannot open these five routes. The operator's weather page
is a separate exception. No feature flag gates this group of screens.

## Viewing and saving

The three editable pages use `useIsSuperAdmin` for write controls.
The provider supplies the current panel role. The hook is a UI guard.
The database policies in migration 00292 separately restrict writes.

- Automation reads platform values through `adminService`. Boolean true
  and the string "true" both render as on. Each switch writes immediately.
  Thresholds have a separate save button. The form rejects empty,
  nonfinite and nonpositive input. Driver approval has no threshold. The
  rules with one count hours.
- The flags page lists `feature_flags` by key. Creation defaults to off.
  An existing switch opens a confirmation before the optimistic update.
  The dialog names the key, describes the scope and offers the opposite
  state. Cancel closes it without a write. A reported write failure
  reverts the displayed value. Migration 00790 removes obsolete flags.
  The page no longer labels legacy rows as having no readers. A row
  alone cannot establish whether an installed client reads the flag.
- Platform configuration saves one changed key at a time. Some values
  are read-only. The separate driver invitation opens audience
  confirmation and can send a push through `notificationService`.
  Saving an ordinary row does not send that invitation.

## Pricing experiments

The experiments page reads `pricing_experiments` newest first without
an active-only filter. It displays conversions divided by rides as a
percentage to one decimal place. Zero rides produce a dash. The page
does not distinguish an empty response from a failed read with no data.
There are no controls for changing experiments on this page.

## Local checks

Checked the five routes against all four panel roles with the local
route guard. For a mocked screen exercise compare admin and super admin
save controls, a zero threshold and a variant with zero rides. Include
both switch states and a legacy flag in the fixture. An admin sees
disabled switches. For a super admin, cancel each dialog and verify
that neither state changes and no write occurs. Keep account, write
and messaging calls mocked.
