// ============================================================
// The driver's panel always comes up (TG-463).
//
// @gorhom/bottom-sheet mounts a sheet closed and invisible and opens it from one reaction, which
// can run too early and never again. The driver was left with the map alone in the middle of a
// trip: no «Llegué», chat, cancel nor SOS. A sheet that says nothing (no onChange) is asked to
// open, then mounted again, and a button under it brings it back at any time.
//
// The stub of the library opens at once. Here it is replaced by one that opens when each test
// says so and keeps count of what it was asked.
// ============================================================

import { createElement, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Text } from 'react-native';
import { advance, getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { DraggableSheet } from '@tricigo/ui/DraggableSheet';

const sheet = vi.hoisted(() => ({
  /** When a mounted sheet opens: at once, slowly (it starts at 2.5 s and ends at 6.8 s), when asked, only from this mount on, or never. */
  opens: 'at once' as 'at once' | 'slowly' | 'when asked' | 'never' | number,
  mounts: 0,
  asked: [] as number[],
}));

vi.mock('@gorhom/bottom-sheet', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const { createElement: h, forwardRef, useEffect, useImperativeHandle } = await import('react');
  const { View } = await import('react-native');
  type Props = {
    children?: React.ReactNode;
    index?: number;
    onChange?: (index: number) => void;
    onAnimate?: (from: number, to: number) => void;
  };
  const Sheet = forwardRef<unknown, Props>(function Sheet({ children, index = 0, onChange, onAnimate }, ref) {
    useEffect(() => {
      sheet.mounts += 1;
      if (sheet.opens === 'at once' || (typeof sheet.opens === 'number' && sheet.mounts >= sheet.opens)) onChange?.(index);
      if (sheet.opens === 'slowly') {
        setTimeout(() => onAnimate?.(-1, index), 2_500);
        setTimeout(() => onChange?.(index), 6_800);
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    useImperativeHandle(ref, () => ({
      snapToIndex: (to: number) => {
        sheet.asked.push(to);
        if (sheet.opens === 'when asked') onChange?.(to);
      },
    }));
    return h(View, null, children);
  });
  return { ...original, default: Sheet };
});

/** Something the driver typed: lost when the sheet is mounted again. */
function Typed() {
  const [at] = useState(() => sheet.mounts);
  return createElement(Text, null, `Panel del viaje ${at}`);
}

async function show(props: Record<string, unknown> = {}) {
  await renderScreen(() =>
    createElement(DraggableSheet, { snapPoints: ['20%', '38%', '90%'], initialIndex: 1, ...props } as never, createElement(Typed)),
  );
}

const SHOW_AGAIN = () => tr('sheet.show_again', { ns: 'common' });

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(sheet, { opens: 'at once', mounts: 0, asked: [] });
});
afterEach(() => vi.useRealTimers());

describe('DraggableSheet always opens', () => {
  it('leaves a sheet that opened alone', async () => {
    await show();
    await advance(20_000);
    expect(sheet.asked).toEqual([]);
    expect(sheet.mounts).toBe(1);
  });

  it('asks a sheet that did not open to go to its first height, and stops once it does', async () => {
    sheet.opens = 'when asked';
    await show();
    await advance(900);
    expect(sheet.asked).toEqual([]);
    await advance(20_000);
    expect(sheet.asked).toEqual([1]);
    expect(sheet.mounts).toBe(1);
  });

  it('lets a slow opening end: it is not mounted again, and the button does not flash', async () => {
    sheet.opens = 'slowly';
    await show();
    for (let at = 0; at < 6_700; at += 100) {
      await advance(100);
      if (at > 2_500) expect(sheet.mounts).toBe(1);
    }
    // Asked at 1 and 2 s; from 2.5 s it is on its way, maybe with a finger on it, and is left alone.
    expect(sheet.asked).toEqual([1, 1]);
    await advance(20_000);
    expect(sheet.asked).toEqual([1, 1]);
    expect(sheet.mounts).toBe(1);
  });

  it('does not count a second in which the JS thread was stuck, but asks in it too', async () => {
    sheet.opens = 'never';
    await show();
    vi.setSystemTime(Date.now() + 5_000);
    await advance(2_100);
    // Two seconds were looked at and the first came 5 s late: one quiet second.
    expect(sheet.asked).toEqual([1, 1]);
    expect(screenText()).not.toContain(SHOW_AGAIN());
    await advance(1_000);
    expect(screenText()).toContain(SHOW_AGAIN());
  });

  it('mounts it again when asking is not enough', async () => {
    sheet.opens = 2;
    await show();
    await advance(20_000);
    expect(sheet.asked).toEqual([1, 1, 1]);
    expect(sheet.mounts).toBe(2);
    expect(screenText()).toContain('Panel del viaje 1');
  });

  it('gives up after two more mounts instead of blinking for the whole trip', async () => {
    sheet.opens = 'never';
    await show();
    // In steps: React mounts the next one when each step ends.
    for (let i = 0; i < 6; i += 1) await advance(10_000);
    expect(sheet.mounts).toBe(3);
  });

  it('keeps a button under the sheet that brings it back, also when it was lost after opening', async () => {
    await show();
    await press(getButton(SHOW_AGAIN()));
    expect(sheet.mounts).toBe(2);
    await advance(20_000);
    expect(sheet.mounts).toBe(2);
  });

  it('keeps that button away from a screen reader while the sheet is open over it', async () => {
    const button = () => document.querySelector('[data-testid="sheet-show-again"]');
    await show();
    expect(button()!.getAttribute('aria-hidden')).toBe('true');
    sheet.opens = 'never';
    await press(button() as HTMLElement);
    await advance(2_100);
    expect(button()!.getAttribute('aria-hidden')).not.toBe('true');
  });

  it('offers that button only once the sheet is late, never while it comes up', async () => {
    sheet.opens = 'never';
    await show();
    await advance(1_900);
    expect(screenText()).not.toContain(SHOW_AGAIN());
    await advance(200);
    expect(screenText()).toContain(SHOW_AGAIN());
  });

  it('does not touch a sheet mounted closed on purpose, nor offers to show one that can be closed', async () => {
    sheet.opens = 'never';
    await show({ initialIndex: -1, enablePanDownToClose: true });
    await advance(20_000);
    expect(sheet.asked).toEqual([]);
    expect(sheet.mounts).toBe(1);
    expect(screenText()).not.toContain(SHOW_AGAIN());
  });
});
