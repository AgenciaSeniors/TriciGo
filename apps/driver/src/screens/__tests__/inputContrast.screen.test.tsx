import { describe, expect, it, vi } from 'vitest';
import { getByText, renderScreen } from '@tricigo/screen-test/dom';
import { Input } from '@tricigo/ui/Input';
import { cubanDark, cubanLight } from '@tricigo/theme';
import {
  allClasses, backgroundBehind, compileNativewind, contrast, hex, over, parseColor, textColor,
  type Scheme,
} from './support/nativewindColors';

const theme = vi.hoisted(() => ({ colorScheme: 'light' as Scheme }));
vi.mock('nativewind', () => ({ useColorScheme: () => theme }));
vi.mock('react-native', async (importOriginal) =>
  (await import('./support/nativewindColors')).classNameRecorder(await importOriginal<Record<string, unknown>>()),
);

describe.each([
  { scheme: 'light', variant: undefined },
  { scheme: 'dark', variant: undefined },
  { scheme: 'light', variant: 'dark' },
  { scheme: 'dark', variant: 'light' },
] as const)('TG-100 Input in $scheme with variant=$variant', ({ scheme, variant }) => {
  it('keeps the hint, validation error and phone prefix readable', async () => {
    theme.colorScheme = scheme;
    await renderScreen(() => (
      <>
        <Input variant={variant} label="Name" hint="Hint" />
        <Input variant={variant} label="Phone" phoneCountryCode="+53" error="Error" />
      </>
    ));

    const nw = await compileNativewind(allClasses(document.body));
    const surface = (variant ?? scheme) === 'dark' ? cubanDark : cubanLight;
    for (const paper of Object.values(surface.bg)) {
      for (const label of ['Hint', 'Error', '+53']) {
        const element = getByText(label);
        // The prefix sits inside the field, the messages on the surrounding surface.
        const bg = backgroundBehind(element, nw, scheme, parseColor(paper)!);
        const fg = over(textColor(element, nw, scheme)!.color, bg);
        const detail = `${label} ${hex(fg)} on ${hex(bg)}`;
        expect.soft(contrast(fg, bg), detail).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
