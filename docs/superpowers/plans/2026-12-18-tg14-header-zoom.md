# TG-14 · Signed-out navigation under text enlargement

## Investigation plan

Start from f2cdfe01. Use the production build locally on /transporte,
with a synthetic backend and a clean signed-out browser. Do not edit
the shared header, CSS, login flow, theme logic or service code. The
header calls auth and notifications and maps to access. Review general
and access checks before testing. Do not submit anything or log in.

1. Measure the hydrated header in Spanish, English and Portuguese.
   Vary viewport width, text size, theme and preference source.
   Compare the initial visible controls with the available width.
2. Use keyboard navigation to open the menu, check its last link and
   return to the trigger. Record horizontal movement separately from
   document overflow. Check an ordinary font size as the control.
3. Capture the failure and its controls. Verify that any proposed
   correction preserves login, themes, menu access and vertical reach.
   Record device and deployed browser checks as pending.
