// ============================================================
// A text of several lines in a form that scrolls, on an iPhone (TG-150).
//
// iOS brings only the line with the cursor above the keyboard. The dispute's description is four lines
// tall: the first one was in view and the rest were typed behind the keyboard (iPhone 17, 2026-12-10).
// Once the keyboard is up, Screen scrolls until the whole field shows.
//
// jsdom has no layout: the test says where each view is, with the numbers of that phone.
// ============================================================

import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Keyboard, Platform, TextInput } from 'react-native';
import { renderScreen } from '@tricigo/screen-test/dom';
import { Screen } from '@tricigo/ui/Screen';

type Listener = (event: unknown) => void;
type Measured = HTMLElement & { measureInWindow: unknown; measureLayout: unknown; scrollTo: unknown };
const listeners = new Map<string, Set<Listener>>();

/** iPhone 17: the keyboard starts at 538. The list of a Screen starts under the status bar, at 62. */
const KEYBOARD = { duration: 250, endCoordinates: { screenX: 0, screenY: 538, width: 402, height: 336 } };
const LIST_TOP = 62;

const realOS = Platform.OS;
const realState = (TextInput as unknown as { State: unknown }).State;
let scrollTo: ReturnType<typeof vi.fn>;

async function keyboardDidShow(event: unknown = KEYBOARD) {
  await act(async () => {
    listeners.get('keyboardDidShow')?.forEach((l) => l(event));
  });
}

const field = () => document.querySelector('textarea') as unknown as Measured;

/**
 * The list is scrolled `scrolled` points; the field starts `top` points down the content and is
 * `height` tall. `inThisScreen: false` is a field of another screen of the stack.
 */
function layOut({ scrolled, top, height, inThisScreen = true }: { scrolled: number; top: number; height: number; inThisScreen?: boolean }) {
  const content = document.querySelector('[data-testid="form"]') as unknown as Measured;
  let list = content.parentElement as unknown as Measured;
  while (typeof (list as { scrollTo?: unknown }).scrollTo !== 'function' || !('getScrollResponder' in list)) {
    list = list.parentElement as unknown as Measured;
  }
  list.measureInWindow = (cb: (...n: number[]) => void) => cb(0, LIST_TOP, 402, 778);
  (list as { scrollTo: unknown }).scrollTo = scrollTo;
  content.measureInWindow = (cb: (...n: number[]) => void) => cb(0, LIST_TOP - scrolled, 402, 1200);
  field().measureLayout = (relativeTo: unknown, ok: (...n: number[]) => void, fail?: () => void) => {
    if (inThisScreen && relativeTo === content) ok(14, top, 374, height);
    else fail?.();
  };
}

beforeEach(async () => {
  (Platform as { OS: string }).OS = 'ios';
  listeners.clear();
  scrollTo = vi.fn();
  vi.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, listener: Listener) => {
    const set = listeners.get(name) ?? new Set<Listener>();
    set.add(listener);
    listeners.set(name, set);
    return { remove: () => set.delete(listener) };
  }) as never);
  (TextInput as unknown as { State: unknown }).State = { currentlyFocusedInput: () => field() };
});

afterEach(() => {
  (Platform as { OS: string }).OS = realOS;
  (TextInput as unknown as { State: unknown }).State = realState;
  vi.restoreAllMocks();
});

const form = () =>
  renderScreen(() =>
    createElement(Screen, { scroll: true, testID: 'form' } as never, createElement(TextInput, { multiline: true })),
  );

describe('a field of several lines in a Screen that scrolls', () => {
  it('scrolls until the whole field is above the keyboard', async () => {
    await form();
    // iOS already scrolled 148 points for the first line: the field goes from 515 to 635 on the screen.
    layOut({ scrolled: 148, top: 601, height: 120 });
    await keyboardDidShow();
    // 635 + 12 of air - 538 = 109 more.
    expect(scrollTo).toHaveBeenCalledWith({ y: 257, animated: true });
  });

  it('does not move when the field is already in view', async () => {
    await form();
    layOut({ scrolled: 300, top: 601, height: 120 });
    await keyboardDidShow();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('never takes the start of a tall field out of view', async () => {
    await form();
    layOut({ scrolled: 148, top: 601, height: 600 });
    await keyboardDidShow();
    // The field starts right at the top of the list.
    expect(scrollTo).toHaveBeenCalledWith({ y: 601, animated: true });
  });

  it('a screen left under another one does not move for a field that is not its own', async () => {
    await form();
    layOut({ scrolled: 148, top: 601, height: 120, inThisScreen: false });
    await keyboardDidShow();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('does nothing on Android, which resizes the window', async () => {
    (Platform as { OS: string }).OS = 'android';
    await form();
    layOut({ scrolled: 148, top: 601, height: 120 });
    await keyboardDidShow();
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
