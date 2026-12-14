// ============================================================
// A form that scrolls keeps its field above the keyboard on an iPhone (TG-150).
//
// The dispute's description is the last thing on its screen: with the keyboard open it stayed under
// it, and the list could not scroll any further. iOS moves a ScrollView by itself when
// automaticallyAdjustKeyboardInsets is on; react-native-web ignores that prop, so the test reads what
// the ScrollView was given. The movement itself was checked on the simulator.
// ============================================================

import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Text } from 'react-native';
import { renderScreen } from '@tricigo/screen-test/dom';
import { Screen } from '@tricigo/ui/Screen';
import { DraggableSheet } from '@tricigo/ui/DraggableSheet';

type Props = Record<string, unknown> & { children?: ReactNode };
const given = vi.hoisted(() => ({ scroll: [] as Record<string, unknown>[], sheet: [] as Record<string, unknown>[] }));

vi.mock('react-native', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  return {
    ...original,
    ScrollView: ({ children, ...props }: Props) => {
      given.scroll.push(props);
      return createElement('div', null, children);
    },
  };
});

vi.mock('@gorhom/bottom-sheet', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  return {
    ...original,
    BottomSheetScrollView: ({ children, ...props }: Props) => {
      given.sheet.push(props);
      return createElement('div', null, children);
    },
  };
});

beforeEach(() => {
  given.scroll.length = 0;
  given.sheet.length = 0;
});

describe('forms that scroll', () => {
  it('a Screen with scroll moves with the keyboard (dispute, lost item, profile)', async () => {
    await renderScreen(() => createElement(Screen, { scroll: true } as never, createElement(Text, null, 'formulario')));
    expect(given.scroll[0]).toMatchObject({ automaticallyAdjustKeyboardInsets: true });
  });

  it("the driver's trip sheet does too (the delivery code)", async () => {
    await renderScreen(() =>
      createElement(DraggableSheet, { snapPoints: ['50%'], scrollable: true } as never, createElement(Text, null, 'código')),
    );
    expect(given.sheet[0]).toMatchObject({ automaticallyAdjustKeyboardInsets: true });
  });
});
