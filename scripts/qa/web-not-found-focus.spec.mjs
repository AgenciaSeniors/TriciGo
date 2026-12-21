// TG-17. Run against an isolated local web build as in docs/qa/web-desktop.md.
import { expect, test } from '@playwright/test';

const origin = 'http://127.0.0.1:' + Number(process.env.WEB_QA_PORT || 3103);
test.use({ viewport: { width: 360, height: 800 }, locale: 'es-CU' });

test('both 404 recovery links stay visible when tabbing back from the footer', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('tricigo_cookie_consent', JSON.stringify({
      choice: 'essential', v: 1, at: new Date().toISOString(),
    }));
  });
  const response = await page.goto(origin + '/missing-page-tg17');
  expect(response.status()).toBe(404);
  await page.addStyleTag({ content: 'html { font-size: 24px; scroll-behavior: auto !important; }' });
  await page.evaluate(async () => { await document.fonts.ready; });

  const links = page.locator('main a');
  await expect(links).toHaveCount(2);
  await page.locator('footer a').first().focus();
  for (const [key, index] of [['Shift+Tab', 1], ['Shift+Tab', 0], ['Tab', 1]]) {
    const link = links.nth(index);
    await page.keyboard.press(key);
    await expect(link).toBeFocused();
    const visible = await link.evaluate(element => {
      const header = document.querySelector('header').getBoundingClientRect();
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const rim = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      return element.matches(':focus-visible') && rim > 0
        && box.top - rim >= header.bottom && box.bottom + rim <= innerHeight;
    });
    expect.soft(visible, 'Focus outline for ' + await link.textContent()).toBe(true);
  }
});
