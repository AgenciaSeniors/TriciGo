// Screen tests — the keyboard of an Android phone (TG-479).
//
// jsdom has no keyboard and no layout. A test says when the keyboard opens and where the field being
// typed in is, and reads what the page did: the room at the end of its list, and where it scrolled.
//
// The numbers are those of a 360 × 800 phone with the three buttons under the screen: Android reports
// the keyboard without the 48 points of the buttons, which it covers too.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { Keyboard, Platform, TextInput } from 'react-native';
import { vi } from 'vitest';
import { setSafeAreaInsets } from './safeAreaInsets';

export const NAVIGATION_BAR = 48;
export const KEYBOARD_HEIGHT = 275;

type Listener = (event: unknown) => void;
type Measured = HTMLElement & { measureInWindow: unknown; measureLayout: unknown; scrollTo: unknown };

export interface FakeKeyboard {
  /** The keyboard comes up for `field`. */
  open: (field: Element) => Promise<void>;
  close: () => Promise<void>;
  /** How many hear each keyboard event. */
  heard: () => Record<string, number>;
  /** Back to the real one. Call it in `afterEach`. */
  restore: () => void;
}

/** Call it before drawing the page: the page starts to listen when it mounts. */
export function fakeKeyboard(os: 'android' | 'ios' = 'android'): FakeKeyboard {
  const listeners = new Map<string, Set<Listener>>();
  const realOS = Platform.OS;
  const input = TextInput as unknown as { State: unknown };
  const realState = input.State;
  let typingIn: Element | null = null;

  (Platform as { OS: string }).OS = os;
  input.State = { currentlyFocusedInput: () => typingIn };
  setSafeAreaInsets({ top: 24, bottom: NAVIGATION_BAR });
  const spy = vi.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, listener: Listener) => {
    const set = listeners.get(name) ?? new Set<Listener>();
    set.add(listener);
    listeners.set(name, set);
    return { remove: () => set.delete(listener) };
  }) as never);

  const event = { endCoordinates: { screenX: 0, screenY: 477, width: 360, height: KEYBOARD_HEIGHT } };
  const tell = (names: string[]) => act(async () => {
    for (const name of names) listeners.get(name)?.forEach((listener) => listener(event));
  });

  return {
    open: async (field) => {
      typingIn = field;
      await tell(['keyboardWillShow', 'keyboardDidShow']);
    },
    close: async () => {
      typingIn = null;
      await tell(['keyboardWillHide', 'keyboardDidHide']);
    },
    heard: () => Object.fromEntries([...listeners].filter(([, set]) => set.size > 0).map(([name, set]) => [name, set.size])),
    restore: () => {
      (Platform as { OS: string }).OS = realOS;
      // The page is still drawn here, and react-native-web's State has no currentlyFocusedInput.
      input.State = { currentlyFocusedInput: () => null, ...(realState as object) };
      spy.mockRestore();
    },
  };
}

/** The list that scrolls and holds `el`. */
export function listOf(el: Element): HTMLElement {
  let node = el.parentElement;
  while (node && !('getScrollResponder' in node)) node = node.parentElement;
  if (!node) throw new Error('It is not in a list');
  return node;
}

/** The space after the last thing of the list, inside it. */
export function roomAtTheEnd(list: HTMLElement): number {
  return parseFloat((list.firstElementChild as HTMLElement).style.paddingBottom || '0');
}

/** Something in the list around `el` got taller or shorter: jsdom has no layout to tell it. */
export async function layoutChanged(el: Element): Promise<void> {
  const list = listOf(el);
  await act(async () => {
    for (let node = el.parentElement; node && node !== list; node = node.parentElement) {
      (node as { __reactLayoutHandler?: (event: object) => void }).__reactLayoutHandler?.({ nativeEvent: { layout: {} } });
    }
  });
}

/**
 * Says where things are: the list is `listHeight` tall and starts at `listTop`, not scrolled, and the
 * field starts `top` points down what the list holds, which is under the list's own `paddingTop`.
 * Returns the list's `scrollTo`.
 */
export function layOutField(
  field: Element,
  { top, height, listTop, listHeight }: { top: number; height: number; listTop: number; listHeight: number },
): ReturnType<typeof vi.fn> {
  const list = listOf(field) as Measured;
  const scrollTo = vi.fn();
  (list as { scrollTo: unknown }).scrollTo = scrollTo;
  list.measureInWindow = (cb: (...n: number[]) => void) => cb(0, listTop, 360, listHeight);
  const moves = list.firstElementChild as Measured;
  const start = listTop + (parseFloat(moves.style.paddingTop) || 0);
  for (let node = field.parentElement as Measured | null; node && node !== list; node = node.parentElement as Measured | null) {
    const y = node === moves ? listTop : start;
    node.measureInWindow = (cb: (...n: number[]) => void) => cb(0, y, 360, top + height);
  }
  (field as Measured).measureLayout = (_to: unknown, ok: (...n: number[]) => void) => ok(16, top, 328, height);
  return scrollTo;
}

/**
 * The pages of an app that bring the field being typed in over the keyboard in a list of their own.
 * Each one needs its test, with its own list: what goes above the content of the list moved the field
 * less than it had to, and no other page showed it ("Recargar", TG-479).
 */
export function pagesWithTheirOwnList(app: string): string[] {
  return ['app', 'src']
    .flatMap((folder) => (readdirSync(join(app, folder), { recursive: true }) as string[]).map((file) => join(folder, file)))
    .filter((file) => /\.tsx?$/.test(file) && !file.includes('__tests__'))
    .filter((file) => /\b(useAndroidKeyboardRoom|useAndroidFieldReveal|useRevealFocusedField|revealFocusedField)\(/.test(readFileSync(join(app, file), 'utf8')))
    .map((file) => file.replaceAll('\\', '/'))
    .sort();
}
