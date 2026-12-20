// TG-424. Use the local web build from docs/qa/web-desktop.md.
import { expect, test } from '@playwright/test';

const origin = 'http://127.0.0.1:' + Number(process.env.WEB_QA_PORT || 3103);
test.use({ viewport: { width: 360, height: 800 }, locale: 'es-CU' });

test('Tab and Shift+Tab keep the delivery policy index clear of the wrapped header', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('tricigo_cookie_consent', JSON.stringify({
      choice: 'essential', v: 1, at: new Date().toISOString(),
    }));
  });
  await page.goto(origin + '/delivery-policy');
  await page.addStyleTag({ content: 'html { font-size: 24px; scroll-behavior: auto !important; }' });
  await page.evaluate(async () => { await document.fonts.ready; });
  const links = page.locator('main nav a[href^="#"]');
  const count = await links.count();
  expect(count).toBeGreaterThan(2);

  async function checkFocus(index) {
    const link = links.nth(index);
    await expect(link).toBeFocused();
    const visible = await link.evaluate(a => {
      const box = a.getBoundingClientRect();
      const header = document.querySelector('header').getBoundingClientRect();
      const style = getComputedStyle(a);
      const rim = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      return a.matches(':focus-visible') && style.outlineStyle !== 'none' && rim > 0
        && box.top - rim >= header.bottom && box.bottom + rim <= innerHeight;
    });
    expect.soft(visible, 'Focus outline for ' + await link.textContent()).toBe(true);
  }

  await links.first().focus();
  for (let index = 1; index < count; index++) {
    await page.keyboard.press('Tab');
    await checkFocus(index);
  }
  await page.keyboard.press('Tab');
  for (let index = count - 1; index >= 0; index--) {
    await page.keyboard.press('Shift+Tab');
    await checkFocus(index);
  }

  const hash = await links.first().getAttribute('href');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(origin + '/delivery-policy' + hash);
  await expect(page.locator(hash + ' h2')).toBeInViewport({ ratio: 1 });
});
