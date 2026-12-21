# TG-14 · Article Share keyboard focus

Use an offline synthetic Spanish article, the signed-out header and the footer.
Render the current components with their own CSS and bundled Montserrat font.
Starting at the footer, move keyboard focus back to Share. Check distance to
the header and the full outline on mobile and desktop in light and dark at
100%, 150% and 200%. If the button is obscured, reserve clearance on the
button, keeping the share API, copy fallback and all shared styles intact.

## Result

A reverse Tab from the first footer link on an article without related posts
gave the Share button keyboard focus underneath the sticky header. At 360 × 800
and 150% text the top of its 4px outline was 76.28px and the header ended at
94.59px. At 1366 × 850 the outline began at 76.19px under an 81px header.

Apply the existing Contact page scroll margins to the button. The upper margin
scales with the root font and is capped at 35% of the viewport height. The
lower margin leaves room for the full focus outline. No change to layout or
the pending, cancelled, copied and failed states.

## Reproduction and checks

With a local signed-out build as in [web desktop QA](../../qa/web-desktop.md),
publish no new content. Use an existing fixture with one article and no related
posts for the original failure. Run the following from the repository root.

```sh
pnpm --filter @tricigo/web exec vitest run blogShareButton.screen
pnpm exec playwright test scripts/qa/web-blog-share-focus.spec.mjs --browser=chromium
```

The browser test opens the first article, sets the root font size to 24px,
focuses the first footer link and presses Shift+Tab through any related links
until Share has focus. Its entire outline must stay between the bottom of
the header and the bottom of the viewport.

Both regressions failed before the fix and passed after it. The browser run
used a loopback fixture with a synthetic index link, server-rendered article,
guest header, footer, theme script, local font, and no related posts.
An offline Chromium matrix checked 360 × 800 and 1366 × 850 at 16/24/32px,
plus 320 × 568 at 24/32px. Each combination ran with both system themes and
both saved overrides. Clipped outlines dropped from 8/32 to 0/32.
[Before and after screenshots](../../qa/tg14/share-focus/) show 24px text
at 360px and 1366px. Hydrated Next.js and physical device checks remain open.
