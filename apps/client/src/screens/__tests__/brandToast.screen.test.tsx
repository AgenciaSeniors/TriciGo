// ============================================================
// TG-103: the toasts of both apps use the brand colours.
//
// Both root layouts pass `brandToastConfig` to <Toast /> (the wiring has its own
// test in each app). The screen tests replace react-native-toast-message with an
// empty component, so this renders the config's entries directly, the way the
// library calls them, and reads what react-native-web drew.
// ============================================================

import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ToastConfigParams } from 'react-native-toast-message';
import { colors } from '@tricigo/theme';
import { press, renderScreen } from '@tricigo/screen-test/dom';
import { contrast, DARK_BACKGROUNDS, LIGHT_BACKGROUNDS, OFF_BRAND, sameColour } from './colour';

// The shared stub drops the icon colour; this one keeps it.
vi.mock('@expo/vector-icons', () => ({
  Ionicons: ({ name, color }: { name: string; color: string }) =>
    createElement('span', { 'data-icon': name, 'data-color': color, 'aria-hidden': true }),
}));

import { BrandToast, brandToastConfig, type BrandToastKind } from '@tricigo/ui/BrandToast';

const KINDS: BrandToastKind[] = ['success', 'info', 'error'];

/** What react-native-toast-message 2.3.3 hands to a config entry (ToastUI.js). */
function params(overrides: Partial<ToastConfigParams<unknown>> = {}): ToastConfigParams<unknown> {
  return {
    position: 'top',
    type: 'success',
    isVisible: true,
    text1: 'Viaje solicitado',
    text2: 'Buscando conductor cerca de ti',
    show: vi.fn(),
    hide: vi.fn(),
    onPress: vi.fn(),
    props: undefined,
    ...overrides,
  };
}

async function renderToast(kind: BrandToastKind, p: ToastConfigParams<unknown> = params({ type: kind })) {
  const { container } = await renderScreen(() => <>{brandToastConfig[kind](p)}</>);
  const box = container.querySelector<HTMLElement>(`[data-testid="brandToast-${kind}"]`);
  if (!box) throw new Error(`no ${kind} toast drawn`);
  const icon = box.querySelector<HTMLElement>('[data-icon]')!;
  const texts = Array.from(box.querySelectorAll<HTMLElement>('[dir="auto"]'));
  return { box, icon, texts, style: window.getComputedStyle(box) };
}

/** Every element of a React element tree, depth first. */
function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  return [el, ...elements(el.props.children as ReactNode)];
}

describe('brand toasts (TG-103)', () => {
  it.each(KINDS)('%s: Trici Black surface with white title and a readable message', async (kind) => {
    const { style, texts } = await renderToast(kind);
    expect(sameColour(style.backgroundColor, colors.brand.black)).toBe(true);
    expect(texts.map((t) => t.textContent)).toEqual(['Viaje solicitado', 'Buscando conductor cerca de ti']);
    const [title, message] = texts.map((t) => window.getComputedStyle(t).color);
    expect(sameColour(title!, colors.brand.white)).toBe(true);
    // Small text: 4.5:1 or more. Measured: 18.9:1 and 7.5:1.
    expect(contrast(title!, style.backgroundColor)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(message!, style.backgroundColor)).toBeGreaterThanOrEqual(4.5);
  });

  it('uses orange for success and info and gray for general errors', async () => {
    const accents: Record<string, string> = {};
    for (const kind of KINDS) {
      const { style, icon } = await renderToast(kind);
      accents[kind] = style.borderLeftColor;
      expect(sameColour(icon.dataset.color!, style.borderLeftColor)).toBe(true);
    }
    expect(sameColour(accents.success!, colors.brand.orange)).toBe(true);
    expect(sameColour(accents.info!, colors.brand.orange)).toBe(true);
    expect(sameColour(accents.error!, colors.neutral[500])).toBe(true);
  });

  it('emergency failures keep the orange leading bar and alert icon', async () => {
    const { style, icon } = await renderToast('emergency');
    expect(sameColour(style.borderLeftColor, '#FF4D00')).toBe(true);
    expect(sameColour(icon.dataset.color!, '#FF4D00')).toBe(true);
    expect(icon.dataset.icon).toBe('alert-circle');
  });

  it('ordinary errors keep the gray leading bar and icon', async () => {
    const { style, icon } = await renderToast('error');
    expect(sameColour(style.borderLeftColor, '#737373')).toBe(true);
    expect(sameColour(icon.dataset.color!, '#737373')).toBe(true);
  });

  it('nothing drawn is off the brand palette', async () => {
    for (const kind of KINDS) {
      const { box, icon, texts, style } = await renderToast(kind);
      const drawn = [
        style.backgroundColor,
        style.borderLeftColor,
        icon.dataset.color!,
        ...texts.map((t) => window.getComputedStyle(t).color),
      ];
      for (const c of drawn) {
        for (const off of Object.values(OFF_BRAND)) expect(sameColour(c, off)).toBe(false);
        // The library's default message grey (2.9:1 on its white box).
        expect(sameColour(c, '#979797')).toBe(false);
      }
      expect(box.querySelectorAll('[data-icon]')).toHaveLength(1);
    }
  });

  it('success and info are told apart by the icon, not only by colour', async () => {
    const icons = [];
    for (const kind of KINDS) icons.push((await renderToast(kind)).icon.dataset.icon);
    expect(icons).toEqual(['checkmark-circle', 'information-circle', 'alert-circle']);
    expect(new Set(icons).size).toBe(3);
  });

  it.each(KINDS)('%s: icon and leading bar read on the surface and on light and dark screens', async (kind) => {
    const { style, icon } = await renderToast(kind);
    // Icons and the edge of a component: 3:1 or more.
    expect(contrast(icon.dataset.color!, style.backgroundColor)).toBeGreaterThanOrEqual(3);
    for (const screen of [...LIGHT_BACKGROUNDS, ...DARK_BACKGROUNDS]) {
      expect(contrast(style.borderLeftColor, screen)).toBeGreaterThanOrEqual(3);
    }
  });

  it.each(KINDS)('%s: the box is the library default and grows with a long text, up to three lines (TG-476)', async (kind) => {
    const long = 'Conexión inestable. Toca "Verificar" otra vez para seguir con tu cuenta';
    const { style, texts } = await renderToast(kind, params({ type: kind, text1: long, text2: long }));
    expect(style.height).toBe('');
    // react-native-toast-message 2.3.3 BaseToast: 340 × 60, 5 px leading bar, 6 px radius.
    expect([style.width, style.minHeight, style.borderLeftWidth, style.borderTopLeftRadius]).toEqual([
      '340px',
      '60px',
      '5px',
      '6px',
    ]);
    for (const t of texts) {
      const s = window.getComputedStyle(t);
      // Three lines and then "…": in one, a reason lost its end.
      expect([s.getPropertyValue('-webkit-line-clamp'), s.whiteSpace, s.textOverflow]).toEqual(['3', 'pre-wrap', 'ellipsis']);
      expect(t.textContent).toBe(long);
    }
  });

  it.each([...KINDS, 'emergency'] as const)('%s: limits the toast to the available width (TG-349)', async (kind) => {
    const { style } = await renderToast(kind);
    // The library centers the touch target. An uncapped 340-point box starts
    // at −10 in a 320-point window and loses the entire five-point accent.
    expect(style.width).toBe('340px');
    expect(style.maxWidth).toBe('100%');
  });

  it('without text2 only the title is drawn, as before', async () => {
    const { texts } = await renderToast('error', params({ type: 'error', text2: undefined }));
    expect(texts.map((t) => t.textContent)).toEqual(['Viaje solicitado']);
  });

  it('a tap reaches the onPress the toast was shown with', async () => {
    const onPress = vi.fn();
    const { box } = await renderToast('info', params({ type: 'info', onPress }));
    await press(box);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it.each(KINDS)('%s: a screen reader reads the same text as before, and not the icon', async (kind) => {
    const { box } = await renderToast(kind);
    // Same as the library's TouchableOpacity: no role, and its text is text1 then text2.
    expect(box.getAttribute('role')).toBeNull();
    expect(box.textContent).toBe('Viaje solicitado' + 'Buscando conductor cerca de ti');

    // The native props that hide the icon from TalkBack and VoiceOver
    // (react-native-web does not draw them).
    const tree = BrandToast({ kind, text1: 'a', text2: 'b' });
    const iconWrap = elements(tree).find((e) => e.props.testID === `brandToast-${kind}-icon`);
    expect(iconWrap?.props).toMatchObject({
      accessible: false,
      accessibilityElementsHidden: true,
      importantForAccessibility: 'no-hide-descendants',
    });
  });
});
