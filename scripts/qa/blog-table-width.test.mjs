// TG-427. A fixed width can override the space available for the article, and a narrow column
// used to cut the words of its cells in two.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { chromium } from '@playwright/test';

const css = readFileSync(new URL('../../apps/web/src/app/blog/[slug]/article.css', import.meta.url), 'utf8');

test('authored tables fit the reading column', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  for (const [width, font] of [[360, 16], [320, 32], [1366, 16]]) {
    await page.setViewportSize({ width, height: 800 });
    for (const size of ['width="960"', 'style="width: 960px"', 'width="180"', '']) {
      await t.test(`${width}px, ${font}px text, ${size || 'automatic'}`, async () => {
        await page.setContent(`<!doctype html>
          <style>${css}
            body { margin: 0; font-size: ${font}px; }
            article { max-width: 800px; padding: 0 5vw; overflow-wrap: anywhere; }
          </style>
          <article><div class="blog-article-body">
            <table ${size}>
              <thead><tr><th>Salida</th><th>Llegada</th><th>Zona</th></tr></thead>
              <tbody><tr><td>08:30</td><td>10:00</td><td>Centro</td></tr></tbody>
            </table>
          </div></article>`);
        const table = page.getByRole('table');
        const result = await table.evaluate(el => {
          const column = el.parentElement.getBoundingClientRect();
          const rect = el.getBoundingClientRect();
          const cells = Array.from(el.querySelectorAll('th, td'));
          return {
            documentWidth: document.documentElement.scrollWidth,
            inside: rect.left >= column.left && rect.right <= column.right + 1,
            fits: cells.every(cell => cell.clientWidth > 0 && cell.scrollWidth <= cell.clientWidth),
            // Each cell of this table is one word.
            whole: cells.every(cell => {
              const word = document.createRange();
              word.selectNodeContents(cell);
              return word.getClientRects().length === 1;
            }),
            width: rect.width,
            rows: el.querySelector('tr').getBoundingClientRect().width,
          };
        });
        assert.equal(result.documentWidth, width, 'the whole article must stay on screen');
        assert.ok(result.inside, 'the table must respect the column edge even on desktop');
        assert.ok(result.fits, 'every cell must fit without clipping');
        assert.ok(result.whole, 'no word is cut in two');
        if (size === 'width="180"') assert.equal(result.width, 180);
        if (!size && font === 16) assert.ok(result.rows < 300, 'keep the natural table width');
      });
    }
  }
  await t.test('a table with more to the right says so with a shadow, until its end', async () => {
    await page.setViewportSize({ width: 360, height: 800 });
    for (const [bg, ink] of [['#ffffff', '#1a1a1a'], ['#0d0d1a', '#f5f5f5']]) {
      for (const wide of [true, false]) {
        await page.setContent(`<!doctype html><style>${css}
          :root { --bg: ${bg}; --text-primary: ${ink}; } body { margin: 0; background: ${bg}; color: ${ink}; }
          </style><div class="blog-article-body"><table><tr>${wide
            ? '<td>Recogida</td><td>Referencia</td><td>Observaciones</td><td>Municipio</td><td>Provincia</td>'
            : '<td>Centro</td>'}</tr></table></div>`);
        const table = page.locator('table');
        // Is the right end of the box painted differently with the shadow than without it?
        const shaded = async () => {
          const box = await table.boundingBox();
          const clip = { x: box.x + box.width - 10, y: box.y, width: 10, height: box.height };
          const withIt = await page.screenshot({ clip });
          await table.evaluate(el => { el.style.background = 'none'; });
          const without = await page.screenshot({ clip });
          await table.evaluate(el => { el.style.background = ''; });
          return !withIt.equals(without);
        };
        assert.equal(await shaded(), wide, `${bg}, ${wide ? 'at the start' : 'a table that fits'}`);
        await table.evaluate(el => { el.scrollLeft = el.scrollWidth; });
        assert.equal(await shaded(), false, `${bg}, at the end`);
      }
    }
  });
  await t.test('other tables retain their authored width', async () => {
    await page.setContent(`<style>${css}</style><div style="width:320px">
      <table width="960"><tbody><tr><td>Centro</td></tr></tbody></table></div>`);
    assert.equal(await page.locator('table').evaluate(el => el.offsetWidth), 960);
  });
});
