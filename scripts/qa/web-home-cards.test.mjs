// TG-320. Use the loopback site from docs/qa/web-desktop.md.
import { expect, test } from '@playwright/test';

const origin = 'http://127.0.0.1:' + Number(process.env.WEB_QA_PORT || 3103);
test.use({ reducedMotion: 'reduce', locale: 'es-CU' });

for (const width of [320, 360, 480, 481, 768, 769, 1025, 1366]) {
  test(`home cards keep text and links visible at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    await page.goto(origin);
    // The reduced-motion stylesheet still sets a non-zero transition on every element.
    await page.addStyleTag({ content: '* { transition: none !important; }' });
    const cards = page.locator('main .bento-tile');
    await expect(cards.locator('a[href="/empresas"]')).toBeVisible();
    await expect(cards.locator('.bento-stat')).toBeVisible();

    for (const size of [16, 24, 32]) {
      const clipped = await cards.evaluateAll(async (tiles, px) => {
        document.documentElement.style.fontSize = px + 'px';
        await document.fonts.ready;
        const failures = [];
        // A tile clips its own children, so the document can fit while whole words disappear.
        for (const tile of tiles) {
          const bounds = tile.getBoundingClientRect();
          for (const item of tile.querySelectorAll('h3, p, .bento-stat, a')) {
            const range = document.createRange();
            range.selectNodeContents(item);
            const text = range.getBoundingClientRect();
            const box = item.getBoundingClientRect();
            if (Math.min(box.left, text.left) < bounds.left - 1 ||
                Math.max(box.right, text.right) > bounds.right + 1) {
              failures.push(item.textContent.trim());
            }
          }
        }
        // Wrapping alone can strand the last letter of the corporate heading.
        const heading = document.querySelector('main .bento-tile--dark h3').firstChild;
        const word = document.createRange();
        for (const match of heading.textContent.matchAll(/\S+/g)) {
          word.setStart(heading, match.index);
          word.setEnd(heading, match.index + match[0].length);
          if (word.getClientRects().length > 1) failures.push('split: ' + match[0]);
        }
        return failures;
      }, size);
      expect.soft(clipped, 'Root size ' + size + 'px').toEqual([]);
    }
  });
}
