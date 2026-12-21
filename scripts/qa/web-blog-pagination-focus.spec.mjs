// TG-17. Use an isolated local blog with at least three pages of fixture posts.
import { expect, test } from '@playwright/test';

const origin = 'http://127.0.0.1:' + Number(process.env.WEB_QA_PORT || 3103);
test.use({ viewport: { width: 360, height: 800 }, locale: 'es-CU' });

for (const size of [24, 32]) {
  test('blog page links keep their focus outline at a ' + size + 'px root', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('tricigo_cookie_consent', JSON.stringify({
        choice: 'essential', v: 1, at: new Date().toISOString(),
      }));
    });
    await page.goto(origin + '/blog?page=2');
    await page.addStyleTag({ content: 'html { font-size: ' + size + 'px; scroll-behavior: auto !important; }' });
    await page.evaluate(async () => { await document.fonts.ready; });
    const pages = page.getByRole('navigation', { name: 'Páginas del blog' });
    await expect(pages.getByRole('link')).toHaveCount(2);
    await page.locator('footer a').first().focus();
    for (const [key, rel] of [['Shift+Tab', 'next'], ['Shift+Tab', 'prev'], ['Tab', 'next']]) {
      const link = pages.locator('a[rel="' + rel + '"]');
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
}
