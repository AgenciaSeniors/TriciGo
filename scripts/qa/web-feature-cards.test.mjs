// TG-14 item 1. Use the same loopback site as web-passenger-downloads.test.mjs.
import { expect, test } from '@playwright/test';

const origin = 'http://127.0.0.1:' + Number(process.env.WEB_QA_PORT || 3103);

test.use({ reducedMotion: 'reduce', locale: 'es-CU', screenshot: 'only-on-failure' });

for (const width of [320, 360, 769, 1366]) {
  test(`home feature cards keep all text and icons within ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    await page.goto(origin);
    const grid = page.locator('main .features-grid');
    const cards = grid.locator('.feature-card');
    await expect(cards).toHaveCount(4);
    await expect(cards.locator('h3')).toHaveCount(4);
    await expect(cards.locator('p')).toHaveCount(4);
    if (width === 1366) {
      const tops = await cards.evaluateAll(items => items.map(item => item.getBoundingClientRect().top));
      expect(tops[0]).toBe(tops[1]);
      expect(tops[2]).toBe(tops[3]);
      expect(tops[2]).toBeGreaterThan(tops[0]);
    }
    const overflow = await grid.evaluate(async root => {
      document.documentElement.style.fontSize = '32px';
      const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
      await nextFrame();
      await nextFrame();
      const effects = document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity);
      await Promise.allSettled(effects.map(a => a.finished));
      await document.fonts.ready;
      await nextFrame();
      const bounds = root.getBoundingClientRect();
      const failures = [];
      for (const card of root.querySelectorAll('.feature-card')) {
        const box = card.getBoundingClientRect();
        const title = card.querySelector('h3').textContent;
        if (box.left < Math.max(0, bounds.left) - 1 || box.right > Math.min(innerWidth, bounds.right) + 1) {
          failures.push(title);
        }
        for (const selector of ['.feature-icon', 'h3', 'p']) {
          const content = document.createRange();
          content.selectNodeContents(card.querySelector(selector));
          if ([...content.getClientRects()].some(rect => rect.width && (rect.left < box.left - 1 || rect.right > box.right + 1))) {
            failures.push(title + ' ' + selector);
          }
        }
      }
      return failures;
    });
    expect(overflow).toEqual([]);
  });
}
