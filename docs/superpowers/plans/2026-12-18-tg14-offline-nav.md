# TG-14 · Keep home navigation usable during a network loss

## Scope and hypothesis

The web's offline status and sticky header both start at the top edge.
The status has a higher stacking order and may intercept pointer input.
Check the signed-out home page on desktop and phone widths. Use a synthetic
session for additional coverage. Do not contact a live service.

Only the root layout's placement of the warning and header, the warning
itself, and regression coverage are in scope. Keep the header, shared CSS,
theme logic, authentication, active trip, other banners and translations
unchanged. The affected paths have no review area. The nested header and
providers use session and notification services and are read-only here.

## Steps

1. Measure the warning and actual header controls at normal and scrolled
   positions. Use hit testing and a pointer action during the outage.
   Check keyboard focus, repeated loss and recovery. Verify the failure
   against the base using a local browser with fake service responses.
2. If reproduced, let the warning take its natural height and keep the
   navigation and its warning together during scrolling. Do not reserve
   blank space while online. Preserve the live announcement and existing
   network event handling.
3. Repeat the browser cases, including small windows, theme changes and
   recovery. Exercise related web tests, lint, types and translation parity.
   Keep actual device and integrated site checks distinct from the fixture.
