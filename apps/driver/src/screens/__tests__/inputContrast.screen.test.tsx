import { afterEach, describe, expect, it, vi } from 'vitest';
import { Platform } from 'react-native';
import { getByText, getField, renderScreen } from '@tricigo/screen-test/dom';
import { Input } from '@tricigo/ui/Input';
import { cubanDark, cubanLight } from '@tricigo/theme';
import {
  allClasses, backgroundBehind, classesOf, compileNativewind, contrast, hex, over, parseColor, textColor,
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

// An iPhone cut the lower part of the letters while the person wrote: the line height of `text-base`
// is taller than the font, and a field of one line puts the text at the bottom of it.
describe('the text of a field', () => {
  const os = Platform.OS;
  afterEach(() => { (Platform as { OS: string }).OS = os; });
  const draw = async (system: string) => {
    (Platform as { OS: string }).OS = system;
    await renderScreen(() => (
      <>
        <Input placeholder="one" />
        <Input placeholder="phone" phoneCountryCode="+53" />
        <Input placeholder="several" multiline />
      </>
    ));
    return ['one', 'phone', 'several'].map((name) => {
      const field = getField(name);
      return [classesOf(field).includes('text-base'), field.style.fontSize, field.style.minHeight];
    });
  };

  it('has no line height of its own in one line on an iPhone, with the same size and height', async () => {
    const free = [false, '14px', '21px'];
    expect(await draw('ios')).toEqual([free, free, [true, '', '']]);
    // «+53» has the size of the number and no line height either: it sat 1.7 points higher.
    const prefix = getByText('+53');
    expect([classesOf(prefix).includes('text-base'), prefix.style.fontSize]).toEqual([false, '14px']);
    expect((prefix.parentElement as HTMLElement).style.alignItems).not.toBe('baseline');
  });

  it('is `text-base` on Android', async () => {
    expect(await draw('android')).toEqual([[true, '', ''], [true, '', ''], [true, '', '']]);
  });
});
