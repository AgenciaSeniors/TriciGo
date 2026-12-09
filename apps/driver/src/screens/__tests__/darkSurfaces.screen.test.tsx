// ============================================================
// The shared cards, fields and sheets of @tricigo/ui use the brand's dark
// surfaces, and the text on them stays readable (TG-101).
//
// In the dark theme the passenger's screens are the brand's navy (#0A0E1A,
// Screen bg="cuban"), but the shared components were neutral grays: Card
// #262626 (dark:bg-neutral-800), Input #141418, BottomSheet #171717
// (dark:bg-neutral-900) and DraggableSheet #141418. They now take cubanDark:
// elev1 #11172A for cards and fields, paper #0A0E1A for the sheets (darker than
// the grays they replace, so their text gains contrast, and a card on a sheet
// still stands out), and the opaque border #232839 (cubanDark.line over elev1).
//
// @tricigo/ui has no test runner of its own; like cardTints.test.ts, this runs
// in the driver, whose Tailwind config compiles packages/ui with the same preset
// as the passenger's. The classes are resolved with NativeWind's compiler in
// the dark scheme (support/nativewindColors), since react-native-web ignores them.
// ============================================================

import { describe, expect, it, vi } from 'vitest';
import { View } from 'react-native';
import { cubanDark, midnightEmber } from '@tricigo/theme';
import { getByText, renderScreen } from '@tricigo/screen-test/dom';
import { Card } from '@tricigo/ui/Card';
import { Input } from '@tricigo/ui/Input';
import { BottomSheet } from '@tricigo/ui/BottomSheet';
import { DraggableSheet } from '@tricigo/ui/DraggableSheet';
import { Text, type TextProps } from '@tricigo/ui/Text';
import {
  allClasses,
  backgroundBehind,
  compileNativewind,
  contrast,
  hex,
  paints,
  parseColor,
  textColor,
  type NativewindResolver,
  type Rgba,
} from './support/nativewindColors';

vi.mock('react-native', async (importOriginal) =>
  (await import('./support/nativewindColors')).classNameRecorder(await importOriginal<Record<string, unknown>>()),
);

// The screen-test stub is always light; these surfaces are about the dark theme.
vi.mock('nativewind', () => ({
  useColorScheme: () => ({ colorScheme: 'dark', setColorScheme: () => undefined, toggleColorScheme: () => undefined }),
  cssInterop: <T,>(component: T) => component,
  remapProps: <T,>(component: T) => component,
  vars: (v: Record<string, string>) => v,
}));

// The screen-test stub of the sheet drops its background style; this one paints it.
vi.mock('@gorhom/bottom-sheet', async () => {
  const React = await import('react');
  const { View: RNView, ScrollView } = await import('react-native');
  type Props = { children?: React.ReactNode; backgroundStyle?: object };
  const Sheet = React.forwardRef<unknown, Props>(function Sheet({ children, backgroundStyle }, ref) {
    React.useImperativeHandle(ref, () => ({}));
    return React.createElement(RNView, { testID: 'sheet-background', style: backgroundStyle }, children);
  });
  return {
    default: Sheet,
    BottomSheetScrollView: ({ children }: Props) => React.createElement(ScrollView, null, children),
    BottomSheetBackdrop: () => null,
  };
});

const ELEV1 = parseColor(cubanDark.bg.elev1)!;
const PAPER = parseColor(cubanDark.bg.paper)!;
const BORDER = parseColor(cubanDark.border)!;
// What the components sit on: the passenger's navy page, and #171717, the dark
// page of the few screens still on Screen bg="white".
const PAGES: Rgba[] = [parseColor(cubanDark.bg.paper)!, parseColor('#171717')!];

// The text colors of @tricigo/ui's Text. `inverse` is white for dark-on-light
// use and is not listed: it reads even better.
const TEXT_COLORS: NonNullable<TextProps['color']>[] = ['primary', 'secondary', 'tertiary', 'muted', 'accent', 'error'];

async function compiled(root: Element): Promise<NativewindResolver> {
  return compileNativewind(allClasses(root));
}

function byTestId(id: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (!el) throw new Error(`No element with testID ${id}`);
  return el;
}

/** The worst contrast of `el`'s text over every page it can sit on. */
function worstContrast(el: HTMLElement, nw: NativewindResolver) {
  const text = textColor(el, nw, 'dark');
  if (!text) throw new Error(`«${el.textContent}» has no color`);
  return PAGES.map((page) => {
    const bg = backgroundBehind(el, nw, 'dark', page);
    return { ratio: contrast(text.color, bg), why: `${hex(text.color)} (${text.from}) on ${hex(bg)}` };
  }).reduce((a, b) => (b.ratio < a.ratio ? b : a));
}

function expectColor(actual: { color: Rgba; from: string } | null, expected: Rgba) {
  expect(actual && hex(actual.color), actual?.from).toBe(hex(expected));
}

describe('Card in the dark theme', () => {
  it.each(['elevated', 'outlined', 'filled', 'surface'] as const)('%s is the navy elev1 surface', async (variant) => {
    const { container } = await renderScreen(Card, { variant, testID: 'card', children: null });
    const nw = await compiled(container);
    expectColor(paints(byTestId('card'), 'backgroundColor', nw, 'dark'), ELEV1);
  });

  it.each(['elevated', 'outlined', 'surface'] as const)('%s has the brand border', async (variant) => {
    const { container } = await renderScreen(Card, { variant, testID: 'card', children: null });
    const nw = await compiled(container);
    expectColor(paints(byTestId('card'), 'borderColor', nw, 'dark'), BORDER);
  });

  it.each(TEXT_COLORS)('Text color="%s" on it reads at 4.5:1 or more', async (color) => {
    const { container } = await renderScreen(() => (
      <Card variant="elevated">
        <Text color={color}>Texto de prueba</Text>
      </Card>
    ));
    const nw = await compiled(container);
    const m = worstContrast(getByText('Texto de prueba'), nw);
    expect(m.ratio, m.why).toBeGreaterThanOrEqual(4.5);
  });
});

describe('Input in the dark theme', () => {
  it('is a navy elev1 field', async () => {
    const { container } = await renderScreen(Input, { label: 'Nombre', placeholder: 'Tu nombre' });
    const nw = await compiled(container);
    const field = document.querySelector('input')!.parentElement!;
    expectColor(paints(field, 'backgroundColor', nw, 'dark'), ELEV1);
  });

  // The placeholder color belongs to TG-100 and is not checked here.
  it.each([
    ['the label', { label: 'Nombre' }, 'Nombre'],
    ['the hint', { label: 'Nombre', hint: 'Como en tu carné' }, 'Como en tu carné'],
    ['the error', { label: 'Nombre', error: 'Falta el nombre' }, 'Falta el nombre'],
  ] as const)('%s reads at 4.5:1 or more', async (_what, props, text) => {
    const { container } = await renderScreen(Input, props);
    const nw = await compiled(container);
    const m = worstContrast(getByText(text), nw);
    expect(m.ratio, m.why).toBeGreaterThanOrEqual(4.5);
  });

  it('the typed text reads at 4.5:1 or more', async () => {
    const { container } = await renderScreen(Input, { label: 'Nombre', defaultValue: 'Ana' });
    const nw = await compiled(container);
    const m = worstContrast(document.querySelector('input')!, nw);
    expect(m.ratio, m.why).toBeGreaterThanOrEqual(4.5);
  });
});

describe('sheets in the dark theme', () => {
  it('BottomSheet is the navy paper surface, and its text reads at 4.5:1 or more', async () => {
    await renderScreen(() => (
      <BottomSheet visible onClose={() => undefined}>
        {TEXT_COLORS.map((color) => (
          <Text key={color} color={color}>{`Texto ${color}`}</Text>
        ))}
      </BottomSheet>
    ));
    const nw = await compiled(document.body);
    const sheet = getByText('Texto primary').parentElement!;
    expectColor(paints(sheet, 'backgroundColor', nw, 'dark'), PAPER);
    for (const color of TEXT_COLORS) {
      const m = worstContrast(getByText(`Texto ${color}`), nw);
      expect(m.ratio, `${color}: ${m.why}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('DraggableSheet (theme="dark") is the navy paper surface with the brand border', async () => {
    await renderScreen(() => (
      <DraggableSheet snapPoints={['50%']} theme="dark">
        <View />
      </DraggableSheet>
    ));
    const nw = await compiled(document.body);
    const sheet = byTestId('sheet-background');
    expectColor(paints(sheet, 'backgroundColor', nw, 'dark'), PAPER);
    expectColor(paints(sheet, 'borderColor', nw, 'dark'), BORDER);
  });

  // Only the driver uses DraggableSheet (home, trip, trip complete), with the
  // Midnight Ember text colors. The tertiary one was 4.42:1 on #141418 and would
  // be 4.29:1 on elev1; on paper it is 4.64:1.
  it.each([
    ['map text primary', midnightEmber.map.text.primary],
    ['map text secondary', midnightEmber.map.text.secondary],
    ['map text tertiary', midnightEmber.map.text.tertiary],
    ['state info', midnightEmber.state.info],
    ['state danger', midnightEmber.state.danger],
  ])("the driver's %s on DraggableSheet reads at 4.5:1 or more", async (_what, color) => {
    await renderScreen(() => (
      <DraggableSheet snapPoints={['50%']} theme="dark">
        <Text style={{ color }}>Texto del viaje</Text>
      </DraggableSheet>
    ));
    const nw = await compiled(document.body);
    const m = worstContrast(getByText('Texto del viaje'), nw);
    expect(m.ratio, m.why).toBeGreaterThanOrEqual(4.5);
  });
});
