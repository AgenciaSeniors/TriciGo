// TG-14 item 1. Use the loopback site described in docs/qa/web-desktop.md.
import { expect, test } from '@playwright/test';

const origin = 'http://127.0.0.1:' + Number(process.env.WEB_QA_PORT || 3103);
test.use({ reducedMotion: 'reduce', locale: 'es-CU', screenshot: 'only-on-failure' });

async function visitHome(page) {
  // Keep a fresh profile's cookie notice out of the short-window menu check.
  await page.addInitScript(() => {
    localStorage.setItem('tricigo_cookie_consent', JSON.stringify({ v: 1, choice: 'essential' }));
  });
  await page.goto(origin);
  await expect(page.locator('header .nav-login:visible')).toBeVisible();
}

for (const width of [360, 1366]) {
  test(`offline status leaves the sticky navigation usable at ${width}px`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 780 });
    await visitHome(page);
    const bar = page.locator('header .header-bar');
    const toggle = bar.locator('.theme-toggle:visible');
    const warning = page.getByRole('status').filter({ hasText: /sin conexión/i });
    await expect(toggle).toBeVisible();
    const initial = await bar.evaluate(el => el.getBoundingClientRect().top);
    for (const top of [0, 450]) {
      await page.evaluate(y => window.scrollTo({ top: y, behavior: 'instant' }), top);
      await context.setOffline(true);
      await expect(warning).toBeVisible();
      const bottom = await warning.evaluate(el => el.getBoundingClientRect().bottom);
      const barTop = await bar.evaluate(el => el.getBoundingClientRect().top);
      expect.soft(barTop, 'status overlaps the header').toBeGreaterThanOrEqual(bottom - 1);

      // A center click can pass while a large part of the target is covered.
      const point = await toggle.evaluate(el => {
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 4 };
      });
      const previous = await page.locator('html').getAttribute('data-theme');
      await page.mouse.click(point.x, point.y);
      expect.soft(await page.locator('html').getAttribute('data-theme')).not.toBe(previous);

      await context.setOffline(false);
      await expect(warning).toHaveCount(0);
      await expect.poll(() => bar.evaluate(el => el.getBoundingClientRect().top)).toBe(initial);
    }
  });
}

test('a short mobile window keeps the last menu link in reach offline', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 400 });
  await visitHome(page);
  const menu = page.locator('header button[aria-expanded]');
  await menu.click();
  const last = page.locator('header .nav-mobile-menu a').last();
  await last.focus();
  await context.setOffline(true);
  await expect(page.getByRole('status').filter({ hasText: /sin conexión/i })).toBeVisible();
  await expect(last).toBeFocused();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 0.99 });
  await last.click({ trial: true });
});
