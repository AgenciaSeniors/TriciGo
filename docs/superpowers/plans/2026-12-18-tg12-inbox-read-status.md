# TG-12 · Driver inbox when only the count succeeds

Use the existing driver inbox failure harness on f9456756. Simulate the
list and count separately. Never deliver push messages or use a live account.

1. Keep a successful empty read as a control. Return HTTP 503 for the list
   with a successful count of one. Repeat with a successful count of zero.
   Capture the visible state before refreshing, including the empty text,
   badge and any guidance about unseen messages.
2. Verify that manual refresh can replace a failed page with a successful
   read. Recheck the visible message, account count and stored page. Confirm
   the new checks catch a broken refresh in an isolated copy.
3. Keep any failing state assertion as a reproducible case for independent
   access review. Do not edit the route, shared service, count, store or
   passenger inbox. Run the driver checks. Device and push checks stay open.
