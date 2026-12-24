import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { GuestRideForm } from '../components/GuestRideForm';

it('reserves room for the fixed request bar when tabbing through the guest form', async () => {
  await renderScreen(() => <GuestRideForm value={{ name: '', phone: '' }} onChange={() => {}} />);
  const style = document.createElement('style');
  style.textContent = readFileSync(resolve(__dirname, '../components/guest-ride.css'), 'utf8');
  document.head.append(style);
  try {
    const controls = document.querySelectorAll<HTMLElement>('.guest-ride-form button, .guest-ride-form input');
    expect(controls).toHaveLength(4);
    // jsdom has no layout. Match the actual focus targets to the mobile
    // rules and check clearance against the measured bar plus outline.
    const rules = Array.from(style.sheet?.cssRules ?? [])
      .filter((rule): rule is CSSMediaRule =>
        rule instanceof CSSMediaRule && rule.conditionText === '(max-width: 768px)')
      .flatMap(group => Array.from(group.cssRules));
    const scrolling = rules.find((rule): rule is CSSStyleRule =>
      rule instanceof CSSStyleRule && rule.selectorText === 'html:has(.guest-ride-form :focus-visible)');
    expect(scrolling?.style.getPropertyValue('scroll-behavior')).toBe('auto');
    for (const control of controls) {
      control.focus();
      expect(document.activeElement).toBe(control);
      const margin = rules.find((rule): rule is CSSStyleRule =>
        rule instanceof CSSStyleRule && control.matches(rule.selectorText)
          && !!rule.style.getPropertyValue('scroll-margin-block'));
      const clearance = margin?.style.getPropertyValue('scroll-margin-block');
      expect(clearance).toBeDefined();
      const [start = '', end = ''] = clearance?.split(/\s+/) ?? [];
      for (const value of [start, end]) expect(value).toMatch(/^\d+(\.\d+)?rem$/);
      // The header already has 80px of root scroll padding.
      for (const [root, header, bar] of [[16, 69, 119], [32, 126, 234]] as const) {
        expect(parseFloat(start) * root + 80).toBeGreaterThan(header + 4);
        expect(parseFloat(end) * root).toBeGreaterThan(bar + 4);
      }
    }
  } finally {
    style.remove();
  }
});
