import React from 'react';
import { Text } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, screenText, advance, flush } from '@tricigo/screen-test/dom';
import { FONT_LOAD_TIMEOUT_MS, useFontGate } from '@/hooks/useFontGate';

// TG-104: the driver now loads more fonts at start. expo-font's useFonts keeps
// `loaded` false for good when one font fails, so a root layout that waits for
// `loaded` would never leave the splash screen. useFontGate opens the app when
// the fonts load, fail, or take too long.

interface FontState {
  loaded: boolean;
  error: Error | null;
}

let setState: (s: FontState) => void = () => {};
const onError = vi.fn();

function Probe() {
  const [state, set] = React.useState<FontState>({ loaded: false, error: null });
  setState = set;
  const ready = useFontGate(state.loaded, state.error, onError);
  return <Text>{ready ? 'app open' : 'splash'}</Text>;
}

async function update(s: FontState) {
  setState(s);
  await flush();
}

describe('useFontGate', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps the splash while the fonts load, then opens', async () => {
    await renderScreen(Probe);
    expect(screenText()).toBe('splash');
    await advance(FONT_LOAD_TIMEOUT_MS - 100);
    expect(screenText()).toBe('splash');
    await update({ loaded: true, error: null });
    expect(screenText()).toBe('app open');
    expect(onError).not.toHaveBeenCalled();
  });

  it('opens when a font fails, and reports the error once', async () => {
    await renderScreen(Probe);
    const error = new Error('font failed to load');
    await update({ loaded: false, error });
    expect(screenText()).toBe('app open');
    await update({ loaded: false, error });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(error);
  });

  it('opens with the system font when the fonts take too long', async () => {
    await renderScreen(Probe);
    await advance(FONT_LOAD_TIMEOUT_MS);
    expect(screenText()).toBe('app open');
    // A late load does not close it again.
    await update({ loaded: true, error: null });
    expect(screenText()).toBe('app open');
  });
});
