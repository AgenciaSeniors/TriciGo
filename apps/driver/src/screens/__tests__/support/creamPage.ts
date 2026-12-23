// The cream page of a driver tab, read from the inline styles (TG-104): where it
// starts, and the space from its top to its first element. Tabs have no back
// button, so `headerTop` of @tricigo/screen-test does not apply to them.
import { expect } from 'vitest';
import { sideMargin } from '@tricigo/screen-test/brand-layout';
import { SCREEN_GUTTER, SCREEN_HEADER_TOP } from '@tricigo/theme';

const CREAM = 'rgb(255, 251, 245)';

export function creamPage(from: HTMLElement): HTMLElement {
  let page: HTMLElement | null = from;
  while (page && page.style.backgroundColor !== CREAM) page = page.parentElement;
  if (!page) throw new Error('no cream page');
  return page;
}

/** The space above `el` up to the top of the cream page. */
function topSpace(el: HTMLElement): number {
  const end = creamPage(el).parentElement;
  let total = 0;
  for (let node = el.parentElement; node && node !== end; node = node.parentElement) total += parseFloat(node.style.paddingTop) || 0;
  return total;
}

/** `first`, the tab's first element, starts 20 pt in and 14 pt down a page that runs to the edges. */
export function expectTabMargins(first: HTMLElement): void {
  expect(sideMargin(first)).toBe(SCREEN_GUTTER);
  expect(sideMargin(creamPage(first)), 'white strip beside the page').toBe(0);
  expect(topSpace(first)).toBe(SCREEN_HEADER_TOP);
}
