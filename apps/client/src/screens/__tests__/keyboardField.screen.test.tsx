// ============================================================
// The whole field above the keyboard in a list that scrolls, on an iPhone (TG-150).
//
// iOS brings only the line with the cursor above the keyboard. The dispute's description is four lines
// tall: the first one was in view and the rest were typed behind the keyboard (iPhone 17, 2026-12-10).
// Once the keyboard is up, Screen scrolls until the whole field shows.
//
// The driver's trip sheet has one more step: while it is half open its list is locked at the start, and
// the delivery code stayed behind the keyboard. The sheet opens in full first.
//
// jsdom has no layout: the test says where each view is, with the numbers of that phone.
// ============================================================

import { act, createElement, forwardRef, useImperativeHandle, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Keyboard, Platform, TextInput, View } from 'react-native';
import { renderScreen } from '@tricigo/screen-test/dom';
import { Screen } from '@tricigo/ui/Screen';
import { DraggableSheet } from '@tricigo/ui/DraggableSheet';

type Listener = (event: unknown) => void;
type Measured = HTMLElement & { measureInWindow: unknown; measureLayout: unknown; scrollTo: unknown };
const listeners = new Map<string, Set<Listener>>();

/** iPhone 17: the keyboard starts at 538. The list of a Screen starts under the status bar, at 62. */
const KEYBOARD = { duration: 250, endCoordinates: { screenX: 0, screenY: 538, width: 402, height: 336 } };
const LIST_TOP = 62;

const sheet = vi.hoisted(() => ({
  expand: undefined as unknown as ReturnType<typeof vi.fn>,
  onChange: undefined as undefined | ((index: number) => void),
  list: undefined as unknown as Record<string, unknown>,
}));

vi.mock('@gorhom/bottom-sheet', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  type Props = { children?: ReactNode; onChange?: (index: number) => void };
  return {
    ...original,
    default: forwardRef<unknown, Props>(function Sheet({ children, onChange }, ref) {
      sheet.onChange = onChange;
      useImperativeHandle(ref, () => ({ expand: sheet.expand, snapToIndex: () => undefined }));
      return createElement(View, null, children);
    }),
    BottomSheetScrollView: forwardRef<unknown, Props>(function List({ children }, ref) {
      useImperativeHandle(ref, () => sheet.list);
      return createElement(View, { testID: 'sheet-list' }, children);
    }),
  };
});

const realOS = Platform.OS;
const realState = (TextInput as unknown as { State: unknown }).State;
let scrollTo: ReturnType<typeof vi.fn>;
let screen: Awaited<ReturnType<typeof renderScreen>>;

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

  // The measures answer later (cross-review R3).
  it.each([
    ['the keyboard closed', async () => act(async () => listeners.get('keyboardDidHide')?.forEach((l) => l(KEYBOARD)))],
    ['the person went to another field', async () => {
      (TextInput as unknown as { State: unknown }).State = { currentlyFocusedInput: () => document.createElement('input') };
    }],
    ['the screen closed', async () => screen.unmount()],
  ])('a measure that answers after %s does not move the form', async (_what, happens) => {
    screen = await form();
    layOut({ scrolled: 148, top: 601, height: 120 });
    let answer: () => void = () => undefined;
    const measured = field().measureLayout as (r: unknown, ok: (...n: number[]) => void, fail?: () => void) => void;
    field().measureLayout = (r: unknown, ok: (...n: number[]) => void, fail?: () => void) => { answer = () => measured(r, ok, fail); };

    await keyboardDidShow();
    await happens();
    await act(async () => answer());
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

describe("the driver's trip sheet", () => {
  const code = () =>
    renderScreen(() =>
      createElement(
        DraggableSheet,
        { snapPoints: ['20%', '38%', '90%'], scrollable: true } as never,
        createElement(View, { testID: 'around-field' }, createElement(TextInput, { multiline: true })),
      ),
    );

  /** Half open, the sheet's list starts at 540; in full, at 62. The code is 590 points down the list. */
  function layOutSheet(listTop: () => number, where: 'sheet' | 'another screen' | 'a modal of the sheet' = 'sheet') {
    const content = document.querySelector('[data-testid="sheet-list"]')!.firstElementChild as unknown as Measured;
    sheet.list.measureInWindow = (cb: (...n: number[]) => void) => cb(0, listTop(), 402, 812);
    content.measureInWindow = (cb: (...n: number[]) => void) => cb(0, listTop(), 402, 1300);
    if (where === 'a modal of the sheet') {
      Object.defineProperty(document.querySelector('[data-testid="around-field"]'), 'tagName', { value: 'RN:ModalHostView' });
    }
    field().measureLayout = (relativeTo: unknown, ok: (...n: number[]) => void, fail?: () => void) => {
      if (where !== 'another screen' && relativeTo === content) ok(32, 590, 298, 44);
      else fail?.();
    };
  }

  beforeEach(() => {
    sheet.expand = vi.fn();
    sheet.list = { scrollTo };
  });

  it('opens in full, and then brings the code and the button under it above the keyboard', async () => {
    let listTop = 540;
    await code();
    layOutSheet(() => listTop);

    await keyboardDidShow();
    expect(sheet.expand).toHaveBeenCalledTimes(1);

    scrollTo.mockClear();
    listTop = 62;
    await act(async () => sheet.onChange?.(2));
    // 62 + 590 + 44 of the field + 92 for the button - 538.
    expect(scrollTo).toHaveBeenCalledWith({ y: 250, animated: true });
  });

  it('moves once: the driver can drag the sheet afterwards without it jumping', async () => {
    await code();
    layOutSheet(() => 62);
    await keyboardDidShow();
    await act(async () => sheet.onChange?.(2));
    scrollTo.mockClear();
    await act(async () => sheet.onChange?.(1));
    expect(scrollTo).not.toHaveBeenCalled();
  });

  // The cancel reason is written in a Modal rendered inside the sheet: React Native then answers where the
  // field is in the Modal, as if it were in the sheet.
  it.each(['another screen', 'a modal of the sheet'] as const)('stays where it is for a field of %s', async (where) => {
    await code();
    layOutSheet(() => 540, where);
    await keyboardDidShow();
    await act(async () => sheet.onChange?.(1));
    expect(sheet.expand).not.toHaveBeenCalled();
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
