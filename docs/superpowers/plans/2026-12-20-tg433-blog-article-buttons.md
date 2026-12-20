# TG-433 · Open Blog articles with an accessible button

## Goal and scope

Give each article row in Profile → Blog the semantics of its action. It opens a
detail sheet on the same route. Both apps own their own Pressable. The rider
renders a FlatList and the driver uses StaggeredList.

This draft records the diagnosis for [TG-433](https://edua56621636.atlassian.net/browse/TG-433).
Implementation requires independent plan review across the two apps.

## Reproduction

At 16:37 UTC on 2026-12-20, render each 1.8.1 screen in its existing jsdom
screen harness with React Native Web. Set Platform.OS to web. Use a fake
GET for `/rest/v1/blog_posts` returning one published Spanish article with
title “Article”, excerpt “Excerpt”, body “Body” and a valid publication date.

1. After the initial load, find “Article”, focus its closest tab stop and
   verify it is the active element. Inspect the role on that same element.
2. Dispatch bubbling, cancelable keydown and keyup events there with key
   `" "` and code `Space`. Flush the screen and look for “Body”.
3. Repeat on fresh mounts with Enter, then with a click. Keep the target
   and fixture unchanged.

| Build | Rider | Driver |
| --- | --- | --- |
| master `757db753` | No role. Space failed. Enter and click passed. | No role. Space failed. Enter and click passed. |
| #1896 and #1900 together | Same two controls passed. Space failed. | Same two controls passed. Space failed. |

The two translation patches (`00178005` and `c58a2561`) applied in either order
to tree `65f74d6f0ec0373b0bbcb48e026e4f8a36fceda4`. The existing Blog tests
passed on master (14 rider, 11 driver) and together (18 rider, 15 driver).
These temporary probes establish keyboard behavior in the web adapter only.
No native screen reader or hardware keyboard result has been inferred.

React Native Web's PressResponder checks for a button element or button role
when handling Space. Enter passes that check regardless of the row role.
Neither article Pressable currently declares its action.

## Changes after review

1. First reproduce the failure in a new `src/screens/__tests__/blogArticleButtons.screen.test.tsx`
   in each app. Use two distinct articles, focus the second row and check
   its button role and visible title in the accessible name. Check Space,
   Enter and click independently. Verify the second body opens exactly once.
2. Set `accessibilityRole="button"` on the existing row Pressable in
   `apps/client/app/profile/blog.tsx` and `apps/driver/app/profile/blog.tsx`.
   Retain the nested title, summary and date. Keep a single press handler
   so Space and Enter cannot double open the sheet.
3. Recheck both screens after a refresh and a language change with the
   sheet closed. Verify the current title, article identity and body.
   Repeat with the latest translation branches after checking ownership.
4. Run both Blog suites, types and lint. Verify the role, title and single
   activation on Android with TalkBack and iPhone with VoiceOver. Capture
   device, OS, build, date and result, including an external keyboard if
   available. Check Spanish, English and Portuguese with enlarged text.

## Acceptance and risks

Each row exposes one button whose name includes the visible title. Space,
Enter and click open only that article in the adapter. Native tap and assistive
activation must remain available. A new hardcoded label could hide the existing
summary or become stale. Avoid additional keyboard handlers, nested buttons,
new strings or changes to translation fallback, paging, refresh, shared
components, blogService, backend queries and the public website.

## Verification commands for the reviewer

Run at the repository root with dependencies installed.

```sh
rg -n 'onPress=\{\(\) => setSelectedPost|accessibilityRole=' apps/{client,driver}/app/profile/blog.tsx
rg -n 'isButtonish|key === .Enter.' node_modules/react-native-web/src/modules/usePressEvents/PressResponder.js
(cd apps/client && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 BlogReads)
(cd apps/driver && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 BlogReads)
```

## Plan review

`tg-433-blog-article-buttons-plan` is pending. The route and import inventory
maps to `none`. Both apps need changes. The opposite-model runner is missing,
so there is no verdict. Resume with the plan context when the runner is available.
