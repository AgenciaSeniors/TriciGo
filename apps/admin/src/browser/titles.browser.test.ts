// The titles grow with the text size of the browser and stay inside their place (TG-15). Sizes and
// boxes, not letters: the width of a word depends on the font this machine has.
import { describe, expect } from 'vitest';
import type { Page } from '@playwright/test';
import { coveredText, cutText, it } from './panelPage';

const sizes = (page: Page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-size]')]
  .map((title) => [(title as HTMLElement).dataset.size!, Number.parseFloat(getComputedStyle(title).fontSize)])));

describe.concurrent('the titles', () => {
  it.for([320, 360, 1366])('at $0 px and the normal text size, they measure what they measured in pixels', async (width, { open }) => {
    const wide = width >= 768;
    expect(await sizes(await open({ show: 'titles', width }))).toEqual({
      eyebrow: 10, 'title-sm': 14, title: 15, 'title-md': 17, 'title-lg': 18, '2xl': 24, '3xl': 30,
      page: wide ? 30 : 26, hero: wide ? 36 : 28,
    });
  });

  it('with the text at 200 % they are twice as large on a computer', async ({ open }) => {
    const [normal, large] = await Promise.all([1, 2].map(async (text) => sizes(await open({ show: 'titles', width: 1366, text }))));
    expect(large).toEqual(Object.fromEntries(Object.entries(normal!).map(([name, px]) => [name, px * 2])));
  });

  it.for([[320, 1.3], [360, 1.3], [320, 2], [360, 2]] as const)('at $0 px with text x$1 they grow, and a page title stops at 11 % of the width', async ([width, text], { open }) => {
    const [normal, large] = await Promise.all([1, text].map(async (k) => sizes(await open({ show: 'titles', width, text: k }))));
    for (const [name, px] of Object.entries(large!)) {
      expect(px, name).toBeGreaterThan(normal![name]!);
      if (['page', 'hero', '2xl', '3xl'].includes(name)) expect(px, name).toBeLessThanOrEqual(width * 0.11 + 0.01);
    }
  });

  it.for([[320, 2], [360, 2], [360, 1.3], [768, 2], [1024, 2], [1366, 2]] as const)('the cards of Ajustes and the greeting hold at $0 px with text x$1', async ([width, text], { open }) => {
    const page = await open({ show: 'titles', width, text });
    expect(await cutText(page)).toEqual([]);
    // The arrow and the clock, next to a title that grew.
    const spilled = () => page.evaluate(() => [...document.querySelectorAll('main h1, main h3')].flatMap((title) => {
      const words = document.createRange();
      words.selectNodeContents(title);
      return words.getBoundingClientRect().right > title.getBoundingClientRect().right + 1.5 ? [title.textContent] : [];
    }));
    expect(await spilled()).toEqual([]);
    for (const title of await page.locator('main h3').all()) await title.scrollIntoViewIfNeeded();
    expect(await coveredText(page)).toEqual([]);
  });

  it.for([[768, 2], [1024, 3], [1366, 3]] as const)('at the normal text size Ajustes keeps its columns: at $0 px, $1', async ([width, columns], { open }) => {
    const page = await open({ show: 'titles', width });
    const lefts = await page.evaluate(() => [...document.querySelectorAll('main a.admin-card')].map((card) => Math.round(card.getBoundingClientRect().left)));
    expect(new Set(lefts).size).toBe(columns);
  });
});
