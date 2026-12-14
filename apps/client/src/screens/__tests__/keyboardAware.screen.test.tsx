// ============================================================
// Fields above the keyboard on an iPhone (TG-150).
//
// Seen on an iPhone 17 (2026-12-10): the keyboard covered the ride chat's input, the dispute text and
// the delivery form. KeyboardAvoidingView compares the view's `y` inside its PARENT with the keyboard's
// position on the SCREEN; inside `Screen` the parent starts under the status bar, so it came up 62
// points short: exactly the input bar. KeyboardAwareView measures the view on the screen.
//
// jsdom has no layout: the test says where the view is (measureInWindow) and plays the keyboard event
// with the numbers of that phone. That the field is really visible was checked on the simulator.
// ============================================================

import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Keyboard, Platform, Text } from 'react-native';
import { getButton, renderScreen } from '@tricigo/screen-test/dom';
import { KeyboardAwareView } from '@tricigo/ui/KeyboardAwareView';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import VerifyOtpScreenComponent from '../../../app/(auth)/verify-otp';
import { withOtpNavigation } from './otpNavigation';

vi.mock('@react-navigation/native', () => vi.importActual('@react-navigation/core'));

const VerifyOtpScreen = withOtpNavigation(VerifyOtpScreenComponent);

type Listener = (event: unknown) => void;
const listeners = new Map<string, Set<Listener>>();

/** iPhone 17: 874 points tall; the keyboard with its bar is 336. */
const KEYBOARD = { duration: 250, easing: 'keyboard', endCoordinates: { screenX: 0, screenY: 538, width: 402, height: 336 } };

async function keyboard(name: string, event: unknown = KEYBOARD) {
  await act(async () => {
    listeners.get(name)?.forEach((l) => l(event));
  });
}

function Chat() {
  return createElement(KeyboardAwareView, { testID: 'chat' } as never, createElement(Text, null, 'mensajes'));
}

const view = () => document.querySelector('[data-testid="chat"]') as HTMLElement;
const paddingBottom = () => getComputedStyle(view()).paddingBottom || '0px';

/** Where the view is on the screen, as measureInWindow answers on the phone. */
function placeOnScreen(y: number, height: number) {
  (view() as unknown as { measureInWindow: unknown }).measureInWindow =
    (cb: (x: number, y: number, w: number, h: number) => void) => cb(0, y, 402, height);
}

const realOS = Platform.OS;

beforeEach(() => {
  listeners.clear();
  vi.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, listener: Listener) => {
    const set = listeners.get(name) ?? new Set<Listener>();
    set.add(listener);
    listeners.set(name, set);
    return { remove: () => set.delete(listener) };
  }) as never);
});

afterEach(() => {
  (Platform as { OS: string }).OS = realOS;
  vi.restoreAllMocks();
});

describe('KeyboardAwareView on an iPhone', () => {
  beforeEach(() => {
    (Platform as { OS: string }).OS = 'ios';
  });

  it('leaves out the part of the view the keyboard covers on the screen, status bar included', async () => {
    await renderScreen(Chat);
    // Inside Screen: from under the status bar (62) to the top of the home indicator (840).
    placeOnScreen(62, 778);

    await keyboard('keyboardWillShow');
    expect(paddingBottom()).toBe('302px');

    await keyboard('keyboardWillHide');
    expect(paddingBottom()).toBe('0px');
  });

  it('a view that ends above the keyboard does not move', async () => {
    await renderScreen(Chat);
    placeOnScreen(62, 400);
    await keyboard('keyboardWillShow');
    expect(paddingBottom()).toBe('0px');
  });

  it('a measure that answers after the keyboard closed is dropped', async () => {
    await renderScreen(Chat);
    let answer: (() => void) | undefined;
    (view() as unknown as { measureInWindow: unknown }).measureInWindow =
      (cb: (x: number, y: number, w: number, h: number) => void) => { answer = () => cb(0, 62, 402, 778); };

    await keyboard('keyboardWillShow');
    await keyboard('keyboardWillHide');
    await act(async () => answer?.());

    expect(paddingBottom()).toBe('0px');
  });
});

describe('KeyboardAwareView on Android', { timeout: 30_000 }, () => {
  it('reserves keyboard space around the passenger OTP verify button', async () => {
    setSearchParams({ phone: '+5350000001' });
    await renderScreen(VerifyOtpScreen);
    await keyboard('keyboardDidShow', { endCoordinates: { height: 275, screenY: 501 } });

    let parent = getButton(tr('auth.verify')).parentElement;
    while (parent && parent.style.paddingBottom !== '275px') parent = parent.parentElement;
    expect(parent).not.toBeNull();
  });

  it('pads by the height Android reports, as before (QA R2-07)', async () => {
    await renderScreen(Chat);
    await keyboard('keyboardDidShow', { endCoordinates: { height: 275, screenY: 501 } });
    expect(paddingBottom()).toBe('275px');
    await keyboard('keyboardDidHide');
    expect(paddingBottom()).toBe('0px');
  });
});
