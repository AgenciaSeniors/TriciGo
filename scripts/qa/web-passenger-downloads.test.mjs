// TG-14 item 1. Use the loopback site from docs/qa/web-desktop.md.
import { expect, test } from '@playwright/test';

const origin = 'http://127.0.0.1:' + Number(process.env.WEB_QA_PORT || 3103);
const sections = ['.hero', '.bento-tile', '.download-cta'];
const stores = ['Google Play', 'App Store'];

test.use({ reducedMotion: 'reduce', locale: 'es-CU', screenshot: 'only-on-failure' });

for (const width of [320, 360, 481, 769, 1366]) {
  test(`passenger downloads fit their home sections at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    await page.goto(origin);
    for (const size of [16, 32]) {
      await page.evaluate(async px => {
        document.documentElement.style.fontSize = px + 'px';
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
        const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
        await frame();
        await frame();
        const effects = document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity);
        await Promise.allSettled(effects.map(a => a.finished));
        await document.fonts.ready;
        await frame();
      }, size);
      for (const section of sections) {
        const links = page.locator('main ' + section + ' a.btn-store');
        await expect(links).toHaveCount(2);
        await expect(links).toHaveText(stores);
        // A document width check misses clipping inside a tile with overflow hidden.
        const outside = await links.evaluateAll((nodes, selector) => {
          const failures = [];
          for (const link of nodes) {
            const frame = link.closest(selector).getBoundingClientRect();
            const box = link.getBoundingClientRect();
            const content = document.createRange();
            content.selectNodeContents(link);
            const clipped = [...content.getClientRects()].some(rect =>
              rect.width && (rect.left < box.left - 1 || rect.right > box.right + 1));
            if (clipped || box.left < Math.max(0, frame.left) - 1 || box.right > Math.min(innerWidth, frame.right) + 1) {
              failures.push(link.textContent.trim());
            }
          }
          return failures;
        }, section);
        expect.soft(outside, section + ' at ' + size + 'px').toEqual([]);
        if (outside.length) continue;
        await links.first().focus();
        await page.keyboard.press('Tab');
        await expect(links.last()).toBeFocused();
        expect(await page.evaluate(() => scrollX)).toBe(0);
      }
    }
  });
}
