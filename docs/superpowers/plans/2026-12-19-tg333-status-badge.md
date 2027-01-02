# TG-333 — Shared colored status badges

## Scope

The scheduled ride badge was measured at 1.37:1 on a light card. The
success, error, warning and info labels all use bright foregrounds on
translucent backgrounds. The shared Text component also adds its own color
classes, so class order alone cannot establish what a phone paints.

The passenger rides tab, ride detail, corporate account, devices, help,
referrals and recurring rides import StatusBadge. Driver documents and
referrals import it too. FleetDashboard and FleetMembersList also render
it through passenger fleet and driver corporate. These consumers decide
the status and may call sensitive services. Only the shared presentation
component will change. It receives a label, variant and optional icon and
imports no services. Leave neutral (TG-100) and the separate driver filter
panel (#1706, #1727) out of this patch.

## Steps

1. Render all four variants in both schemes with the driver screen harness.
   Use the app's NativeWind compiler to resolve competing classes and composite
   over a white card or a navy card. Check the label and icon against 4.5:1.
2. Use each existing semantic palette's opaque light and dark tokens.
   Swap them in dark mode and set foregrounds directly to avoid class
   precedence. Keep accessibility names, icon overrides, size and spacing.
3. Repeat the contrast test with the change, then run the related shared UI
   and consumer suites, type checks, lint and locale checks. Verify both apps
   use the same Tailwind configuration.
4. On Android and iPhone, check scheduled rides, document status and the
   other consumers above in both themes, including saved dark on driver.
   Measure screenshots separately from the synthetic rendering checks.
