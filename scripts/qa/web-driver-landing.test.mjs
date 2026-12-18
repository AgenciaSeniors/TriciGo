// TG-14 item 1. Use the loopback build described in docs/qa/web-desktop.md.
import { expect, test } from '@playwright/test';

const origin = 'http://127.0.0.1:' + Number(process.env.WEB_QA_PORT || 3103);
const invite = 'QA123456789012345678';

test.use({ locale: 'es-CU', reducedMotion: 'reduce', screenshot: 'only-on-failure' });

for (const width of [320, 360]) {
  for (const ref of ['', invite]) {
    test(`driver landing at ${width}px, ${ref ? 'with invitation' : 'direct visit'}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 780 });
      await page.goto(origin + '/conductores' + (ref ? '?ref=' + ref : ''));
      const main = page.locator('main').filter({ has: page.locator('ol') });
      await expect(main.locator('li')).toHaveCount(4);
      if (ref) await expect(main.getByText(ref, { exact: true })).toBeVisible();
      await expect(main.locator('a[target="_blank"]')).toHaveCount(4);
      for (const summary of await main.locator('summary').all()) await summary.press('Enter');
      await expect(main.locator('details[open]')).toHaveCount(5);

      for (const fontSize of [16, 32]) {
        const overflow = await main.evaluate(async (root, size) => {
          document.documentElement.style.fontSize = size + 'px';
          // Chromium may still report the previous rem sizes in the first frame.
          const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
          await nextFrame();
          await nextFrame();
          const effects = document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity);
          await Promise.allSettled(effects.map(a => a.finished));
          await document.fonts.ready;
          await nextFrame();
          const failures = [];
          if (parseFloat(getComputedStyle(document.documentElement).fontSize) !== size) failures.push('font size');
          for (const el of root.querySelectorAll('nav, h1, h2, h3, p, a, button, summary, li > span')) {
            const card = el.parentElement.getBoundingClientRect();
            const text = document.createRange();
            text.selectNodeContents(el);
            const clipped = [...text.getClientRects()].some(rect => rect.width > 0 &&
              (rect.left < Math.max(0, card.left) - 1 || rect.right > Math.min(innerWidth, card.right) + 1));
            if (clipped) failures.push(el.textContent.slice(0, 35));
          }
          if (root.scrollWidth > root.clientWidth) failures.push('main');
          return failures;
        }, fontSize);
        expect.soft(overflow, 'overflow at ' + fontSize + 'px root text').toEqual([]);
      }
    });
  }
}
