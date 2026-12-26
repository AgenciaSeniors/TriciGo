// ============================================================
// The field being typed in, over the keyboard, in a list that starts with a padding of its own (TG-479).
//
// Seen on the emulator in "Recargar" of the driver, 12 of 12 times: its list has a paddingTop of 72, the
// field was 96.5 points under the keyboard and the list moved 24.5. The scroll already done was read from
// where the form is, and with that padding the form starts lower without any scroll.
//
// jsdom has no layout: the test says where each view is, with those numbers.
// ============================================================

import { createElement, useRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ScrollView, TextInput, View } from 'react-native';
import { getField, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { fakeKeyboard, KEYBOARD_HEIGHT, layOutField, NAVIGATION_BAR, type FakeKeyboard } from '@tricigo/screen-test/android-keyboard';
import { useAndroidKeyboardRoom } from '@tricigo/ui/useAndroidKeyboardRoom';
import { useRevealFocusedField } from '@tricigo/ui/useRevealFocusedField';

let keyboard: FakeKeyboard;
afterEach(() => { keyboard.restore(); });

function PaddedForm({ paddingTop }: { paddingTop: number }) {
  const scrollRef = useRef<ScrollView>(null);
  const contentRef = useRef<View>(null);
  useRevealFocusedField(scrollRef, contentRef);
  const { keyboardRoom, revealField } = useAndroidKeyboardRoom(scrollRef, contentRef);
  return createElement(
    ScrollView,
    { ref: scrollRef, onFocus: revealField, contentContainerStyle: { paddingTop, paddingBottom: keyboardRoom } },
    createElement(View, { ref: contentRef, collapsable: false }, createElement(TextInput, { placeholder: 'Monto' })),
  );
}

const LIST = { listTop: 0, listHeight: 800 };
const HEIGHT = 50;
const AIR = 12;
/** Where the keyboard starts: on Android, with the 44 points it can still grow. */
const KEYBOARD_TOP = { android: LIST.listHeight - KEYBOARD_HEIGHT - 44 - NAVIGATION_BAR, ios: 477 };

describe.each(['android', 'ios'] as const)('%s', (os) => {
  it.each([0, 72])('a paddingTop of %i: the field moves all it has to', async (paddingTop) => {
    keyboard = fakeKeyboard(os);
    await renderScreen(() => createElement(PaddedForm, { paddingTop }));
    const field = getField('Monto');
    // With its air, the field ends 96.5 points under the start of the keyboard.
    const top = KEYBOARD_TOP[os] + 96.5 - AIR - HEIGHT - paddingTop;
    const scrollTo = layOutField(field, { ...LIST, top, height: HEIGHT });
    await keyboard.open(field);
    await waitFor(() => expect(scrollTo).toHaveBeenCalled(), 2000);
    // On iOS it is rounded (keyboardOverlap).
    expect(scrollTo.mock.calls).toEqual([[{ y: os === 'ios' ? 97 : 96.5, animated: true }]]);
  });

  it('a field already in view under that padding does not move', async () => {
    keyboard = fakeKeyboard(os);
    await renderScreen(() => createElement(PaddedForm, { paddingTop: 72 }));
    const field = getField('Monto');
    const scrollTo = layOutField(field, { ...LIST, top: 100, height: HEIGHT });
    await keyboard.open(field);
    await new Promise((r) => { setTimeout(r, 150); });
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
