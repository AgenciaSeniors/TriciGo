# TG-316 · Refresh the article open in the mobile blog

## Reproduction and cause

In either app, open Profile → Blog and select a post. Leave the app while
the article changes, then return. The focus hook reloads the published posts.
The list shows the new copy but the reader still uses the object captured
on tap. The same thing happens when the article leaves the loaded window.
The rider reads all loaded pages again, while the driver reads the latest 20.

## Plan

1. Exercise each real blog screen through the synthetic HTTP adapter. Open an
   article, return to the screen, and verify its body after an edit, a failed
   read and removal from the loaded set. Check the reader stays closed if an
   item reappears or the user dismissed the sheet during a pending read.
2. When accepting a replacement list, reconcile the current selection by ID
   against that list. Leave the choice alone on failed, superseded and
   append reads. Reordering must not change which post the user is reading.
   A post outside the refreshed window can still be published. Close the
   reader without claiming it was deleted or making an extra request.
3. Run both blog suites, type checks, lint, locale parity and the PR gate.
   Leave article data, services, shared sheet behavior and web unchanged.

## Device follow-up

On a test build of each app, use synthetic articles and return from the
background with the reader open. Check body, heading and date after an edit,
the dismissal when the article leaves the loaded set, and recovery after
a network failure. Verify the Android back action and iOS sheet dismissal.
The local focus and press simulations do not exercise a device lifecycle.

## Local evidence

With the new screen cases against d9899c485, 2 of 14 rider cases and 3 of
11 driver cases failed. Both readers retained the old article after an edit
or removal. The driver reader also kept the old body when two refreshes
overlapped. After the change, both blog suites and the related shared
control, empty state and driver About checks passed (22 rider and 21 driver
tests). All reads used synthetic published articles.

Run from each mobile app:

```sh
pnpm exec vitest run --maxWorkers=1 BlogReads driverAbout sharedControls EmptyState
```
