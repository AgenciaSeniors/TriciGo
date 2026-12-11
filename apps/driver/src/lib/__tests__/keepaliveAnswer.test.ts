import { describe, it, expect, vi } from 'vitest';
import { answerKeepaliveNudge, type KeepaliveDeps } from '../keepaliveAnswer';

// The silent keepalive nudge (00694): the server sends it when this phone stopped sending
// heartbeats, and the woken app answers for the driver on shift on this device.

function deps(overrides: Partial<KeepaliveDeps> = {}): KeepaliveDeps & { answer: ReturnType<typeof vi.fn> } {
  const answer = vi.fn(async () => {});
  return {
    readShiftDriverId: async () => 'dp-1',
    readPosition: async () => ({ latitude: 23.1352, longitude: -82.3597 }),
    answer,
    ...overrides,
  } as KeepaliveDeps & { answer: ReturnType<typeof vi.fn> };
}

describe('answerKeepaliveNudge', () => {
  it('answers with the position when it can read one', async () => {
    const d = deps();
    await expect(answerKeepaliveNudge(d)).resolves.toBe('answered_with_position');
    expect(d.answer).toHaveBeenCalledWith('dp-1', { latitude: 23.1352, longitude: -82.3597 });
  });

  it('answers without a position when there is none (no "always" permission)', async () => {
    const d = deps({ readPosition: async () => null });
    await expect(answerKeepaliveNudge(d)).resolves.toBe('answered');
    expect(d.answer).toHaveBeenCalledWith('dp-1', null);
  });

  it('still answers when reading the position fails', async () => {
    const d = deps({
      readPosition: async () => {
        throw new Error('location unavailable');
      },
    });
    await expect(answerKeepaliveNudge(d)).resolves.toBe('answered');
    expect(d.answer).toHaveBeenCalledWith('dp-1', null);
  });

  it('drops a position that is not a real coordinate', async () => {
    const d = deps({ readPosition: async () => ({ latitude: Number.NaN, longitude: -82.3597 }) });
    await expect(answerKeepaliveNudge(d)).resolves.toBe('answered');
    expect(d.answer).toHaveBeenCalledWith('dp-1', null);
  });

  // TG-77 (cross-review): a keepalive skipped for lack of a session was logged as answered.
  it('says when the answer was skipped for lack of a session', async () => {
    const d = deps({ answer: vi.fn(async () => 'no_session' as const) });
    await expect(answerKeepaliveNudge(d)).resolves.toBe('no_session');
    expect(d.answer).toHaveBeenCalledWith('dp-1', { latitude: 23.1352, longitude: -82.3597 });
  });

  it('does nothing when no driver is on shift on this device', async () => {
    const d = deps({ readShiftDriverId: async () => null });
    await expect(answerKeepaliveNudge(d)).resolves.toBe('no_shift');
    expect(d.answer).not.toHaveBeenCalled();
  });

  it('gives up on a position that takes too long, and answers without it', async () => {
    vi.useFakeTimers();
    try {
      const d = deps({ readPosition: () => new Promise(() => {}) });
      const result = answerKeepaliveNudge(d, { positionTimeoutMs: 8_000 });
      await vi.advanceTimersByTimeAsync(8_000);
      await expect(result).resolves.toBe('answered');
      expect(d.answer).toHaveBeenCalledWith('dp-1', null);
    } finally {
      vi.useRealTimers();
    }
  });
});
