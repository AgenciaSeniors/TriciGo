import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';

const ui = vi.hoisted(() => ({
  position: 500,
  now: 0,
  frame: undefined as undefined | ((frame: { timestamp: number }) => void),
  reaction: undefined as undefined | (() => void),
  crossings: [] as { at: number; height: number }[],
}));
vi.mock('@gorhom/bottom-sheet', () => ({
  useBottomSheet: () => ({ animatedPosition: { get value() { return ui.position; } } }),
}));
vi.mock('react-native-reanimated', async () => {
  const { useEffect, useRef } = await import('react');
  return {
    useSharedValue: (initial: unknown) => useRef({ value: initial }).current,
    useFrameCallback: (callback: (frame: { timestamp: number }) => void) => {
      useEffect(() => {
        ui.frame = callback;
        return () => { ui.frame = undefined; };
      }, [callback]);
    },
    useAnimatedReaction: (prepare: () => number, react: (height: number, previous: number | null) => void) => {
      useEffect(() => {
        let previous: number | null = null;
        ui.reaction = () => {
          const height = prepare();
          react(height, previous);
          previous = height;
        };
        return () => { ui.reaction = undefined; };
      }, [prepare, react]);
    },
    runOnJS: (callback: (height: number) => void) => (height: number) => {
      ui.crossings.push({ at: ui.now, height });
      callback(height);
    },
  };
});

import { TripSheetViewport } from './TripSheetViewport';
import { useTripSheetStore } from '@/stores/tripSheet.store';

function tick(at: number, position = ui.position) {
  ui.now = at;
  vi.setSystemTime(at);
  ui.position = position;
  ui.reaction?.();
  ui.frame?.({ timestamp: at });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(0);
  ui.position = 500;
  ui.now = 0;
  ui.crossings = [];
  useTripSheetStore.setState({ rideId: null, height: 0 });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('trip sheet UI to JS sampling', () => {
  it.each([60, 120])('throttles a %i Hz drag before crossing and delivers the final height', async (hz) => {
    await renderScreen(() => <TripSheetViewport rideId="trip-test" windowHeight={800} topInset={100} />);
    for (let frame = 0; frame < hz; frame++) tick(frame * 1000 / hz, 500 - frame);
    // The final position, received inside the 80 ms interval, still reaches the store once the
    // movement ends, without another gesture and without a per-frame callback.
    const finalHeight = 700 - (500 - (hz - 1));
    expect(ui.frame).toBeUndefined();
    vi.advanceTimersByTime(200);
    expect(ui.crossings.length).toBeGreaterThan(1);
    for (let index = 1; index < ui.crossings.length; index++) {
      expect(ui.crossings[index]!.at - ui.crossings[index - 1]!.at).toBeGreaterThanOrEqual(80);
    }
    expect(useTripSheetStore.getState()).toMatchObject({ rideId: 'trip-test', height: finalHeight });
    // A still sheet does not cross at all.
    const settledCalls = ui.crossings.length;
    for (let frame = hz + 20; frame < hz * 3; frame++) tick(frame * 1000 / hz);
    vi.advanceTimersByTime(200);
    expect(ui.crossings).toHaveLength(settledCalls);
  });
});
