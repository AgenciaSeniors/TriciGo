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

// TG-413. At 360px wide and a 24px root font the signed-out header wraps
// to 135px. A link above the 80px scroll padding can still be behind it.
test('Shift+Tab clears a wrapped sticky header above the footer', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  for (const forcedColors of ['none', 'active']) {
    await t.test(forcedColors, async (t) => {
      const page = await browser.newPage({ viewport: { width: 360, height: 800 }, forcedColors, offline: true });
      t.after(() => page.close());
      await page.setContent(`
        <style>${css}
          html { font-size: 24px; scroll-behavior: auto; }
          header { position: sticky; top: 0; height: 135px; z-index: 50; }
          footer { margin-block: 1200px; }
        </style>
        <header></header>
        <footer class="footer-enhanced">
          <div class="footer-grid"><div>
            <a class="footer-link" href="/terms">Terms</a>
            <a class="footer-link" href="/refunds">Refunds</a>
          </div></div>
        </footer>`);
      await page.getByRole('link', { name: 'Refunds' }).focus();
      const link = page.getByRole('link', { name: 'Terms' });
      await link.evaluate(a => scrollBy(0, a.getBoundingClientRect().top - 90));
      await page.keyboard.press('Shift+Tab');
      const result = await link.evaluate(a => {
        const box = a.getBoundingClientRect();
        const style = getComputedStyle(a);
        const rim = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
        return {
          focused: a.matches(':focus-visible'),
          clear: rim > 0 && box.top - rim >= document.querySelector('header').getBoundingClientRect().bottom
            && box.bottom + rim <= innerHeight,
          reachable: document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === a,
        };
      });
      assert.deepEqual(result, { focused: true, clear: true, reachable: true });
    });
  }
});
