// ============================================================
// "Agregar Contacto" with the keyboard open (TG-398).
//
// On Android the sheet's Modal is not resized for the keyboard (React Native
// 0.83 makes it edge-to-edge; see savedLocationsKeyboard.screen.test.tsx), so
// Save and the two switches stayed under the keyboard until it was closed. The
// sheet now passes avoidKeyboard (TG-327) and the whole form sits in one scroll
// view that keeps taps. jsdom has no layout: this checks the padding the sheet
// takes from the keyboard and that every field, both switches and Save share
// that scroll view. That Save is visible is a device check.
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Keyboard, Platform } from 'react-native';
import { getButton, getField, renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { AddContactSheet } from '@/components/AddContactSheet';

type Listener = (event: unknown) => void;
const listeners = new Map<string, Set<Listener>>();
/** keyboardDidShow on a 360 x 800 Android phone: 300 dp of the window covered. */
const KEYBOARD = { endCoordinates: { screenX: 0, screenY: 500, width: 360, height: 300 } };
const BASE_PADDING = 28; // max(insets.bottom 0, 16) + 12
const realOS = Platform.OS;

async function keyboard(name: string) {
  await act(async () => listeners.get(name)?.forEach((l) => l(KEYBOARD)));
  for (let i = 0; i < 3; i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  }
}

beforeEach(() => {
  listeners.clear();
  vi.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, listener: Listener) => {
    const set = listeners.get(name) ?? new Set<Listener>();
    set.add(listener);
    listeners.set(name, set);
    return { remove: () => set.delete(listener) };
  }) as never);
  (Platform as { OS: string }).OS = 'android';
});

afterEach(() => {
  (Platform as { OS: string }).OS = realOS;
  vi.restoreAllMocks();
});

const panel = () => document.querySelector<HTMLElement>('[data-testid="bottom-sheet-panel"]')!;
const padding = () => parseFloat(getComputedStyle(panel()).paddingBottom || '0');
const scroller = () => document.querySelector<HTMLElement>('[data-testid="add-contact-scroll"]');
const switchFor = (key: string) =>
  document.querySelector<HTMLInputElement>(`input[role="switch"][aria-label="${tr(key)}"]`)!;

async function open() {
  await renderScreen(AddContactSheet, { visible: true, onClose: vi.fn(), userId: 'u1', onAdded: vi.fn() });
}

describe('Agregar Contacto with the keyboard open (TG-398)', () => {
  it('lifts the sheet by the keyboard on Android and drops it when the keyboard hides', async () => {
    await open();
    expect(padding()).toBe(BASE_PADDING);
    await act(async () => getField('Juan Pérez').focus());
    await keyboard('keyboardDidShow');
    expect(padding()).toBeGreaterThanOrEqual(300);
    expect(800 - padding()).toBeLessThanOrEqual(500); // the form ends above the keyboard
    await keyboard('keyboardDidHide');
    expect(padding()).toBe(BASE_PADDING);
  });

  it('puts every field, both switches and Save in one scroll view that shrinks to the sheet', async () => {
    await open();
    const scroll = scroller();
    expect(scroll).not.toBeNull();
    for (const node of [
      getField('Juan Pérez'),
      getField(tr('contact_sheet.phone_placeholder')),
      getField(tr('contact_sheet.email_placeholder')),
      getField(tr('web.relationship_placeholder')),
      switchFor('trusted_contacts.auto_share'),
      switchFor('trusted_contacts.is_emergency'),
      getButton(tr('save')),
    ]) {
      expect(scroll!.contains(node)).toBe(true);
    }
    expect(getComputedStyle(scroll!).flexShrink).toBe('1');
  });

  it('keeps the iOS behavior: no extra Android inset', async () => {
    (Platform as { OS: string }).OS = 'ios';
    await open();
    await keyboard('keyboardDidShow');
    expect(padding()).toBe(BASE_PADDING);
  });
});
