// TG-378. A link can fit inside the viewport while its outline is clipped.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { chromium } from '@playwright/test';

const css = readFileSync(new URL('../../apps/web/src/app/globals.css', import.meta.url), 'utf8');

test('Tab reveals the entire footer link focus ring', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  for (const forcedColors of ['none', 'active']) {
    await t.test(forcedColors, async () => {
      const page = await browser.newPage({ viewport: { width: 360, height: 850 }, forcedColors, offline: true });
      try {
        await page.setContent(`
          <style>${css}
            html { font-size: 32px; scroll-behavior: auto; }
            .footer-grid { margin-top: 1200px; margin-bottom: 1200px; }
          </style>
          <footer class="footer-enhanced">
            <div class="footer-grid"><div><a class="footer-link" href="/moto">Moto</a><a class="footer-link" href="/auto">Auto</a></div></div>
          </footer>`);
        const link = page.getByRole('link', { name: 'Moto' });
        // Leave one pixel below the link, less than the focus ring needs.
        await link.evaluate(a => scrollBy(0, a.getBoundingClientRect().bottom - innerHeight + 1));
        const gap = await link.evaluate(a => innerHeight - a.getBoundingClientRect().bottom);
        assert.ok(gap > 0 && gap < 2, 'fixture must start just inside the viewport');
        await page.keyboard.press('Tab');
        const ringFits = () => link.evaluate(a => {
          const box = a.getBoundingClientRect();
          const style = getComputedStyle(a);
          const rim = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
          return a.matches(':focus-visible') && style.outlineStyle !== 'none' && rim > 0
            && box.top >= rim && box.bottom + rim <= innerHeight;
        });
        assert.ok(await ringFits(), 'the focus outline must fit above the bottom edge');

        await page.keyboard.press('Tab');
        await link.evaluate(a => scrollBy(0, a.getBoundingClientRect().top - 1));
        await page.keyboard.press('Shift+Tab');
        assert.ok(await ringFits(), 'the focus outline must fit below the top edge');
      } finally {
        await page.close();
      }
    });
  }
});
