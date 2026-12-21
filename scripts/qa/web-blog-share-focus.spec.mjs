// TG-14. Use a local build with a published article as in docs/qa/web-desktop.md.
import { expect, test } from '@playwright/test';

const origin = 'http://127.0.0.1:' + Number(process.env.WEB_QA_PORT || 3103);
test.use({ viewport: { width: 360, height: 800 }, locale: 'es-CU' });

test('Share stays below the sticky header when tabbing back from the footer', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('tricigo_cookie_consent', JSON.stringify({
      choice: 'essential', v: 1, at: new Date().toISOString(),
    }));
  });
  await page.goto(origin + '/blog');
  const article = page.locator('main a[href^="/blog/"]').first();
  await expect(article).toBeVisible();
  await article.click();
  const share = page.getByRole('main').getByRole('button', { name: 'Compartir', exact: true });
  await expect(share).toBeVisible();
  await page.addStyleTag({ content: 'html { font-size: 24px; scroll-behavior: auto !important; }' });
  await page.evaluate(async () => { await document.fonts.ready; });

  // Related article links, when present, come between Share and the footer.
  const stops = await page.locator('main :is(a[href], button)').count();
  await page.locator('footer a').first().focus();
  for (let i = 0; i < stops; i++) {
    await page.keyboard.press('Shift+Tab');
    if (await share.evaluate(element => element.matches(':focus'))) break;
  }
  await expect(share).toBeFocused();
  const visible = await share.evaluate(element => {
    const header = document.querySelector('header').getBoundingClientRect();
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const rim = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    return element.matches(':focus-visible') && rim > 0
      && box.top - rim >= header.bottom && box.bottom + rim <= innerHeight;
  });
  expect(visible, 'The entire Share focus outline should be visible').toBe(true);
});
