// TG-435. Use the local web build described in docs/qa/web-desktop.md.
import { expect, test } from '@playwright/test';

const origin = 'http://127.0.0.1:' + Number(process.env.WEB_QA_PORT || 3103);
test.use({ locale: 'es-CU', reducedMotion: 'reduce' });

for (const [width, height] of [[360, 800], [320, 640]]) {
  test(`driver store links and FAQ keep keyboard focus visible at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => {
      localStorage.setItem('tricigo_cookie_consent', JSON.stringify({
        choice: 'essential', v: 1, at: new Date().toISOString(),
      }));
    });
    await page.goto(origin + '/conductores');
    await page.evaluate(async () => {
      document.documentElement.style.fontSize = '32px';
      document.documentElement.style.scrollBehavior = 'auto';
      await document.fonts.ready;
    });
    const main = page.locator('main').filter({ has: page.locator('ol') });
    const stores = main.locator('a[target="_blank"]');
    const questions = main.locator('summary');
    await expect(questions).toHaveCount(5);
    const targets = [stores.nth(0), stores.nth(1), ...await questions.all()];

    async function check(target, key) {
      await page.keyboard.press(key);
      await expect(target).toBeFocused();
      const visible = await target.evaluate(el => {
        const box = el.getBoundingClientRect();
        const header = document.querySelector('header').getBoundingClientRect();
        const style = getComputedStyle(el);
        const rim = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
        return el.matches(':focus-visible') && style.outlineStyle !== 'none' && rim > 0
          && box.top - rim >= header.bottom && box.bottom + rim <= innerHeight
          && el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      });
      expect.soft(visible, key + ' · ' + await target.textContent()).toBe(true);
    }

    await main.locator('nav a').first().focus();
    for (const target of targets) await check(target, 'Tab');
    for (const target of targets.slice(0, -1).reverse()) await check(target, 'Shift+Tab');

    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(questions.first()).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(main.locator('details[open]')).toHaveCount(1);
    await page.keyboard.press('Space');
    await expect(main.locator('details[open]')).toHaveCount(0);
  });
}
