// ============================================================
// Notes for the driver in the booking flow (TG-88).
//
// The "Guardar" button of the notes sheet sat right on top of the tab bar, and
// a tap that missed it closed the sheet: the home screen unmounts the sheet on
// close, so the typed note was gone. Now
// - the buttons keep a gap the height of the tab bar below them, so a tap a bit
//   low still lands on the sheet, and
// - a note closed without "Guardar" or "Cancelar" (a tap outside, Back, the
//   sheet unmounted) comes back when the sheet opens again for the same point,
//   for the same account only.
//
// The harnesses mount and unmount the sheet the way app/(tabs)/index.tsx does.
// ============================================================

import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, getField, press, renderScreen, typeInto } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { AddressDetailsSheet } from '@/components/AddressDetailsSheet';
import { TOUCH_TARGET_MIN } from '@tricigo/theme';
import { tabBarHeight } from '@/lib/tabBar';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';

/** The style the sheet gives each button, as the phone gets it: react-native-web rewrites it. */
const givenStyle = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@tricigo/ui/Button', async (original) => {
  const real = await original<typeof import('@tricigo/ui/Button')>();
  return {
    ...real,
    Button: (props: React.ComponentProps<typeof real.Button>) => {
      givenStyle.set(props.title, props.style);
      return <real.Button {...props} />;
    },
  };
});

const PLACEHOLDER = tr('ride.details_placeholder', { ns: 'rider' });

function Harness({ address, saved, target = 'pickup' }: { address: string; saved?: string; target?: 'pickup' | 'dropoff' }) {
  const [open, setOpen] = useState(true);
  const [notes, setNotes] = useState<string | null>(saved ?? null);
  return (
    <View>
      <Pressable accessibilityRole="button" onPress={() => setOpen(true)}>
        <Text>Abrir detalles</Text>
      </Pressable>
      <Text>{`Nota guardada: ${notes ?? '(ninguna)'}`}</Text>
      {open && (
        <AddressDetailsSheet
          visible
          target={target}
          address={address}
          value={notes}
          onSave={setNotes}
          onClose={() => setOpen(false)}
        />
      )}
    </View>
  );
}

/** The sheet over the booking draft, wired as app/(tabs)/index.tsx wires it. */
function BookingHarness({ target = 'pickup' }: { target?: 'pickup' | 'dropoff' }) {
  const [open, setOpen] = useState(true);
  const point = useRideStore((s) => s.draft[target]);
  const setPickupNotes = useRideStore((s) => s.setPickupNotes);
  const setDropoffNotes = useRideStore((s) => s.setDropoffNotes);
  return (
    <View>
      <Pressable accessibilityRole="button" onPress={() => setOpen(true)}>
        <Text>Abrir detalles</Text>
      </Pressable>
      <Text>{`Nota guardada: ${point?.notes ?? '(ninguna)'}`}</Text>
      {open && (
        <AddressDetailsSheet
          visible
          target={target}
          address={point?.address ?? ''}
          value={point?.notes ?? null}
          onSave={(notes) => (target === 'pickup' ? setPickupNotes(notes) : setDropoffNotes(notes))}
          onClose={() => setOpen(false)}
        />
      )}
    </View>
  );
}

const RIDER_A = { id: '0b8f1c2e-1111-4a6b-9c3d-000000000a01', full_name: 'Rider A', role: 'customer' };
const RIDER_B = { id: '0b8f1c2e-2222-4a6b-9c3d-000000000b02', full_name: 'Rider B', role: 'customer' };
const PRADO = { latitude: 23.13802, longitude: -82.35917 };
const CAPITOLIO_EAST = { latitude: 23.13511, longitude: -82.35815 };

function signIn(user: typeof RIDER_A) {
  act(() => useAuthStore.getState().setUser(user as never));
}

beforeEach(() => {
  useRideStore.getState().resetAll();
  signIn(RIDER_A);
});

function noteField(): HTMLTextAreaElement {
  return getField(PLACEHOLDER) as HTMLTextAreaElement;
}

/** The dimmed area above the sheet: a tap there closes it. */
function backdrop(): HTMLElement {
  const sheet = noteField().closest<HTMLElement>('[style*="max-height"]');
  const area = sheet?.previousElementSibling as HTMLElement | null;
  if (!area) throw new Error('no backdrop next to the sheet');
  return area;
}

function sheetIsOpen(): boolean {
  return document.querySelector(`[placeholder="${PLACEHOLDER}"]`) !== null;
}

async function reopen() {
  await press(getButton('Abrir detalles'));
}

describe('driver notes sheet', () => {
  it('keeps a typed note when a tap outside closes the sheet', async () => {
    await renderScreen(Harness, { address: 'Prado 101, Centro Habana' });
    await typeInto(noteField(), 'Edificio azul, 3er piso');

    await press(backdrop());
    expect(sheetIsOpen()).toBe(false);
    expect(getByText(/^Nota guardada:/).textContent).toBe('Nota guardada: (ninguna)');

    await reopen();
    expect(noteField().value).toBe('Edificio azul, 3er piso');
  });

  it('an unsaved edit comes back over the saved note it changes', async () => {
    await renderScreen(Harness, { address: 'Obispo 52, Habana Vieja', saved: 'Portón verde' });
    await typeInto(noteField(), 'Portón verde, tocar dos veces');
    await press(backdrop());
    await reopen();
    expect(noteField().value).toBe('Portón verde, tocar dos veces');
  });

  it('a kept note belongs to its point: another address or the other end does not show it', async () => {
    const first = await renderScreen(Harness, { address: 'San Lázaro 400, Centro Habana' });
    await typeInto(noteField(), 'Frente al parque');
    await press(backdrop());
    await first.unmount();

    const other = await renderScreen(Harness, { address: 'Galiano 200, Centro Habana' });
    expect(noteField().value).toBe('');
    await other.unmount();

    await renderScreen(Harness, { address: 'San Lázaro 400, Centro Habana', target: 'dropoff' });
    expect(noteField().value).toBe('');
  });

  it('Guardar saves the note and the next opening shows what was saved', async () => {
    await renderScreen(Harness, { address: 'Calle 23 #1055, Vedado' });
    await typeInto(noteField(), '  Apto 4, timbre roto  ');
    await press(getButton(tr('save', { ns: 'common' })));
    expect(sheetIsOpen()).toBe(false);
    expect(getByText(/^Nota guardada:/).textContent).toBe('Nota guardada: Apto 4, timbre roto');

    await reopen();
    expect(noteField().value).toBe('Apto 4, timbre roto');
  });

  it('Cancelar drops the unsaved text and the saved note stays', async () => {
    await renderScreen(Harness, { address: 'Línea 708, Vedado', saved: 'Casa amarilla' });
    await typeInto(noteField(), 'Casa amarilla con rejas');
    await press(getButton(tr('cancel', { ns: 'common' })));
    expect(getByText(/^Nota guardada:/).textContent).toBe('Nota guardada: Casa amarilla');

    await reopen();
    expect(noteField().value).toBe('Casa amarilla');
  });

  it('leaves room the height of the tab bar under Guardar', async () => {
    await renderScreen(Harness, { address: 'Malecón 1, Centro Habana' });
    const save = getButton(tr('save', { ns: 'common' }));
    const clearance = document.querySelector<HTMLElement>('[data-testid="address-details-tabbar-clearance"]');
    expect(clearance, 'a gap below the buttons').not.toBeNull();
    // Below the buttons, inside the sheet: a low tap hits the sheet, not what is under it.
    expect(save.compareDocumentPosition(clearance!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(clearance!.closest('[style*="max-height"]')).toBe(noteField().closest('[style*="max-height"]'));
    expect(parseFloat(getComputedStyle(clearance!).height)).toBeGreaterThanOrEqual(tabBarHeight('idle', 'index', 0));
  });

  it('a kept note never shows to another account on the same phone', async () => {
    useRideStore.getState().setPickup('Prado 101, Centro Habana', PRADO);
    const first = await renderScreen(BookingHarness, {});
    await typeInto(noteField(), 'Llave debajo de la maceta');
    await press(backdrop());
    await first.unmount();

    signIn(RIDER_B);
    const other = await renderScreen(BookingHarness, {});
    expect(noteField().value).toBe('');
    await other.unmount();

    signIn(RIDER_A);
    await renderScreen(BookingHarness, {});
    expect(noteField().value).toBe('Llave debajo de la maceta');
  });

  it('switching accounts while the sheet stays open never carries the unsaved note', async () => {
    useRideStore.getState().setPickup('Prado 101, Centro Habana', PRADO);
    await renderScreen(BookingHarness, {});
    await typeInto(noteField(), 'Portón verde');
    act(() => signIn(RIDER_B));
    expect(noteField().value).toBe('');
    act(() => signIn(RIDER_A));
    expect(noteField().value).toBe('Portón verde');
  });

  it('two points with the same label keep their own notes', async () => {
    // A dragged pin with no street nearby is labelled after the nearest landmark.
    useRideStore.getState().setPickup('Cerca de El Capitolio', PRADO);
    const first = await renderScreen(BookingHarness, {});
    await typeInto(noteField(), 'Portón verde');
    await press(backdrop());
    await first.unmount();

    useRideStore.getState().setPickup('Cerca de El Capitolio', CAPITOLIO_EAST);
    const other = await renderScreen(BookingHarness, {});
    expect(noteField().value).toBe('');
    await other.unmount();

    useRideStore.getState().setPickup('Cerca de El Capitolio', PRADO);
    await renderScreen(BookingHarness, {});
    expect(noteField().value).toBe('Portón verde');
  });

  it('a label that arrives while the sheet is open keeps the note being typed', async () => {
    // After a drag the point moves at once and its label follows up to 3 s later.
    useRideStore.getState().setPickup('Prado 101, Centro Habana', PRADO);
    await renderScreen(BookingHarness, {});
    await typeInto(noteField(), 'Edificio azul');

    act(() => useRideStore.getState().setEndpointAddress('pickup', 'Prado 103, Centro Habana'));
    expect(noteField().value).toBe('Edificio azul');

    await press(backdrop());
    await reopen();
    expect(noteField().value).toBe('Edificio azul');
  });
});

describe('address sheet actions (TG-7)', () => {
  it('gives every quick word a full touch target and keeps the last word usable', async () => {
    await renderScreen(Harness, { address: 'Test pickup' });
    for (const word of ['Apto', 'Edificio', 'Timbre', 'Portón', 'Frente a', 'Al lado de']) {
      const button = getButton(word);
      expect(parseFloat(getComputedStyle(button).minHeight), word).toBeGreaterThanOrEqual(TOUCH_TARGET_MIN);
      expect(parseFloat(getComputedStyle(button).minWidth), word).toBeGreaterThanOrEqual(TOUCH_TARGET_MIN);
    }
    await press(getButton('Al lado de'));
    expect(noteField().value).toBe('Al lado de ');
    await press(getButton(tr('save')));
    expect(getByText(/^Nota guardada:/).textContent).toBe('Nota guardada: Al lado de');
  });

  it('lets Save move to a full row when the two action labels need more room', async () => {
    await renderScreen(Harness, { address: 'Test destination', target: 'dropoff' });
    const cancel = getButton(tr('cancel'));
    const save = getButton(tr('save'));
    expect(getComputedStyle(cancel.parentElement!).flexWrap).toBe('wrap');
    expect(save.parentElement).toBe(cancel.parentElement);
    for (const button of [cancel, save]) {
      expect(getComputedStyle(button).flexGrow).toBe('1');
      expect(getComputedStyle(button).maxWidth).toBe('100%');
    }
    await press(cancel);
    expect(sheetIsOpen()).toBe(false);
  });

  it('gives the labels the same room on a phone as in a browser', async () => {
    await renderScreen(Harness, { address: 'Test destination', target: 'dropoff' });
    // What NativeWind makes of the px-8 of size "lg" (14 pt per rem). Yoga reads
    // paddingLeft and paddingRight before paddingHorizontal.
    const fromClass = { paddingLeft: 28, paddingRight: 28 };
    for (const title of [tr('cancel'), tr('save')]) {
      const onPhone = { ...fromClass, ...StyleSheet.flatten(givenStyle.get(title) as object) };
      expect(onPhone, title).toMatchObject({ paddingLeft: 16, paddingRight: 16 });
    }
  });
});
