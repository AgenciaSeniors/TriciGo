/** The phone's first answer never undoes a change that came before it (Codex R-01 of #2074). */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { AccessibilityInfo } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useReducedMotion } from '@tricigo/ui/hooks/useReducedMotion';

let root: Root;
let reduced: boolean;
let change: (on: boolean) => void;
let answer: (on: boolean) => void;
let fail: (error: Error) => void;

function Probe() {
  reduced = useReducedMotion();
  return null;
}

beforeEach(async () => {
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockImplementation(
    () => new Promise<boolean>((resolve, reject) => { answer = resolve; fail = reject; }),
  );
  vi.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((_name: string, listener: (on: boolean) => void) => {
    change = listener;
    return { remove: () => {} };
  }) as never);
  root = createRoot(document.createElement('div'));
  await act(async () => { root.render(<Probe />); });
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
});

describe('useReducedMotion', () => {
  it('takes the first answer', async () => {
    await act(async () => answer(true));
    expect(reduced).toBe(true);
  });

  it('keeps a change that came before the first answer', async () => {
    await act(async () => change(true));
    await act(async () => answer(false));
    expect(reduced).toBe(true);
  });

  it('keeps a change when the first question fails late', async () => {
    await act(async () => change(true));
    await act(async () => fail(new Error('no service')));
    expect(reduced).toBe(true);
  });

  it('follows each later change', async () => {
    await act(async () => change(true));
    await act(async () => change(false));
    expect(reduced).toBe(false);
  });
});
