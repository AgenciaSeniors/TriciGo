# TG-17 · Web list states

## Capture pairs

The history screen uses a synthetic signed-in rider. The public repository contains no session data. Each pair shows the content area only. The theme script used a saved preference opposite to the operating system or followed the system with no stored preference. Both sets use a 16px root and the web Montserrat font.

| State | Theme | 360 × 820 | 1366 × 880 |
| --- | --- | --- | --- |
| loading | system light | [before](loading-system-light-360-before.png) · [after](loading-system-light-360-after.png) | [before](loading-system-light-1366-before.png) · [after](loading-system-light-1366-after.png) |
| loading | saved light | [before](loading-saved-light-360-before.png) · [after](loading-saved-light-360-after.png) | [before](loading-saved-light-1366-before.png) · [after](loading-saved-light-1366-after.png) |
| loading | system dark | [before](loading-system-dark-360-before.png) · [after](loading-system-dark-360-after.png) | [before](loading-system-dark-1366-before.png) · [after](loading-system-dark-1366-after.png) |
| loading | saved dark | [before](loading-saved-dark-360-before.png) · [after](loading-saved-dark-360-after.png) | [before](loading-saved-dark-1366-before.png) · [after](loading-saved-dark-1366-after.png) |
| empty | system light | [before](empty-system-light-360-before.png) · [after](empty-system-light-360-after.png) | [before](empty-system-light-1366-before.png) · [after](empty-system-light-1366-after.png) |
| empty | saved light | [before](empty-saved-light-360-before.png) · [after](empty-saved-light-360-after.png) | [before](empty-saved-light-1366-before.png) · [after](empty-saved-light-1366-after.png) |
| empty | system dark | [before](empty-system-dark-360-before.png) · [after](empty-system-dark-360-after.png) | [before](empty-system-dark-1366-before.png) · [after](empty-system-dark-1366-after.png) |
| empty | saved dark | [before](empty-saved-dark-360-before.png) · [after](empty-saved-dark-360-after.png) | [before](empty-saved-dark-1366-before.png) · [after](empty-saved-dark-1366-after.png) |

## Empty-state drawings

The gallery isolates the twelve existing icon choices. Only the decoration changes between items.

![Light theme](gallery-light.png)
![Dark theme](gallery-dark.png)

## Reproduction

1. Compare 757db753 with this patch. From apps/web run `pnpm exec vitest run webSkeleton.screen webEmptyState.screen rideHistory.screen legalPagesSsr`. In the synthetic history test hold the initial history read before it returns. Repeat with zero rows returned successfully to get the empty state.
2. Record the history main element while pending and empty, and render the list and empty states independently. In a browser load these fixtures with the real globals.css, Montserrat and theme initializer. The screen test stubs Next Link and jsdom drops the heading clamp. Restore the home link style and the h1 font size from rides/page.tsx in both sets of captures. Keep the network offline and pause shimmer at the same point.
3. Check 320, 360 and 1366 CSS pixels and 16px and 32px root fonts in Spanish, English and Portuguese with all four theme sources. Inspect the browser accessibility tree for a single pending status and no emoji text in the empty decorations. Confirm that the history link still targets /book and the receipt link still targets /wallet#wallet-recharge. Check both directions of theme selection and repeat with forced colors and reduced motion.
4. For the accessibility audit, serve the Spanish history fixtures on loopback with each theme and run Lighthouse accessibility at 360 and 1366 pixels. First check heading order in the empty state. A status missing from an animated placeholder also needs a direct assertion, since the initial audit scored the waiting screen 100 without it.

## Results and limits

Chromium 156 passed 144 pending and 144 empty configurations after the fix. No horizontal page overflow. Minimum contrast was 5.74:1 for the loading label, 6.08:1 for its clock and 5.41:1 for the empty-state strokes over their tinted background. All 36 additional forced-color checks with reduced motion passed. The empty history previously skipped from h1 to h3. It now uses h2 in the same visual style.

These measurements cover component markup in a browser. Full Next.js navigation, native assistive technology, a physical phone and the post-deployment TG-14 round remain separate checks.

Lighthouse 12.8.2 scored the empty history content 98 before fixing the heading order and 100 afterwards. The pending content scored 100. The final eight checks covered both states at 360 and 1366px in light and dark modes.
