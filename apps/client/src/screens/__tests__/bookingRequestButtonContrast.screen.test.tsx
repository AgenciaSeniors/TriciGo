// ============================================================
// The booking sheet's main button reads on the orange (TG-399).
//
// Seen on the emulator on 2026-12-23: with TG-399's dark ink on every other
// orange surface of the selecting screen, "Solicitar viaje Moto · 3,131 CUP"
// was still white on #FF4D00 (3.3:1), because BookingRequestButton set its own
// colour instead of using the shared primary Button.
// ============================================================

import { afterEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, isDisabled, press, renderScreen } from '@tricigo/screen-test/dom';
import { colors, cubanDark, cubanLight } from '@tricigo/theme';
import { buttonDisabledColors } from '@tricigo/ui/Button';
import { BookingRequestButton } from '@/components/BookingRequestButton';
import { themeStore } from '@/stores/theme.store';

type Rgb = [number, number, number];

function fromCss(css: string): Rgb {
  const parts = css.match(/\d+(\.\d+)?/g);
  if (!parts || parts.length < 3) throw new Error(`not an rgb() colour: "${css}"`);
  return [Number(parts[0]), Number(parts[1]), Number(parts[2])];
}

function fromHex(hex: string): Rgb {
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
}

function luminance([r, g, b]: Rgb): number {
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

describe('booking request button on the orange (TG-399)', () => {
  it('sits on primary-500 at rest', async () => {
    const { container } = await renderScreen(() => (
      <BookingRequestButton label="Solicitar viaje Moto" price="3,131 CUP" onPress={() => {}} />
    ));
    const button = container.querySelector('[data-testid="booking-request-button"]');
    expect(button).not.toBeNull();
    expect(fromCss(getComputedStyle(button!).backgroundColor)).toEqual(fromHex(colors.primary[500]));
  });

  it('writes the label and the price at 4.5:1 or more, at rest and pressed', async () => {
    await renderScreen(() => (
      <BookingRequestButton label="Solicitar viaje Moto" price="3,131 CUP" onPress={() => {}} />
    ));
    for (const text of ['Solicitar viaje Moto', '3,131 CUP']) {
      const ink = fromCss(getComputedStyle(getByText(text)).color);
      for (const fill of [colors.primary[500], colors.primary[600]]) {
        expect(contrast(ink, fromHex(fill)), `${text} on ${fill}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

// Measured on an iPhone on 2026-12-25: the whole button was drawn at 50 %, so "Calculando..."
// read at 2.3:1 on the dark sheet and at 1.9:1 on the light one (TG-101).
describe.each([
  ['light', cubanLight.bg.elev1],
  ['dark', cubanDark.bg.elev1],
] as const)('booking request button that cannot be pressed, %s', (scheme, sheet) => {
  const before = themeStore.getState().mode;
  afterEach(() => themeStore.getState().setMode(before));

  const parts = () => ({
    fill: document.querySelector<HTMLElement>('[data-testid="booking-request-button"]')!,
    texts: ['booking-request-label', 'booking-request-price']
      .map((id) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)).filter((el) => el !== null),
  });
  // What the eye gets: a faded box shows its own colours and the sheet behind it.
  const seen = (css: string, el: Element): Rgb => {
    let opacity = 1;
    for (let up: Element | null = el; up; up = up.parentElement) opacity *= Number(getComputedStyle(up).opacity || 1);
    const behind = fromHex(sheet);
    return fromCss(css).map((v, i) => v * opacity + behind[i]! * (1 - opacity)) as Rgb;
  };

  type Case = { label: string; price?: string; disabled: boolean; loading?: boolean };
  it.each<[string, Case]>([
    ['calculating the price', { label: 'Calculando...', disabled: true, loading: true }],
    ['pricing again', { label: 'Actualizando tarifa…', disabled: true, loading: true }],
    ['off with a price, without a connection', { label: 'Solicitar viaje Moto', price: '3,131 CUP', disabled: true }],
    ['off for another reason', { label: 'El viaje es demasiado largo', disabled: true }],
  ])('%s: every text reads at 4.5:1 or more', async (_name, props) => {
    themeStore.getState().setMode(scheme);
    const onPress = vi.fn();
    await renderScreen(() => <BookingRequestButton {...props} onPress={onPress} />);
    const { fill, texts } = parts();
    expect(texts).toHaveLength(props.price ? 2 : 1);
    const background = seen(getComputedStyle(fill).backgroundColor, fill);
    for (const text of texts) {
      expect(contrast(seen(getComputedStyle(text).color, text), background), text.textContent!).toBeGreaterThanOrEqual(4.5);
    }
    const button = getButton(props.price ? `${props.label} · ${props.price}` : props.label);
    expect(isDisabled(button)).toBe(true);
    await press(button);
    expect(onPress).not.toHaveBeenCalled();
  });

  // The rule of the shared Button: busy keeps the orange and shows the spinner, off goes quiet.
  it('stays orange while it calculates, and takes the quiet colours when it is off', async () => {
    themeStore.getState().setMode(scheme);
    const quiet = buttonDisabledColors[scheme];
    const { unmount } = await renderScreen(() => <BookingRequestButton label="Calculando..." onPress={() => {}} disabled loading />);
    expect(fromCss(getComputedStyle(parts().fill).backgroundColor)).toEqual(fromHex(colors.primary[500]));
    expect(document.querySelector('[role="progressbar"]')).not.toBeNull();
    await unmount();

    await renderScreen(() => <BookingRequestButton label="El viaje es demasiado largo" onPress={() => {}} disabled />);
    expect(fromCss(getComputedStyle(parts().fill).backgroundColor)).toEqual(fromHex(quiet.fill));
    expect(fromCss(getComputedStyle(parts().texts[0]!).color)).toEqual(fromHex(quiet.label));
    expect(document.querySelector('[role="progressbar"]')).toBeNull();
  });
});
