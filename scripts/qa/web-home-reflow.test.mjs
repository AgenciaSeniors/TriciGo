// TG-14 item 1. Run against the loopback site from docs/qa/web-desktop.md.
import { expect, test } from '@playwright/test';

const origin = 'http://127.0.0.1:' + Number(process.env.WEB_QA_PORT || 3103);

test.use({ reducedMotion: 'reduce', locale: 'es-CU', screenshot: 'only-on-failure' });

for (const width of [320, 360, 768, 769, 1025, 1366]) {
  test(`home headings, steps, services and FAQ fit at ${width}px with doubled text`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    await page.goto(origin);
    const main = page.locator('main').filter({ has: page.locator('.steps-grid') });
    await expect(main.locator('.step-card')).toHaveCount(3);
    await expect(main.locator('.service-card')).toHaveCount(4);
    const first = main.locator('.faq-item summary').first();
    await expect(first).toBeVisible();
    await page.evaluate(async () => {
      document.documentElement.style.fontSize = '32px';
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      await frame();
      await frame();
      const effects = document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity);
      await Promise.allSettled(effects.map(a => a.finished));
      await document.fonts.ready;
      await frame();
    });
    for (const state of ['closed', 'open']) {
      if (state === 'open') {
        await first.press('Enter');
        await expect(main.locator('.faq-item[open] p').first()).toBeVisible();
      }
      const problems = await main.evaluate(root => {
        const failures = [];
        if (root.scrollWidth > root.clientWidth) failures.push('home');
        const selectors = '.section-title, .steps-grid, .services-grid, .step-card, .service-card, .faq-item summary, .faq-item[open] p';
        for (const el of root.querySelectorAll(selectors)) {
          const box = el.getBoundingClientRect();
          if (el.scrollWidth > el.clientWidth + 1 || box.left < -1 || box.right > innerWidth + 1) {
            failures.push(el.className || el.tagName);
          }
        }
        return [...new Set(failures)];
      });
      expect.soft(problems, 'FAQ ' + state).toEqual([]);
    }
    await first.press('Space');
    await expect(main.locator('.faq-item[open]')).toHaveCount(0);
  });
}
