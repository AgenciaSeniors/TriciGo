/**
 * Focus a search field after it mounts and make sure the keyboard actually opens (QA R3-03).
 *
 * On Android, focus() called while the screen that holds the field is still being set up can
 * focus the field without opening the keyboard: logcat shows `ImeTracker onFailed at
 * PHASE_CLIENT_VIEW_SERVED`. So while the field still has the focus and the keyboard is not up,
 * it asks for the keyboard again (`requestKeyboard`). If the rider tapped something else, the
 * focus stays where they put it.
 *
 * A retry never blurs the field (QA R7-01). On a slow phone the keyboard takes longer than the
 * retry to show, Keyboard.isVisible() is still false, and a blur closes the keyboard that was on
 * its way: on the emulator it ended closed in 4 of 6 openings.
 */
export interface FocusableInput {
  focus(): void;
  /** Ask the OS for the keyboard again for a field that already has the focus, without blurring it. */
  requestKeyboard(): void;
  isFocused(): boolean;
}

/**
 * The part of React Native's `TextInput.State` that `requestKeyboardFor` needs. `blurInput` is
 * in TextInputState.js (React Native 0.83) but not in its TypeScript types, so it is optional.
 */
export interface TextInputFocusRecord {
  blurInput?: (input: unknown) => void;
}

/**
 * Ask Android for the keyboard again for a field that already has the focus. focus() skips the
 * input React Native records as focused, so this clears only that JS record (`blurInput`, no
 * native blur and no hide request) and calls focus(), which sends the native focus command:
 * ReactEditText.requestFocusProgrammatically asks the keyboard to show. Without `blurInput` it
 * does nothing rather than blur (R7-01).
 */
export function requestKeyboardFor(input: { focus(): void }, state: TextInputFocusRecord): void {
  if (typeof state.blurInput !== 'function') return;
  state.blurInput(input);
  input.focus();
}

/** First focus, then the retries (ms after mount). */
export const AUTO_FOCUS_DELAYS_MS = [150, 600, 1400] as const;

export function scheduleAutoFocus(
  getInput: () => FocusableInput | null,
  isKeyboardVisible: () => boolean,
  delays: readonly number[] = AUTO_FOCUS_DELAYS_MS,
): () => void {
  const timers: ReturnType<typeof setTimeout>[] = [];
  let stopped = false;
  const stop = () => {
    stopped = true;
    timers.forEach(clearTimeout);
  };

  delays.forEach((delay, attempt) => {
    timers.push(
      setTimeout(() => {
        if (stopped) return;
        const input = getInput();
        if (!input) return;
        if (attempt === 0) {
          input.focus();
          return;
        }
        if (isKeyboardVisible() || !input.isFocused()) {
          stop();
          return;
        }
        input.requestKeyboard();
      }, delay),
    );
  });

  return stop;
}
