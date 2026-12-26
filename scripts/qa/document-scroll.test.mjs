// TG-421. Check the actual root rule without overriding scroll behavior in the fixture.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { chromium } from '@playwright/test';

const css = readFileSync(new URL('../../apps/web/src/app/globals.css', import.meta.url), 'utf8');

test('document scrolling follows a live change in motion preference', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  for (const width of [360, 1366]) {
    await t.test(String(width), async () => {
      const page = await browser.newPage({
        viewport: { width, height: 800 },
        reducedMotion: 'no-preference',
        offline: true,
      });
      try {
        await page.setContent(`
          <style>${css}</style>
          <a href="#end">Skip to end</a>
          <div style="height: 1800px"></div>
          <a id="end" href="/terms">Terms</a>
        `);
        const behavior = () => page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior);
        assert.equal(await behavior(), 'smooth');
        await page.emulateMedia({ reducedMotion: 'reduce' });
        const focus = await page.locator('#end').evaluate((link) => {
          const before = link.getBoundingClientRect().top;
          link.focus();
          const after = link.getBoundingClientRect();
          return { below: before > innerHeight, visible: after.top >= 0 && after.bottom <= innerHeight };
        });
        assert.deepEqual(focus, { below: true, visible: true });
        assert.equal(await behavior(), 'auto');
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        assert.equal(await behavior(), 'smooth');
      } finally {
        await page.close();
      }
    });
  }
});
