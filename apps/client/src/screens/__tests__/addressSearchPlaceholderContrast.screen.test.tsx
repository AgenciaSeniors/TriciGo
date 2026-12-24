// ============================================================
// TG-100, cross-review of #1578 round 1 (B3): the placeholder of the address
// search field reaches 4.5:1 on the field's own background in both themes.
// The field is `bg-neutral-100 dark:bg-cuban-dark-elev2` (navy since #2057); nativewind classes are
// not painted by react-native-web, so the test resolves them from the
// tailwind preset the app compiles with. The placeholder colour is the one
// react-native-web hands to ::placeholder (`--placeholderTextColor`).
// Dark was darkColors.text.tertiary #8A8A8A on #262626: 4.38:1.
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getField, renderScreen } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { contrast } from '../../__tests__/contrast';
import { AddressSearchInput } from '@/components/AddressSearchInput';
import { themeStore } from '@/stores/theme.store';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const preset = require('../../../../../packages/theme/tailwind-preset.js') as {
  theme: { extend: { colors: Record<'neutral' | 'cuban-dark', Record<string, string>> } };
};

/** The background class the field container carries for this theme, resolved from the preset. */
function fieldBackground(field: HTMLElement, mode: 'light' | 'dark'): string {
  // react-native-web drops `className` from the DOM: read it from the React elements above the field.
  const key = Object.keys(field).find((k) => k.startsWith('__reactFiber$'));
  if (!key) throw new Error('no React fiber on the field');
  type Fiber = { memoizedProps?: { className?: unknown }; return: Fiber | null };
  for (let f: Fiber | null = (field as unknown as Record<string, Fiber>)[key]!; f; f = f.return) {
    const cls = typeof f.memoizedProps?.className === 'string' ? f.memoizedProps.className : '';
    const light = /(?:^|\s)bg-neutral-(\d+)(?:\s|$)/.exec(cls);
    if (light) {
      const dark = /(?:^|\s)dark:bg-(neutral|cuban-dark)-(\w+)(?:\s|$)/.exec(cls);
      const [family, step] = mode === 'dark' ? [dark?.[1], dark?.[2]] : ['neutral', light[1]];
      const color = family && step && preset.theme.extend.colors[family as 'neutral' | 'cuban-dark']?.[step];
      if (!color) throw new Error(`no ${mode} background on ${cls}`);
      return color;
    }
  }
  throw new Error('no background class above the field');
}

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
});
afterEach(() => { themeStore.setState({ resolvedScheme: 'light' } as never); });

describe.each(['light', 'dark'] as const)('address search placeholder, %s theme', (mode) => {
  it('reaches 4.5:1 on the field background', async () => {
    themeStore.setState({ resolvedScheme: mode } as never);
    await renderScreen(() => <AddressSearchInput onSelect={() => {}} />);
    await act(async () => { themeStore.setState({ resolvedScheme: mode } as never); });
    const field = getField(tr('ride.search_address', { ns: 'rider' })) as HTMLElement;
    const hint = getComputedStyle(field).getPropertyValue('--placeholderTextColor').trim() || field.style.getPropertyValue('--placeholderTextColor').trim();
    expect(hint, 'a placeholder colour').toMatch(/^#|^rgb/);
    const bg = fieldBackground(field, mode);
    const ratio = contrast(hint, bg);
    expect(ratio, `${mode}: ${hint} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  }, 30000);
});
