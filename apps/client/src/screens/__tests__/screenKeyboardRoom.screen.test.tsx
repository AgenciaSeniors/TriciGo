// ============================================================
// The end of a page that scrolls, above the keyboard of an Android phone (TG-479).
//
// Seen on the emulator: in the dispute, with the keyboard open, the list went to its end and "Enviar
// disputa" was still under the keyboard. automaticallyAdjustKeyboardInsets makes that room on iOS and
// does not exist on Android, where the window does not get shorter either (edge to edge).
//
// jsdom has no layout nor keyboard: the test says when the keyboard comes, how tall it is and where each
// view is, with the numbers of a 360 × 800 phone with three buttons under the screen.
// ============================================================

import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Keyboard, Platform, TextInput, View } from 'react-native';
import { renderScreen } from '@tricigo/screen-test/dom';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';

type Listener = (event: unknown) => void;
type Measured = HTMLElement & { measureInWindow: unknown; measureLayout: unknown; scrollTo: unknown };
const listeners = new Map<string, Set<Listener>>();

/** What Android says: the keyboard without the 48 points of the buttons, which it covers too. */
const KEYBOARD = { endCoordinates: { screenX: 0, screenY: 477, width: 360, height: 275 } };
const NAVIGATION_BAR = 48;
/** Going from a field of numbers to one of letters, Gboard grows about this much and nobody is told. */
const TALLER_KEYBOARD = 44;
const ROOM = KEYBOARD.endCoordinates.height + TALLER_KEYBOARD;
const AIR = 12;
const LIST_TOP = 24;
const LIST_HEIGHT = 776;

const realOS = Platform.OS;
const realState = (TextInput as unknown as { State: unknown }).State;
let scrollTo: ReturnType<typeof vi.fn>;
let typingIn: Element | null;

async function hear(name: string, event: unknown = KEYBOARD) {
  await act(async () => { listeners.get(name)?.forEach((l) => l(event)); });
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
}
const openKeyboard = () => hear('keyboardDidShow');

const content = () => document.querySelector('[data-testid="form"]') as unknown as Measured;
const field = (n = 0) => document.querySelectorAll('textarea')[n] as unknown as Measured;
function list(): Measured {
  let el = content().parentElement;
  while (el && !('getScrollResponder' in el)) el = el.parentElement;
  return el as unknown as Measured;
}
/** Under the last thing of the page, inside the list. */
const roomAtTheEnd = () => parseFloat((content().parentElement as HTMLElement).style.paddingBottom || '0');

/** The list is scrolled `scrolled` points, and each field starts `top` points down the page. */
function layOut(scrolled: number, fields: { top: number; height: number }[]) {
  const box = list();
  box.measureInWindow = (cb: (...n: number[]) => void) => cb(0, LIST_TOP, 360, LIST_HEIGHT);
  (box as { scrollTo: unknown }).scrollTo = scrollTo;
  for (const view of [content(), box.firstElementChild as unknown as Measured]) {
    view.measureInWindow = (cb: (...n: number[]) => void) => cb(0, LIST_TOP - scrolled, 360, 1200);
  }
  fields.forEach(({ top, height }, n) => {
    field(n).measureLayout = (_to: unknown, ok: (...n: number[]) => void) => ok(16, top, 328, height);
  });
}

type Props = { edges?: typeof SCREEN_EDGES_NO_BOTTOM; scroll?: boolean };
const page = (props: Props = {}, children: ReactNode = createElement(TextInput, { multiline: true })) =>
  renderScreen(() => createElement(Screen, { scroll: true, testID: 'form', ...props } as never, children));

beforeEach(() => {
  vi.useFakeTimers();
  (Platform as { OS: string }).OS = 'android';
  setSafeAreaInsets({ top: 24, bottom: NAVIGATION_BAR, left: 0, right: 0 });
  listeners.clear();
  scrollTo = vi.fn();
  vi.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, listener: Listener) => {
    const set = listeners.get(name) ?? new Set<Listener>();
    set.add(listener);
    listeners.set(name, set);
    return { remove: () => set.delete(listener) };
  }) as never);
  typingIn = null;
  (TextInput as unknown as { State: unknown }).State = { currentlyFocusedInput: () => typingIn ?? field() };
});

afterEach(() => {
  (Platform as { OS: string }).OS = realOS;
  (TextInput as unknown as { State: unknown }).State = realState;
  setSafeAreaInsets({ top: 0, bottom: 0, left: 0, right: 0 });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Android: the end of the page can be scrolled over the keyboard', () => {
  it('the list ends with the keyboard and with the bar it does not count, and goes back', async () => {
    await page();
    expect(roomAtTheEnd()).toBe(NAVIGATION_BAR);
    await openKeyboard();
    expect(roomAtTheEnd()).toBe(NAVIGATION_BAR + ROOM);
    await hear('keyboardDidHide');
    expect(roomAtTheEnd()).toBe(NAVIGATION_BAR);
  });

  it('with its own edges the page already ends with the bar, which is not added twice', async () => {
    await page({ edges: SCREEN_EDGES_NO_BOTTOM });
    expect(roomAtTheEnd()).toBe(0);
    await openKeyboard();
    expect(roomAtTheEnd()).toBe(ROOM);
  });

  it('the keyboard of a window over the page, or of another page, does not count', async () => {
    await page();
    typingIn = document.body.appendChild(document.createElement('input'));
    await openKeyboard();
    expect(roomAtTheEnd()).toBe(NAVIGATION_BAR);
    expect(scrollTo).not.toHaveBeenCalled();
    typingIn.remove();
  });

  it('a page that does not scroll has nothing to make room in, and does not listen', async () => {
    await page({ scroll: false });
    expect([...listeners.values()].reduce((n, set) => n + set.size, 0)).toBe(0);
  });
});

describe('Android: the field being typed in is above the keyboard', () => {
  /** Where the keyboard starts for a list that ends under the bar. */
  const FREE = LIST_HEIGHT - ROOM - NAVIGATION_BAR;

  it('scrolls to the whole field when the keyboard opens, once', async () => {
    await page();
    layOut(0, [{ top: 560, height: 120 }]);
    await openKeyboard();
    expect(scrollTo.mock.calls).toEqual([[{ y: 560 + 120 + AIR - FREE, animated: true }]]);
  });

  // The phone runs the order to scroll before it makes the list longer (MountItemDispatcher). With the
  // animations off the list jumps at once, and it stopped where the shorter list ended.
  it('only after the list has had a moment to grow', async () => {
    await page();
    layOut(0, [{ top: 560, height: 120 }]);
    await act(async () => { listeners.get('keyboardDidShow')?.forEach((l) => l(KEYBOARD)); });
    expect(roomAtTheEnd()).toBe(NAVIGATION_BAR + ROOM);
    await act(async () => { await vi.advanceTimersByTimeAsync(30); });
    expect(scrollTo).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(70); });
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  it('leaves alone a field that is already in view', async () => {
    await page();
    layOut(0, [{ top: 100, height: 120 }]);
    await openKeyboard();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('keeps the start of a field taller than the room left', async () => {
    await page();
    layOut(0, [{ top: 300, height: 700 }]);
    await openKeyboard();
    expect(scrollTo.mock.calls).toEqual([[{ y: 300, animated: true }]]);
  });

  it('and so does the next field, with the keyboard already open', async () => {
    await page({}, createElement(View, null, createElement(TextInput, { multiline: true }), createElement(TextInput, { multiline: true })));
    layOut(0, [{ top: 100, height: 50 }, { top: 640, height: 50 }]);
    await openKeyboard();
    expect(scrollTo).not.toHaveBeenCalled();

    typingIn = field(1);
    await act(async () => { field(1).focus(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(scrollTo.mock.calls).toEqual([[{ y: 640 + 50 + AIR - FREE, animated: true }]]);
  });

  it('a field tapped with no keyboard yet waits for it', async () => {
    await page();
    layOut(0, [{ top: 560, height: 120 }]);
    await act(async () => { field().focus(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it.each([
    ['the keyboard closes', () => hear('keyboardDidHide')],
    ['the page closes', async (screen: { unmount: () => void }) => { await act(async () => screen.unmount()); }],
  ])('and nothing moves if %s in that moment', async (_what, happens) => {
    const screen = await page();
    layOut(0, [{ top: 560, height: 120 }]);
    await act(async () => { listeners.get('keyboardDidShow')?.forEach((l) => l(KEYBOARD)); });
    await happens(screen as never);
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

describe('iOS makes the room by itself, and stays as it was', () => {
  it('the list gets no room of ours, and only the old listeners', async () => {
    (Platform as { OS: string }).OS = 'ios';
    await page();
    layOut(0, [{ top: 100, height: 120 }]);
    expect([...listeners.entries()].filter(([, set]) => set.size > 0).map(([name]) => name).sort())
      .toEqual(['keyboardDidHide', 'keyboardDidShow', 'keyboardWillHide']);
    await hear('keyboardWillShow');
    await openKeyboard();
    expect(roomAtTheEnd()).toBe(NAVIGATION_BAR);
    await act(async () => { field().focus(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
