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

## TG-298 · Reproduction and result

Two presses invoked Web Share twice before the first response. The
second call rejected with InvalidStateError and entered the clipboard
fallback. Canceling the original request then left a copy message.
Without Web Share, repeated presses also scheduled competing writes.

The component now ignores another press while the current operation
is pending. The button exposes that state with aria-disabled and stays
focusable. Success or cancellation of native sharing returns to idle.
Other failures still try the clipboard once. Settling the clipboard
request enables retries whether the copy succeeded or failed.

### Local checks

The following focused command ran against the original component
at `1f02fec4` and the fix.

```sh
cd apps/web
../../node_modules/.bin/vitest run blogShareButton --maxWorkers=1
```

All three regression cases failed before. The combined run with
`tg128ReviewRound1`, `blogPagination` and `untranslatedText` passed
51 tests. Focused lint, web type checking and locale parity passed.

On Linux, Chromium 156 rendered the component with the web styles and
a local font. The post title and URL were synthetic. Replace both
browser APIs with test doubles before mounting the button. Repeat in
light and dark modes at 360 px with touch and 1366 px with mouse.

| Sequence | Before | After |
| --- | --- | --- |
| Keep the first share pending. Reject a duplicate as busy. Cancel the original. | Two share calls and one copy | One share call and no copy |
| Omit Web Share. Press twice before the clipboard answers. | Two writes | One write |
| Reject Web Share as unavailable. Press again while the fallback is pending. | Two writes | One write |

After the clipboard rejection, the URL remains available to copy by
hand. Retrying successfully clears the error. All 12 browser cases
failed on the base and passed with the change.

| After canceling | Before | After |
| --- | --- | --- |
| 360 px | [Unexpected copy](../../qa/tg14/blog-share/before-360.png) | [Idle button](../../qa/tg14/blog-share/after-360.png) |
| 1366 px | [Unexpected copy](../../qa/tg14/blog-share/before-1366.png) | [Idle button](../../qa/tg14/blog-share/after-1366.png) |

The screenshots are crops from the isolated component. No system
clipboard, native share sheet, CMS, external network or device was
used. Device checks and integrated site validation remain pending.
