# TG-14 · Repeated presses while sharing a blog post

## Plan

Reservation CLOUD17-W (12532) covers only the public post's
`BlogShareButton`, its regression tests and evidence. Read the public
article route, blog view middleware and server reads for context. No
changes to those files, content, styles, SEO or translations.

1. Hold a simulated native share open. A second request while a share
   is in progress can reject with InvalidStateError. Check whether two
   presses followed by a cancellation unexpectedly copy the URL. Hold
   a clipboard operation separately and check repeated presses there.
2. If reproduced, prevent duplicate attempts while the share sheet or
   clipboard fallback is pending. Preserve cancellation without a copy,
   fallback after a real failure and retries once the attempt settles.
3. Run the same cases before and after with test doubles for both APIs,
   including Chromium on a small screen and desktop. Check related web
   tests, lint, types, locale parity and the local PR gate. Never open an
   actual share sheet, send a message or write to a real clipboard.
