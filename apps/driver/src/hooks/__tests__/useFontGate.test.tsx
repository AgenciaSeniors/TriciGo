import React from 'react';
import { Text } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, screenText, advance, flush } from '@tricigo/screen-test/dom';
import { FONT_LOAD_TIMEOUT_MS, useFontGate } from '@/hooks/useFontGate';

// TG-104: the driver now loads more fonts at start. expo-font's useFonts keeps
// `loaded` false for good when one font fails, so a root layout that waits for
// `loaded` would never leave the splash screen. useFontGate opens the app when
// the fonts load, fail, or take too long, and says which (onError, onTimeout,
// onLateSettle) so a slow start does not go unnoticed.

interface FontState {
  loaded: boolean;
  error: Error | null;
}

let setState: (s: FontState) => void = () => {};
const onError = vi.fn();
const onTimeout = vi.fn();
const onLateSettle = vi.fn();

function Probe() {
  const [state, set] = React.useState<FontState>({ loaded: false, error: null });
  setState = set;
  // A new object on every render, as a caller writing it inline would pass.
  const ready = useFontGate(state.loaded, state.error, { onError, onTimeout, onLateSettle });
  return <Text>{ready ? 'app open' : 'splash'}</Text>;
}

async function update(s: FontState) {
  setState(s);
  await flush();
}

describe('useFontGate', () => {
  beforeEach(() => {
    // Fakes performance.now too (vitest 4 fakes every timer it can).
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

  describe('the timeout callback', () => {
    it('is called once when the wait runs out, and not again after a late load', async () => {
      await renderScreen(Probe);
      await advance(FONT_LOAD_TIMEOUT_MS - 1);
      expect(onTimeout).not.toHaveBeenCalled();
      await advance(1);
      expect(onTimeout).toHaveBeenCalledTimes(1);
      expect(onTimeout.mock.calls[0]![0]).toBeGreaterThanOrEqual(FONT_LOAD_TIMEOUT_MS);
      expect(onTimeout.mock.calls[0]![0]).toBeLessThan(FONT_LOAD_TIMEOUT_MS + 100);

      await advance(2500);
      await update({ loaded: true, error: null });
      await advance(10_000);
      await update({ loaded: true, error: null });
      expect(onTimeout).toHaveBeenCalledTimes(1);
      // The late load is reported once, with how long it really took.
      expect(onLateSettle).toHaveBeenCalledTimes(1);
      const [outcome, elapsed] = onLateSettle.mock.calls[0]!;
      expect(outcome).toBe('loaded');
      expect(elapsed).toBeGreaterThanOrEqual(FONT_LOAD_TIMEOUT_MS + 2500);
      expect(elapsed).toBeLessThan(FONT_LOAD_TIMEOUT_MS + 2600);
      expect(onError).not.toHaveBeenCalled();
    });

    it('is not called when the fonts load in time', async () => {
      await renderScreen(Probe);
      await advance(FONT_LOAD_TIMEOUT_MS - 100);
      await update({ loaded: true, error: null });
      await advance(FONT_LOAD_TIMEOUT_MS * 10);
      expect(onTimeout).not.toHaveBeenCalled();
      expect(onLateSettle).not.toHaveBeenCalled();
    });

    it('is not called when a font fails in time', async () => {
      await renderScreen(Probe);
      await update({ loaded: false, error: new Error('font failed to load') });
      await advance(FONT_LOAD_TIMEOUT_MS * 10);
      expect(onTimeout).not.toHaveBeenCalled();
      expect(onLateSettle).not.toHaveBeenCalled();
      expect(onError).toHaveBeenCalledTimes(1);
    });

    it('says a late failure is a failure, and still reports the error', async () => {
      await renderScreen(Probe);
      await advance(FONT_LOAD_TIMEOUT_MS + 4000);
      const error = new Error('font failed to load');
      await update({ loaded: false, error });
      expect(onTimeout).toHaveBeenCalledTimes(1);
      expect(onLateSettle).toHaveBeenCalledTimes(1);
      expect(onLateSettle.mock.calls[0]![0]).toBe('error');
      expect(onLateSettle.mock.calls[0]![1]).toBeGreaterThanOrEqual(FONT_LOAD_TIMEOUT_MS + 4000);
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError).toHaveBeenCalledWith(error);
    });

    it('is not restarted by re-renders before the timeout', async () => {
      await renderScreen(Probe);
      for (let i = 0; i < 5; i++) {
        await advance(FONT_LOAD_TIMEOUT_MS / 5);
        await update({ loaded: false, error: null }); // a new handlers object each time
      }
      expect(onTimeout).toHaveBeenCalledTimes(1);
    });
  });
});
