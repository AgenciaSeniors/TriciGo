// TG-365. Use the loopback site from docs/qa/web-desktop.md.
import { expect, test } from '@playwright/test';

const origin = 'http://127.0.0.1:' + Number(process.env.WEB_QA_PORT || 3103);
test.use({ reducedMotion: 'reduce', locale: 'es-CU' });

function luminance(rgb) {
  const [r, g, b] = rgb.match(/\d+/g).map(channel => {
    const c = Number(channel) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

for (const theme of ['light', 'dark']) {
  for (const [width, root] of [[360, 32], [1366, 16]]) {
    test(`home links on orange show keyboard focus in ${theme} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(origin);
      // Reduced motion still leaves a 0.01ms transition before the final outline is painted.
      await page.addStyleTag({ content: '* { transition: none !important; }' });
      await page.evaluate(async ({ theme, root }) => {
        document.documentElement.dataset.theme = theme;
        document.documentElement.style.fontSize = root + 'px';
        await document.fonts.ready;
      }, { theme, root });

      const links = page.locator('main :is(.bento-tile--primary, .section--orange) a[href]');
      await expect(links).toHaveCount(7);
      const tabStops = await page.locator('a, button, summary, input, select, textarea, [tabindex]').count();
      let reached = 0;
      for (let i = 0; i < tabStops && reached < 7; i++) {
        await page.keyboard.press('Tab');
        const link = links.nth(reached);
        if (!await link.evaluate(el => el.matches(':focus-visible'))) continue;
        const focus = await link.evaluate(el => {
          const style = getComputedStyle(el);
          const surface = getComputedStyle(el.closest('.bento-tile--primary, .section--orange'));
          return {
            outline: style.outlineColor,
            width: style.outlineWidth,
            style: style.outlineStyle,
            // Check both endpoints of the orange gradient, or the solid section fill.
            colors: surface.backgroundImage.match(/rgb\([^)]+\)/g) ?? [surface.backgroundColor],
          };
        });
        expect(focus.style).toBe('solid');
        expect(parseFloat(focus.width)).toBeGreaterThanOrEqual(2);
        const ring = luminance(focus.outline);
        for (const color of focus.colors) {
          const bg = luminance(color);
          const contrast = (Math.max(ring, bg) + 0.05) / (Math.min(ring, bg) + 0.05);
          expect.soft(contrast, `Link ${reached + 1}: ${focus.outline} against ${color}`).toBeGreaterThanOrEqual(3);
        }
        reached++;
      }
      expect(reached).toBe(7);
    });
  }
}
