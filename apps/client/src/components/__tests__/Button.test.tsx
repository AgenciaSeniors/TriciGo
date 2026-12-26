// ============================================================
// TG-100 — a disabled <Button> can be read, and can say what is missing.
//
// It used to be its own colours at 50 % opacity: white on the faded orange,
// 1.9:1. Now it is grey with a dark label (light) or a light label (dark),
// set inline so no className can win over it. `disabledReason` puts a short
// line under it, read by screen readers with the button.
// ============================================================

import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { getButton, isDisabled, press, renderScreen } from '@tricigo/screen-test/dom';
import { Button, buttonDisabledColors, type ButtonProps } from '@tricigo/ui/Button';
import { colors, cubanDark, cubanLight, midnightEmber } from '@tricigo/theme';
import { blend, contrast, toHex } from '../../__tests__/contrast';

const AA = 4.5;

function Harness(props: Partial<ButtonProps> & { className?: string }) {
  return <Button title="Enviar reporte" onPress={() => undefined} {...props} />;
}

/** The element that paints the button's background, and the one with its label. */
function parts(name = 'Enviar reporte') {
  const button = getButton(name);
  const label = Array.from(button.querySelectorAll<HTMLElement>('*')).find((el) => el.textContent === name && el.children.length === 0)!;
  return { button, label, fill: getComputedStyle(button), labelColor: toHex(getComputedStyle(label).color) };
}

/** Props of the <Pressable> inside what Button returns (react-native-web drops accessibilityHint). */
function pressableProps(props: ButtonProps): Record<string, unknown> {
  // nativewind's useColorScheme is a plain function in the screen tests, so
  // Button can be called outside a render to read the tree it returns.
  let el = Button(props) as React.ReactElement<Record<string, unknown>>;
  while (el.props.accessibilityRole !== 'button') {
    const kids = React.Children.toArray(el.props.children as React.ReactNode) as React.ReactElement<Record<string, unknown>>[];
    el = kids[0]!;
  }
  return el.props;
}

describe('disabled colours', () => {
  it('the old disabled primary was unreadable (why this changed)', () => {
    const fadedOrange = blend(colors.brand.orange, 0.5, '#FFFFFF');
    expect(contrast('#FFFFFF', fadedOrange)).toBeLessThan(2);
  });

  it.each(['light', 'dark'] as const)('the %s label passes AA on the grey fill', (scheme) => {
    const c = buttonDisabledColors[scheme];
    expect(contrast(c.label, c.fill)).toBeGreaterThanOrEqual(AA);
  });

  it('the light label passes AA on the light surfaces (outline and ghost have no fill)', () => {
    for (const bg of ['#FFFFFF', cubanLight.bg.paper, cubanLight.bg.elev2, colors.neutral[50], colors.neutral[100]]) {
      expect(contrast(buttonDisabledColors.light.label, bg), bg).toBeGreaterThanOrEqual(AA);
    }
  });

  it('the dark label passes AA on the dark surfaces', () => {
    for (const bg of [cubanDark.bg.paper, cubanDark.bg.elev1, cubanDark.bg.elev2, colors.neutral[900], '#0d0d1a', '#1a1a2e', '#252540']) {
      expect(contrast(buttonDisabledColors.dark.label, bg), bg).toBeGreaterThanOrEqual(AA);
    }
  });

  // TG-101: it was #262626 with a #404040 outline, loose greys on navy pages. The driver's pages are
  // near black and a disabled button must not be harder to find there either.
  const DARK_SURFACES = {
    paper: cubanDark.bg.paper, elev1: cubanDark.bg.elev1, elev2: cubanDark.bg.elev2,
    driverCanvas: midnightEmber.map.bg.canvas, driverSurface: midnightEmber.map.bg.surface,
    driverElevated: midnightEmber.map.bg.elevated, signUp: '#0d0d1a', signUpCard: '#1a1a2e',
  };

  it.each(Object.entries(DARK_SURFACES))('the dark fill and outline are seen on %s at least as well as the greys they replace', (_name, bg) => {
    expect(contrast(buttonDisabledColors.dark.fill, bg)).toBeGreaterThan(contrast('#262626', bg));
    expect(contrast(buttonDisabledColors.dark.border, bg)).toBeGreaterThan(contrast('#404040', bg));
  });

  it.each(['fill', 'border'] as const)('the dark %s is a navy, not a grey', (part) => {
    const [r, , b] = [1, 3, 5].map((i) => parseInt(buttonDisabledColors.dark[part].slice(i, i + 2), 16));
    expect(b! - r!).toBeGreaterThanOrEqual(16);
  });

  it('a disabled button is still told from one that works', () => {
    for (const on of [colors.primary[500], colors.neutral[100], colors.error.DEFAULT]) {
      expect(contrast(buttonDisabledColors.dark.fill, on), on).toBeGreaterThanOrEqual(3);
    }
    expect(contrast(buttonDisabledColors.dark.border, colors.primary[500])).toBeGreaterThan(2);
  });
});

describe('<Button disabled>', () => {
  it('applies labelColor inline on an enabled button', async () => {
    await renderScreen(Harness, { labelColor: colors.brand.black });
    expect(toHex(parts().label.style.color)).toBe(colors.brand.black.toLowerCase());
    expect(parts().labelColor).toBe(colors.brand.black.toLowerCase());
  });

  it.each([false, true])('keeps the disabled palette over labelColor (forceDark=%s)', async (forceDark) => {
    await renderScreen(Harness, { disabled: true, forceDark, labelColor: colors.brand.black });
    const dc = buttonDisabledColors[forceDark ? 'dark' : 'light'];
    expect(parts().labelColor).toBe(dc.label.toLowerCase());
    expect(toHex(parts().fill.backgroundColor)).toBe(dc.fill.toLowerCase());
  });

  it('keeps labelColor on the label and the spinner while loading (the fill does not change)', () => {
    const children = React.Children.toArray(
      pressableProps({ title: 'Enviar', loading: true, disabled: true, labelColor: colors.brand.black }).children as React.ReactNode,
    ) as React.ReactElement<{ className?: string; style?: { color?: string }; color?: string }>[];
    expect(children[0]!.props.color).toBe(colors.brand.black);
    expect(children.at(-1)!.props.style).toEqual({ color: colors.brand.black });
    const plain = React.Children.toArray(
      pressableProps({ title: 'Enviar', loading: true, disabled: true }).children as React.ReactNode,
    ) as React.ReactElement<{ style?: unknown; color?: string }>[];
    // Black on the brand's orange since TG-399.
    expect(plain[0]!.props.color).toBe(colors.neutral[950]);
    expect(plain.at(-1)!.props.style).toBeUndefined();
  });

  it('keeps the primary label class and has no inline override without labelColor', () => {
    const children = React.Children.toArray(pressableProps({ title: 'Enviar' }).children as React.ReactNode);
    const label = children.at(-1) as React.ReactElement<{ className: string; style?: unknown }>;
    expect(label.props.className).toBe('text-base font-bold text-neutral-950 text-center');
    expect(label.props.style).toBeUndefined();
  });

  it('is grey with a readable label, at full opacity, and ignores a press', async () => {
    const onPress = vi.fn();
    await renderScreen(Harness, { disabled: true, onPress });
    const { button, fill, labelColor } = parts();

    expect(isDisabled(button)).toBe(true);
    expect(toHex(fill.backgroundColor)).toBe(buttonDisabledColors.light.fill.toLowerCase());
    expect(labelColor).toBe(buttonDisabledColors.light.label.toLowerCase());
    expect(contrast(labelColor, toHex(fill.backgroundColor))).toBeGreaterThanOrEqual(AA);
    expect(fill.opacity === '' || fill.opacity === '1').toBe(true);

    await press(button);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('wins over a background the caller passes in style', async () => {
    await renderScreen(Harness, { disabled: true, style: { backgroundColor: '#FF0000' } });
    expect(toHex(parts().fill.backgroundColor)).toBe(buttonDisabledColors.light.fill.toLowerCase());
  });

  it('uses the dark greys with forceDark', async () => {
    await renderScreen(Harness, { disabled: true, forceDark: true });
    const { fill, labelColor } = parts();
    expect(toHex(fill.backgroundColor)).toBe(buttonDisabledColors.dark.fill.toLowerCase());
    expect(labelColor).toBe(buttonDisabledColors.dark.label.toLowerCase());
  });

  it('an outline button keeps no fill and gets a grey border', async () => {
    await renderScreen(Harness, { disabled: true, variant: 'outline' });
    const { fill, labelColor } = parts();
    expect(fill.backgroundColor === 'transparent' || fill.backgroundColor === 'rgba(0, 0, 0, 0)').toBe(true);
    expect(toHex(fill.borderTopColor)).toBe(buttonDisabledColors.light.border.toLowerCase());
    expect(labelColor).toBe(buttonDisabledColors.light.label.toLowerCase());
  });

  it('an enabled button keeps its own colours', async () => {
    await renderScreen(Harness, {});
    const { button, labelColor } = parts();
    expect(isDisabled(button)).toBe(false);
    expect(labelColor).not.toBe(buttonDisabledColors.light.label.toLowerCase());
    expect(pressableProps({ title: 'Enviar' }).accessibilityState).toEqual({ disabled: false, busy: false });
  });

  it.each([false, true])('explicitly clears busy after loading (disabled=%s)', (disabled) => {
    const props = { title: 'Reintentar', disabled };
    const loading = pressableProps({ ...props, loading: true });
    expect(loading.accessibilityState).toEqual({ disabled: true, busy: true });

    // Android can retain the previous announcement when the key is omitted.
    const idle = pressableProps({ ...props, loading: false });
    expect(idle.accessibilityLabel).toBe(props.title);
    expect(idle.accessibilityState).toEqual({ disabled, busy: false });
  });

  it('a loading button keeps its colours, is busy and cannot be pressed', async () => {
    const onPress = vi.fn();
    await renderScreen(Harness, { loading: true, disabled: true, onPress, disabledReason: 'Falta algo' });
    const { button, labelColor } = parts();
    expect(isDisabled(button)).toBe(true);
    expect(pressableProps({ title: 'Enviar', loading: true }).accessibilityState).toEqual({ disabled: true, busy: true });
    expect(labelColor).not.toBe(buttonDisabledColors.light.label.toLowerCase());
    expect(document.body.textContent).not.toContain('Falta algo');
    await press(button);
    expect(onPress).not.toHaveBeenCalled();
  });
});

describe('disabledReason', () => {
  const REASON = 'Elige una categoría.';

  it('shows the reason under a disabled button, in a polite live region', async () => {
    await renderScreen(Harness, { disabled: true, disabledReason: REASON });
    const { button } = parts();
    const live = document.querySelector('[aria-live="polite"]');
    expect(live?.textContent).toBe(REASON);
    // Under the button, not inside it: the button's name stays its title.
    expect(button.contains(live)).toBe(false);
    expect(button.compareDocumentPosition(live!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(button.getAttribute('aria-label')).toBe('Enviar reporte');
  });

  it('reads the reason as the button hint while disabled', () => {
    expect(pressableProps({ title: 'Enviar', disabled: true, disabledReason: REASON }).accessibilityHint).toBe(REASON);
  });

  it('the reason text is readable', async () => {
    await renderScreen(Harness, { disabled: true, disabledReason: REASON });
    const reason = document.querySelector('[aria-live="polite"]')!.firstElementChild as HTMLElement;
    const color = toHex(getComputedStyle(reason).color);
    for (const bg of ['#FFFFFF', cubanLight.bg.paper, cubanLight.bg.elev2]) {
      expect(contrast(color, bg), bg).toBeGreaterThanOrEqual(AA);
    }
  });

  it('hides the reason, and its hint, once the button is enabled', async () => {
    await renderScreen(Harness, { disabled: false, disabledReason: REASON });
    expect(document.body.textContent).not.toContain(REASON);
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toBe('');
    expect(pressableProps({ title: 'Enviar', disabledReason: REASON }).accessibilityHint).toBeUndefined();
  });

  it('a caller that does not pass it gets the button alone: no wrapper, no hint, no live region', async () => {
    const { container } = await renderScreen(Harness, { disabled: true });
    expect(container.querySelector('[aria-live]')).toBeNull();
    expect(container.firstElementChild).toBe(getButton('Enviar reporte'));
    expect(pressableProps({ title: 'Enviar', disabled: true })).not.toHaveProperty('accessibilityHint');
  });

  it("keeps a caller's own hint when there is no reason to show", () => {
    expect(pressableProps({ title: 'Enviar', accessibilityHint: 'Envía el reporte' }).accessibilityHint).toBe('Envía el reporte');
  });
});
