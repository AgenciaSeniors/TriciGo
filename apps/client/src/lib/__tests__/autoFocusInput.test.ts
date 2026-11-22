import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requestKeyboardFor, scheduleAutoFocus, type FocusableInput } from '../autoFocusInput';

// QA R3-03 (round 4, 2026-11-20): the add-stop search on the service screen gets the focus but
// no keyboard. logcat: `ImeTracker onFailed at PHASE_CLIENT_VIEW_SERVED`: focus() ran before
// Android connected the field to the keyboard, so the field is retried while the keyboard is not up.
//
// QA R7-01 (round 7, 2026-11-22): that retry used to blur and focus again. On a slow phone the
// keyboard takes longer than the retry to show, Keyboard.isVisible() is still false, and the blur
// closes the keyboard that was on its way (4 of 6 openings on the emulator). A retry now asks for
// the keyboard again without ever blurring the field.

function fakeInput(focused = false) {
  const state = { focused, calls: [] as string[] };
  const input: FocusableInput = {
    focus: () => { state.calls.push('focus'); state.focused = true; },
    requestKeyboard: () => { state.calls.push('requestKeyboard'); },
    isFocused: () => state.focused,
  };
  return { input, state };
}

describe('scheduleAutoFocus', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('focuses once and stops when the keyboard shows', () => {
    const { input, state } = fakeInput();
    let keyboard = false;
    scheduleAutoFocus(() => input, () => keyboard);

    vi.advanceTimersByTime(150);
    expect(state.calls).toEqual(['focus']);
    keyboard = true;
    vi.advanceTimersByTime(2000);
    expect(state.calls).toEqual(['focus']);
  });

  it('asks for the keyboard again while the field is focused but the keyboard is not shown', () => {
    const { input, state } = fakeInput();
    let keyboard = false;
    scheduleAutoFocus(() => input, () => keyboard);

    vi.advanceTimersByTime(150);
    vi.advanceTimersByTime(450);
    expect(state.calls).toEqual(['focus', 'requestKeyboard']);
    keyboard = true;
    vi.advanceTimersByTime(2000);
    expect(state.calls).toEqual(['focus', 'requestKeyboard']);
  });

  it('never blurs the field: a blur closes a keyboard that is still on its way (R7-01)', () => {
    const { input, state } = fakeInput();
    const blur = vi.fn();
    scheduleAutoFocus(() => ({ ...input, blur }) as FocusableInput, () => false);

    vi.advanceTimersByTime(10_000);
    expect(blur).not.toHaveBeenCalled();
    expect(state.focused).toBe(true);
  });

  it('gives up after the last retry', () => {
    const { input, state } = fakeInput();
    scheduleAutoFocus(() => input, () => false);

    vi.advanceTimersByTime(10_000);
    expect(state.calls).toEqual(['focus', 'requestKeyboard', 'requestKeyboard']);
  });

  it('does not take the focus back when the rider moved it elsewhere', () => {
    const { input, state } = fakeInput();
    scheduleAutoFocus(() => input, () => false);

    vi.advanceTimersByTime(150);
    state.focused = false; // the rider tapped a recent place
    vi.advanceTimersByTime(5000);
    expect(state.calls).toEqual(['focus']);
  });

  it('requestKeyboardFor clears only the JS focus record, then focuses again', () => {
    // React Native's focus() skips the input it already records as focused. blurInput clears that
    // record without the native blur, so focus() sends the native focus command, which asks
    // Android for the keyboard again (ReactEditText.requestFocusProgrammatically).
    const calls: string[] = [];
    const input = { focus: () => calls.push('focus') };
    const state = { blurInput: (target: unknown) => calls.push(target === input ? 'blurInput(input)' : 'blurInput(?)') };
    requestKeyboardFor(input, state);
    expect(calls).toEqual(['blurInput(input)', 'focus']);
  });

  it('requestKeyboardFor does nothing when React Native has no blurInput', () => {
    const focus = vi.fn();
    requestKeyboardFor({ focus }, {});
    expect(focus).not.toHaveBeenCalled();
  });

  it('does nothing after it is cancelled, or without an input', () => {
    const { input, state } = fakeInput();
    const cancel = scheduleAutoFocus(() => input, () => false);
    cancel();
    vi.advanceTimersByTime(5000);
    expect(state.calls).toEqual([]);

    expect(() => {
      scheduleAutoFocus(() => null, () => false);
      vi.advanceTimersByTime(5000);
    }).not.toThrow();
  });
});
