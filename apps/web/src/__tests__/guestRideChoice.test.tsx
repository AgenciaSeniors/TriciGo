import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { press, renderScreen } from '@tricigo/screen-test/dom';
import type { GuestRideContact } from '@tricigo/utils';
import { GuestRideForm } from '../components/GuestRideForm';

function Choice({ disabled = false }: { disabled?: boolean }) {
  const [value, onChange] = useState<GuestRideContact | null>(null);
  return <GuestRideForm value={value} onChange={onChange} disabled={disabled} />;
}

function expectChoice(selected: HTMLButtonElement, other: HTMLButtonElement) {
  expect(selected.getAttribute('aria-pressed')).toBe('true');
  expect(other.getAttribute('aria-pressed')).toBe('false');
  expect(selected.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
  expect(other.querySelector('svg')).toBeNull();
  expect(selected.classList.contains('btn-primary-solid')).toBe(true);
  expect(other.classList.contains('btn-secondary-outline')).toBe(true);
}

it.each(['es', 'en', 'pt'])('keeps the visible selection and pressed state together in %s', async (lng) => {
  await i18n.changeLanguage(lng);
  await renderScreen(Choice);
  const [self, guest] = Array.from(document.querySelectorAll('fieldset button'));
  if (!(self instanceof HTMLButtonElement && guest instanceof HTMLButtonElement)) {
    throw new Error('Both passenger choices must be buttons');
  }
  const names = [self.textContent, guest.textContent];
  expect(names).toEqual(['self', 'guest'].map((key) => i18n.t('web:guest_ride.' + key)));
  expectChoice(self, guest);
  await press(guest);
  expectChoice(guest, self);
  expect([self.textContent, guest.textContent]).toEqual(names);
  expect(document.querySelectorAll('fieldset input')).toHaveLength(2);
  await press(self);
  expectChoice(self, guest);
  expect(document.querySelectorAll('fieldset input')).toHaveLength(0);
});

it('keeps both choices disabled during submission', async () => {
  await renderScreen(Choice, { disabled: true });
  expect(document.querySelectorAll('fieldset button:disabled')).toHaveLength(2);
});

it('keeps an outline on each guest field when forced colors remove the focus shadow', async () => {
  await renderScreen(Choice);
  await press(document.querySelectorAll<HTMLButtonElement>('fieldset button')[1]!);
  const fields = document.querySelectorAll<HTMLInputElement>('fieldset input');
  expect(fields).toHaveLength(2);

  // jsdom cannot emulate a system palette. Check which forced-color rules
  // match each focused control. Chromium checks actual paint separately.
  const style = document.createElement('style');
  style.textContent = readFileSync(resolve(__dirname, '../app/globals.css'), 'utf8');
  document.head.append(style);
  try {
    const media = Array.from(style.sheet!.cssRules).filter((rule): rule is CSSMediaRule =>
      rule instanceof CSSMediaRule && rule.conditionText === '(forced-colors: active)',
    );
    const rules = media.flatMap(group => Array.from(group.cssRules));
    for (const field of fields) {
      field.focus();
      expect(document.activeElement).toBe(field);
      const cue = rules.find((rule): rule is CSSStyleRule =>
        rule instanceof CSSStyleRule && field.matches(rule.selectorText) && !!rule.style.outline,
      );
      expect(cue?.style.outline.toLowerCase()).toBe('2px solid highlight');
      expect(cue?.style.outlineOffset).toBe('2px');
    }
  } finally {
    style.remove();
  }
});
