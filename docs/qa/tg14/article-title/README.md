# TG-452 · Article headings with missing Spanish titles

A published article with a whitespace title left its heading, breadcrumb and
share card empty. Two related links with missing titles both read “Leer →”.
Use the article's public slug as a last resort. Spaces replace separators for
display only. The fallback cannot recover accents or proper names absent from
the slug. It does not modify the editorial record or change where links go.

From apps/web run the following with the workspace dependencies installed.

```sh
pnpm exec vitest run --no-cache --maxWorkers=1 src/__tests__/blogRequest.test.tsx
```

The two new cases failed against 757db753. The test visits
/blog/viaje-al-centro through the middleware and renders a real page with
synthetic network responses. A separate case renders the image element, not
the rasterized card. The original failure and recovery cases still run.

For the screenshots, capture the HTML returned by the new visit case before
its first assertion. Use Chromium with requests blocked, load globals.css
as inline styles and set data-theme on the document element. Compare the
heading and both related links before and after. Chromium 156.0.8078.79
showed the three names after the fix in both themes at widths 360 and 1280,
with no horizontal overflow. These are isolated server-rendered article
snapshots using browser fonts, without the site shell or client hydration.
No real article, mobile device or external sharing service was used.

[Before at 360 px](before-360-dark.png) · [After at 360 px](after-360-dark.png)
