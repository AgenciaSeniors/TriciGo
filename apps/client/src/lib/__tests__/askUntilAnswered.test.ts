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

  it('an error and an empty answer are both no answer: it waits longer each time, up to five minutes', async () => {
    const ask = vi.fn(async (): Promise<string | null> => null);
    ask.mockRejectedValueOnce(new Error('Network request failed'));
    const failed = vi.fn();
    askUntilAnswered(ask, vi.fn(), failed);
    await wait(0);
    expect(failed).toHaveBeenCalledTimes(1);
    const times: number[] = [];
    for (let s = 1; s <= 1_200; s++) {
      const before = ask.mock.calls.length;
      await wait(1_000);
      if (ask.mock.calls.length > before) times.push(s);
    }
    // Eight times in the first ten minutes: a route that does not exist looks the same as a cut.
    expect(times).toEqual([3, 9, 21, 45, 93, 189, 381, 681, 981]);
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

  it('a request left open by the cut does not hold the next one, and its own failure does not count', async () => {
    const open: Array<{ resolve: (v: string | null) => void; reject: (e: Error) => void }> = [];
    const ask = vi.fn(() => new Promise<string | null>((resolve, reject) => { open.push({ resolve, reject }); }));
    const got = vi.fn();
    const failed = vi.fn();
    askUntilAnswered(ask, got, failed);
    back();
    expect(ask).toHaveBeenCalledTimes(2);
    open[0]!.reject(new Error('Network request failed'));
    await wait(10_000);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(failed).not.toHaveBeenCalled();
    open[1]!.resolve('line');
    await wait(0);
    expect(got).toHaveBeenCalledExactlyOnceWith('line');
  });

  it('an old answer that comes first does not stand for the one asked after the cut', async () => {
    const open: Array<(v: string | null) => void> = [];
    const ask = vi.fn(() => new Promise<string | null>((resolve) => { open.push(resolve); }));
    const got = vi.fn();
    askUntilAnswered(ask, got);
    back();
    open[0]!('before the cut');
    await wait(0);
    expect(got).not.toHaveBeenCalled();
    open[1]!('after the cut');
    await wait(0);
    expect(got).toHaveBeenCalledExactlyOnceWith('after the cut');
  });

  it('and if the new one fails, it is asked again', async () => {
    const open: Array<(v: string | null) => void> = [];
    const ask = vi.fn(() => new Promise<string | null>((resolve) => { open.push(resolve); }));
    const got = vi.fn();
    askUntilAnswered(ask, got);
    back();
    open[0]!('before the cut');
    open[1]!(null);
    await wait(3_000);
    expect(ask).toHaveBeenCalledTimes(3);
    open[2]!('now');
    await wait(0);
    expect(got).toHaveBeenCalledExactlyOnceWith('now');
  });

  it('one that answers after it was given up, with no other on its way, is an answer', async () => {
    let answer: (v: string) => void = () => undefined;
    const ask = vi.fn(() => new Promise<string>((resolve) => { answer = resolve; }));
    const got = vi.fn();
    askUntilAnswered(ask, got);
    await wait(46_000);
    answer('slow');
    await wait(0);
    expect(got).toHaveBeenCalledExactlyOnceWith('slow');
    await wait(60_000);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('one that fails after it was given up does not put off the next', async () => {
    let fail: (e: Error) => void = () => undefined;
    const ask = vi.fn(() => new Promise<string>((_, reject) => { fail = reject; }));
    const failed = vi.fn();
    askUntilAnswered(ask, vi.fn(), failed);
    await wait(46_000);
    fail(new Error('Network request failed'));
    await wait(2_100);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(failed).toHaveBeenCalledTimes(1);
  });

  it('a request that never ends is no answer, and is asked again', async () => {
    const ask = vi.fn((): Promise<string | null> => new Promise(() => undefined));
    askUntilAnswered(ask, vi.fn());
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
