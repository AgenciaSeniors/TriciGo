import React from 'react';
import { Platform, Switch as RNSwitch } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, press } from '@tricigo/screen-test/dom';
import { Switch, SWITCH_COLORS } from '@tricigo/ui/Switch';
import { SettingsRow } from '@/components/settings/SettingsRow';

// TG-104: switches looked different from one row to the next (a scaled
// one next to a full-size one, a knob in the platform's teal on an orange
// track). The settings row now draws the shared @tricigo/ui Switch: the
// system switch at its system size, in the brand colours.

const BRAND_ORANGE = 'rgb(255, 77, 0)';
const TRACK_OFF = 'rgb(209, 209, 209)'; // neutral[300]
const THUMB_OFF = 'rgb(82, 82, 82)';
const WHITE = 'rgb(255, 255, 255)';

/** react-native-web draws a switch as a box with a track, a knob and a checkbox. */
function switchParts(label: string) {
  const input = document.querySelector<HTMLInputElement>(`input[role="switch"][aria-label="${label}"]`);
  if (!input) throw new Error(`no switch labelled ${label}`);
  const box = input.parentElement as HTMLElement;
  const [track, knob] = Array.from(box.children) as HTMLElement[];
  return { input, box, track: track!, knob: knob! };
}

function Row({ value, onValueChange, title = 'Guía por voz' }: { value: boolean; onValueChange: (v: boolean) => void; title?: string }) {
  return <SettingsRow icon="volume-high-outline" title={title} toggle={{ value, onValueChange }} />;
}

describe('SettingsRow draws the shared switch', () => {
  it('a row with a toggle has a switch, read by the row title, that turns the setting on', async () => {
    const onValueChange = vi.fn();
    await renderScreen(() => <Row value={false} onValueChange={onValueChange} />);
    const { input } = switchParts('Guía por voz');
    expect(input.checked).toBe(false);
    await press(input);
    expect(onValueChange).toHaveBeenCalledWith(true);
  });

  it('on: brand orange track; off: neutral track and a visible gray knob', async () => {
    await renderScreen(() => (
      <>
        <Row value title="Encendido" onValueChange={vi.fn()} />
        <Row value={false} title="Apagado" onValueChange={vi.fn()} />
      </>
    ));
    expect(switchParts('Encendido').track.style.backgroundColor).toBe(BRAND_ORANGE);
    const off = switchParts('Apagado');
    expect(off.track.style.backgroundColor).toBe(TRACK_OFF);
    expect(off.knob.style.backgroundColor).toBe(THUMB_OFF);
  });

  it('every row gets the same switch size, with no scale', async () => {
    await renderScreen(() => (
      <>
        <Row value title="Uno" onValueChange={vi.fn()} />
        <Row value={false} title="Dos" onValueChange={vi.fn()} />
      </>
    ));
    const a = switchParts('Uno').box.style;
    const b = switchParts('Dos').box.style;
    expect([a.width, a.height]).toEqual([b.width, b.height]);
    expect(a.transform).toBe('');
    expect(b.transform).toBe('');
  });

  it('disabled reaches the switch', async () => {
    await renderScreen(() => (
      <SettingsRow icon="chatbubble-ellipses-outline" title="Alertas por SMS" toggle={{ value: true, onValueChange: vi.fn(), disabled: true }} />
    ));
    expect(switchParts('Alertas por SMS').input.disabled).toBe(true);
  });
});

describe('@tricigo/ui Switch', () => {
  const originalOS = Platform.OS;
  afterEach(() => {
    (Platform as { OS: string }).OS = originalOS;
  });

  it('hands the system switch the brand colours on both platforms, and no style', () => {
    const element = Switch({ value: true, onValueChange: vi.fn(), accessibilityLabel: 'x' });
    expect(element.type).toBe(RNSwitch);
    const props = element.props as React.ComponentProps<typeof RNSwitch>;
    expect(props.trackColor).toEqual({ false: SWITCH_COLORS.trackOff, true: SWITCH_COLORS.trackOn });
    expect(SWITCH_COLORS.trackOn).toBe('#FF4D00');
    // Without thumbColor the "on" knob takes the AppCompat accent on Android.
    expect(props.thumbColor).toBe('#FFFFFF');
    // Without it, iOS only paints the border of the off track.
    expect(props.ios_backgroundColor).toBe(SWITCH_COLORS.trackOff);
    expect(props.style).toBeUndefined();
  });

  it('drops a style a caller sneaks in, so it cannot be scaled or stretched', async () => {
    const sneaky = { style: { transform: [{ scale: 0.85 }], width: 60 } } as object;
    await renderScreen(() => <Switch value onValueChange={vi.fn()} accessibilityLabel="Escalado" {...sneaky} />);
    const { box } = switchParts('Escalado');
    expect(box.style.transform).toBe('');
    expect(box.style.width).toBe('40px'); // react-native-web's own size
  });

  it('on the web the "on" knob is white too, not react-native-web\'s teal', async () => {
    (Platform as { OS: string }).OS = 'web';
    await renderScreen(() => <Switch value onValueChange={vi.fn()} accessibilityLabel="Web" />);
    expect(switchParts('Web').knob.style.backgroundColor).toBe(WHITE);
  });
});
