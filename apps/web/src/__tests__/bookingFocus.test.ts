import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

// The request bar covers the end of a phone's window. What gets the focus stops above it because the
// bar counts as covering that edge (RequestBar.tsx, tested in bookForSomeoneElse.screen.test.tsx),
// and globals.css leaves that room on every page (coveredEdges.test.tsx).
// jsdom has no layout: this reads the rules, and Chromium checks the paint.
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

it('fixes the bar only while it fits, and only on a phone', () => {
  expect(rule(phoneRules(), '.booking-cta:not([data-in-page])')?.position).toBe('fixed');
  const everywhere = Array.from(sheet.cssRules).filter((one): one is CSSStyleRule => one instanceof CSSStyleRule);
  expect(rule(everywhere, '.booking-cta')?.position ?? '').toBe('');
});

it('does not animate the scroll towards the focus: a second Tab would interrupt it', () => {
  const everywhere = Array.from(sheet.cssRules).filter((one): one is CSSStyleRule => one instanceof CSSStyleRule);
  expect(rule(everywhere, 'html:has(.page-container--book :focus-visible)')?.getPropertyValue('scroll-behavior')).toBe('auto');
});
