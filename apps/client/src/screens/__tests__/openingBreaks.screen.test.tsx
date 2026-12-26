// ============================================================
// An opening that breaks (TG-457). It is a decoration above the app: the app
// goes on without it, and what waited for it (the keyboard, the permissions,
// the sheets) goes on too, also when it breaks before it was ever drawn.
// ============================================================

import React, { act } from 'react';
import { AccessibilityInfo, Dimensions } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { playTimings } from '@tricigo/screen-test/animated';
import { advance, getButton, getField, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { Button } from '@tricigo/ui/Button';
import { Input } from '@tricigo/ui/Input';
import { bootMotion, openingCovers, openingGone, OpeningSplash, resetMotionForTests, useOpeningCovers, useOpeningDrawn, useOpeningVisible } from '@tricigo/ui/motion';

const drawing = vi.hoisted(() => ({ breaks: false, redraw: () => {} }));
vi.mock('../../../../../packages/ui/src/motion/OpeningBolt', async (original) => breakable(await original(), 'OpeningBolt'));
vi.mock('../../../../../packages/ui/src/motion/OpeningHops', async (original) => breakable(await original(), 'OpeningHops'));

/** The real drawing, until the test says that it breaks. */
async function breakable(module: unknown, name: string) {
  const { createElement, useState } = await import('react');
  const Real = (module as Record<string, React.ComponentType<object>>)[name]!;
  return {
    [name]: (props: object) => {
      const [, redraw] = useState(0);
      drawing.redraw = () => redraw((n) => n + 1);
      if (drawing.breaks) throw new Error(`${name} broke`);
      return createElement(Real, props);
    },
  };
}

const image = { uri: 'x.png' };
const vehicles = { moto: image, auto: image, triciclo: image };
const onError = vi.fn();
const onPress = vi.fn();
const hideNativeSplash = vi.fn();

function App() {
  const [drawn, onPinLoad] = useOpeningDrawn(true, hideNativeSplash);
  const [visible, onMoved] = useOpeningVisible(drawn, true);
  return (
    <>
      <Input placeholder="Teléfono" autoFocus />
      <Button title="Entrar" onPress={onPress} />
      <Sheet />
      <OpeningSplash visible={visible} playing={drawn} onPinLoad={onPinLoad} onMoved={onMoved} onError={onError} tagline="Cuba" pinSource={image} wordmarkSource={image} vehicles={vehicles} />
    </>
  );
}
/** Like the sheets that open by themselves at the start. */
const Sheet = () => (useOpeningCovers() ? null : <Button title="Activar notificaciones" onPress={() => {}} />);

beforeEach(() => {
  resetMotionForTests();
  drawing.breaks = false;
  vi.useFakeTimers();
  playTimings();
  vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1 });
  vi.spyOn(console, 'error').mockImplementation(() => {}); // React says it too
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe.each([
  ['the bolt', '1', 'OpeningBolt'],
  ['the first opening', null, 'OpeningHops'],
])('%s breaks', (_name, seen, component) => {
  const boot = async () => {
    bootMotion({ device: { os: 'android', totalMemory: 6 * 1024 ** 3, apiLevel: 34, yearClass: null }, version: '2.0.0', storage: { getItem: async (key) => (key.includes('first_opening') ? seen : null), setItem: async () => {} } });
    await advance(0);
    expect(openingCovers()).toBe(true);
  };
  const goesOn = async () => {
    expect(openingCovers()).toBe(false);
    expect(document.querySelector('[data-testid="opening"]')).toBeNull();
    expect(onError).toHaveBeenCalledTimes(1);
    expect((onError.mock.calls[0]![0] as Error).message).toBe(`${component} broke`);
    expect(screenText()).toContain('Activar notificaciones');
    await advance(500);
    expect(document.activeElement).toBe(getField('Teléfono'));
    expect(hideNativeSplash).toHaveBeenCalledTimes(1);
    await press(getButton('Entrar'));
    expect(onPress).toHaveBeenCalledTimes(1);
  };

  it('before it was ever drawn', async () => {
    drawing.breaks = true;
    await boot();
    const gone = vi.fn();
    void openingGone().then(gone);
    await renderScreen(App);
    expect(gone).toHaveBeenCalledTimes(1);
    await goesOn();
  });

  it('in the middle', async () => {
    await boot();
    const gone = vi.fn();
    void openingGone().then(gone);
    await renderScreen(App);
    expect(document.querySelector('[data-testid="opening"]')).not.toBeNull();
    await advance(700);
    expect(gone).not.toHaveBeenCalled();
    drawing.breaks = true;
    await act(async () => { drawing.redraw(); });
    expect(gone).toHaveBeenCalledTimes(1);
    await goesOn();
  });
});
