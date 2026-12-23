# TG-341 · Keep keyboard focus visible in the panel actions menu

[TG-15, item 13](https://edua56621636.atlassian.net/browse/TG-15?focusedCommentId=12753) · [TG-341](https://edua56621636.atlassian.net/browse/TG-341) · Medium severity

On `6f4e9bf2`, the menu correctly moves keyboard focus but suppresses scrolling. On a short viewport, End can leave the first option visible while the last option has focus. In the user detail menu these are two different account actions.

## Scope and plan

1. Render the isolated `ActionsMenu` with the two labels and icons from `/users/[id]`. Use no-op actions and the panel CSS. Measure the focused button against the menu's interior in an offline Chromium session.
2. Add a screen regression for movement to a clipped item, the return path and movement between already visible items. Check that no callback runs.
3. Reveal the focused item by scrolling only the menu. Keep the existing keyboard order, disabled-item handling, focus return and dismissal behavior.
4. Repeat the browser matrix and the existing menu tests. Check types, lint, locale parity and the PR gate.

The component imports React, React DOM and an icon. The users, drivers and places routes supply their own labels, callbacks and permissions. The patch changes only the component's scrolling behavior. It leaves those routes, access checks, API services, action handlers and confirmation dialogs untouched.

## Browser check

Offline Chromium 156 on Linux, 2026-12-19 at 04:44 UTC. The harness used the real component, compiled panel CSS and Spanish, English and Portuguese catalogs. It simulated the two options available to a super admin on the user detail page without a session or service calls.

Open the menu with Enter. Press End, Home, ArrowUp and ArrowDown in sequence. After each key check the intended focus, containment of the whole button within the scrollport, the outer scroll position and the callback count. Escape should return focus to the trigger.

| CSS viewport | Root text size | Theme variants | Movements | Hidden before | Hidden after |
| --- | --- | --- | ---: | ---: | ---: |
| 320 × 160 and 390 × 150 | 200% | Light and dark | 48 | 24 | 0 |
| 320 × 640 and 1280 × 720 | 100% | Light and dark | 48 | 0 | 0 |

At 320 × 160 in Spanish, the menu interior occupied y=25–151. After End the focused button occupied y=145–217. Scrolling only the menu by 66 pixels put the button at y=79–151. No panel scroll or action invocation occurred. Escape returned focus in all configurations.

| Before the fix | After the fix |
| --- | --- |
| ![Focus below the visible first label](tg341/before.png) | ![Focused last action visible after End](tg341/after.png) |

The new jsdom screen regression failed on the original scroll position of zero. With the fix, both new cases and all 25 existing panel action cases passed. Device, assistive technology and signed-in role checks remain pending.
