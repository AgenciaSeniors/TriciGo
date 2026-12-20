# TG-388 · Keep Contact links visible when tabbing backwards

[Reservation](https://edua56621636.atlassian.net/browse/TG-388?focusedCommentId=13212) · [TG-14, point 1](https://edua56621636.atlassian.net/browse/TG-14?focusedCommentId=13214)

## Plan

1. Reproduce with the guest header and footer around the public contact page. From the last header control, Tab through email, phone and the first footer link. Shift+Tab back through phone and email, waiting for each scroll. Check focus, link bounds and the element above each line's center.
2. Add a regression for both contact links to `contactPage.test.tsx`. Run `pnpm exec vitest run contactPage` before and after the change.
3. Use local scroll margins to account for the wrapped header above and the outer edge of the focus ring below. Keep the same visible text, optional line break, links and keyboard order.
4. Repeat in light and dark themes at different text sizes and viewport dimensions. Check the earlier contact tests, public sections, types, lint and translation parity.

The header and footer are test fixtures only. No changes to global styles, authentication, navigation, destinations or browser permissions.

## Browser results

In Chromium 156 on Linux, render the server markup for Contact, the guest header and the footer with the real CSS, local assets and Spanish labels. The harness modeled a settled guest session with the menu closed, no network or consent banner. It used the sticky grid from the layout. Check the body links with the keyboard without activating email or telephone.

At 360 × 800 with a 24px root, the guest header occupied the top 134.6px. After returning from the footer, the focused email was entirely behind it at 80.1–108.1px. Hit testing its center returned a header element. With the local scroll margins it sat at 224.1–252.1px, with the focus ring in view. These captures show the top of the viewport after smooth scrolling finished.

| System preference | Before | After |
| --- | --- | --- |
| Light | [Hidden](tg388/before-light.png) | [Visible](tg388/after-light.png) |
| Dark | [Hidden](tg388/before-dark.png) | [Visible](tg388/after-dark.png) |

The global scroll padding is 80px. The additional top margin allows for the taller wrapped bar as text grows, capped at 35% of viewport height for short windows. The bottom margin covers the 2px outline and its 2px offset.

The matrix used both saved and system light and dark themes. At each step, check keyboard focus, target bounds plus the 4px ring and the element at the center of each text rectangle.

| Width × height | Root size | Before | After |
| --- | --- | --- | --- |
| 360 × 800, 360 × 850 | 24px | Email hidden on Shift+Tab | Visible |
| 390 × 915 | 32px | Lower outline clipped on Tab | Visible |
| 1366 × 768 | 32px | Upper part of email covered on Shift+Tab | Visible |
| 360 × 640, 1366 × 768 | 16px | Visible | Visible |
| 320 × 568, 360 × 800 | 32px | Visible | Visible |

Of 128 contact link focus checks in each run, 16 had a clipped or hidden outline before and none after. System themes at 360 × 800 and 24px used the site's smooth scrolling. The other comparisons used instant scrolling. The smooth scrolling case also passed with the footer from #1831 and CSS from #1832 in an isolated compatibility check.

The jsdom rule check failed against the base component while the four existing contact checks passed. After the change all 41 selected web tests passed, along with type checking, targeted ESLint and translation parity. This does not cover the complete hydrated site, a physical device, a screen reader or Safari.
