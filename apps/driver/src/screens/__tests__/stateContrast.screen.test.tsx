import { describe, expect, it, vi } from 'vitest';
import { getByText, renderScreen } from '@tricigo/screen-test/dom';
import { EmptyState } from '@tricigo/ui/EmptyState';
import { ErrorState } from '@tricigo/ui/ErrorState';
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

// Preserve the glyph color when rendering without a native font.
vi.mock('@expo/vector-icons', async () => {
  const { createElement } = await import('react');
  return {
    Ionicons: ({ name, color }: { name: string; color: string }) =>
      createElement('span', { 'data-icon': name, style: { color } }),
  };
});

describe.each([
  { scheme: 'light', forceDark: false },
  { scheme: 'dark', forceDark: false },
  { scheme: 'light', forceDark: true },
] as const)('TG-7 state contrast in $scheme with forceDark=$forceDark', ({ scheme, forceDark }) => {
  it.each(['empty', 'error'])('keeps the %s icon and both labels readable', async (state) => {
    theme.colorScheme = scheme;
    const props = { title: 'Title', description: 'Description', forceDark };
    await renderScreen(() => state === 'empty'
      ? <EmptyState icon="newspaper-outline" {...props} />
      : <ErrorState {...props} />);
    const title = getByText(props.title);
    const root = title.parentElement!;
    const glyph = root.querySelector('[data-icon]')!;
    const nw = await compileNativewind(allClasses(root));
    const surface = forceDark || scheme === 'dark' ? cubanDark : cubanLight;
    for (const paper of Object.values(surface.bg)) {
      for (const element of [glyph, title, getByText(props.description)]) {
        const bg = backgroundBehind(element, nw, scheme, parseColor(paper)!);
        const fg = over(textColor(element, nw, scheme)!.color, bg);
        const detail = `${element.getAttribute('data-icon') ?? element.textContent} ${hex(fg)} on ${hex(bg)}`;
        // 4.5:1 for the text, 3:1 for the icon (30 px, WCAG 1.4.11).
        expect.soft(contrast(fg, bg), detail).toBeGreaterThanOrEqual(element === glyph ? 3 : 4.5);
      }
    }
  });
});
