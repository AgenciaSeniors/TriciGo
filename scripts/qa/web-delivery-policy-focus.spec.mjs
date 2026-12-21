// TG-448. Use a local build as in docs/qa/web-desktop.md.
import { expect, test } from '@playwright/test';

const origin = 'http://127.0.0.1:' + Number(process.env.WEB_QA_PORT || 3103);
test.use({ viewport: { width: 320, height: 568 }, locale: 'es-CU' });

test('the wrapped header leaves the service policy email visible on reverse Tab', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('tricigo_cookie_consent', JSON.stringify({
      choice: 'essential', v: 1, at: new Date().toISOString(),
    }));
  });
  await page.goto(origin + '/delivery-policy');
  await page.addStyleTag({ content: 'html { font-size: 32px; scroll-behavior: auto !important; }' });
  await page.evaluate(async () => { await document.fonts.ready; });

  const links = page.locator('main section a');
  await expect(links).toHaveCount(4);
  await page.locator('main nav a').last().focus();
  for (const [step, index] of [0, 1, 2, 3, 2, 1, 0].entries()) {
    const link = links.nth(index);
    await page.keyboard.press(step < 4 ? 'Tab' : 'Shift+Tab');
    await expect(link).toBeFocused();
    const visible = await link.evaluate(a => {
      const header = document.querySelector('header').getBoundingClientRect();
      const box = a.getBoundingClientRect();
      const style = getComputedStyle(a);
      const rim = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      return a.matches(':focus-visible') && rim > 0
        && box.top - rim >= header.bottom && box.bottom + rim <= innerHeight;
    });
    expect.soft(visible, 'Focus outline for ' + await link.textContent()).toBe(true);
  }
});
