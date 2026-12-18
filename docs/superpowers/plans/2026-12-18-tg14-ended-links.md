# TG-14 item 5 — signed-out shared trip links

1. Reuse the local standalone web build with its synthetic API URL on
   the same loopback port. Intercept REST calls in a fresh browser context
   and block external network traffic. Keep the production CSP intact.
2. Visit the current shared page and the old ride and delivery routes.
   Check an unavailable link, completed, canceled and disputed passenger
   rides, and the final delivery status. Compare Spanish messages and
   check width and system themes at 360 and 1366 CSS pixels.
3. Confirm each case depends on the right status with intentionally wrong
   synthetic responses in a disposable test copy. Run the correct fixtures,
   existing web tracking tests, type checks and PR gate. Record the browser,
   actual outcomes and limits in TG-14.

Use a made-up link and no account, real trip, SMS or external services.
No changes to app behavior, maps, tracking endpoints or redirect rules.
