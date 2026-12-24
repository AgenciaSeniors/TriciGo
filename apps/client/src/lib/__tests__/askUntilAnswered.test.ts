// ============================================================
// A read that has to answer (TG-8): asked again after a cut, and never after it is not needed.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const signal = vi.hoisted(() => ({ listeners: new Set<() => void>() }));
vi.mock('@tricigo/api', () => ({
  onDeviceReconnect: (listener: () => void) => { signal.listeners.add(listener); return () => { signal.listeners.delete(listener); }; },
}));
import { askUntilAnswered } from '../askUntilAnswered';

const back = () => { for (const listener of [...signal.listeners]) listener(); };
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => { vi.useFakeTimers(); signal.listeners.clear(); });
afterEach(() => { vi.useRealTimers(); });

describe('askUntilAnswered', () => {
  it('asks once when it answers, and lets go of the signal', async () => {
    const ask = vi.fn(async () => 'line');
    const got = vi.fn();
    askUntilAnswered(ask, got);
    await wait(10 * 60_000);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(got).toHaveBeenCalledExactlyOnceWith('line');
    expect(signal.listeners.size).toBe(0);
  });

  it('an error and an empty answer are both no answer: it waits longer each time, never over 30 s', async () => {
    const ask = vi.fn(async (): Promise<string | null> => null);
    ask.mockRejectedValueOnce(new Error('Network request failed'));
    const failed = vi.fn();
    askUntilAnswered(ask, vi.fn(), failed);
    await wait(0);
    expect(failed).toHaveBeenCalledTimes(1);
    const times: number[] = [];
    for (let s = 1; s <= 120; s++) {
      const before = ask.mock.calls.length;
      await wait(1_000);
      if (ask.mock.calls.length > before) times.push(s);
    }
    expect(times).toEqual([3, 9, 21, 45, 75, 105]);
  });

  it('asks at once when the signal is back, and only once', async () => {
    const ask = vi.fn(async (): Promise<string | null> => null);
    askUntilAnswered(ask, vi.fn());
    await wait(100);
    ask.mockResolvedValue('line');
    back();
    await wait(60_000);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('stopped, it neither asks again nor gives an answer that was on its way', async () => {
    let answer: (v: string) => void = () => undefined;
    const ask = vi.fn(() => new Promise<string>((resolve) => { answer = resolve; }));
    const got = vi.fn();
    const stop = askUntilAnswered(ask, got);
    stop();
    answer('line');
    back();
    await wait(60_000);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(got).not.toHaveBeenCalled();
  });
});
