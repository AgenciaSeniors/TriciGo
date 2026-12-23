import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

// The request bar covers the end of a phone's window. What gets the focus must stop above it, and the
// end of the page must be reachable over it. The room is the height the bar measures and publishes
// (RequestBar.tsx, tested in bookForSomeoneElse.screen.test.tsx), so it follows the text size and the
// notices. jsdom has no layout: this reads the rules, and Chromium checks the paint.
let sheet: CSSStyleSheet;
let style: HTMLStyleElement;

beforeEach(() => {
  style = document.createElement('style');
  style.textContent = readFileSync(resolve(__dirname, '../app/book/book.css'), 'utf8');
  document.head.append(style);
  sheet = style.sheet!;
});
afterEach(() => style.remove());

const phoneRules = () => Array.from(sheet.cssRules)
  .filter((rule): rule is CSSMediaRule => rule instanceof CSSMediaRule && rule.conditionText === '(max-width: 768px)')
  .flatMap((group) => Array.from(group.cssRules))
  .filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule);
const rule = (rules: CSSStyleRule[], selector: string) => rules.find((one) => one.selectorText === selector)?.style;

it('keeps the measured height of the bar free under the focus, for every control of the page', () => {
  const root = rule(phoneRules(), 'html:has(.booking-cta)');
  expect(root?.getPropertyValue('scroll-padding-bottom')).toContain('var(--booking-bar-height');
});

it('leaves the same room at the end of the page, so the footer can be read over the bar', () => {
  const body = rule(phoneRules(), 'body:has(.booking-cta)');
  expect(body?.getPropertyValue('padding-bottom')).toContain('var(--booking-bar-height');
});

it('fixes the bar only while it fits, and only on a phone', () => {
  expect(rule(phoneRules(), '.booking-cta:not([data-in-page])')?.position).toBe('fixed');
  const everywhere = Array.from(sheet.cssRules).filter((one): one is CSSStyleRule => one instanceof CSSStyleRule);
  expect(rule(everywhere, '.booking-cta')?.position ?? '').toBe('');
});

it('does not animate the scroll towards the focus: a second Tab would interrupt it', () => {
  const everywhere = Array.from(sheet.cssRules).filter((one): one is CSSStyleRule => one instanceof CSSStyleRule);
  expect(rule(everywhere, 'html:has(.page-container--book :focus-visible)')?.getPropertyValue('scroll-behavior')).toBe('auto');
});
