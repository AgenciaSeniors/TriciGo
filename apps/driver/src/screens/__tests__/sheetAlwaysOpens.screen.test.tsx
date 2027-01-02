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

import { act, createElement, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Text } from 'react-native';
import { advance, getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { DraggableSheet } from '@tricigo/ui/DraggableSheet';

const sheet = vi.hoisted(() => ({
  /** When a mounted sheet opens: at once, between two moments (Infinity: it never ends), when asked, only from this mount on, or never. */
  opens: 'at once' as 'at once' | 'when asked' | 'never' | number | { starts: number; ends: number },
  mounts: 0,
  asked: [] as number[],
  /** Starts an opening of the sheet that is mounted now, that never says it ended. */
  start: () => {},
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
      sheet.start = () => onAnimate?.(-1, index);
      if (sheet.opens === 'at once' || (typeof sheet.opens === 'number' && sheet.mounts >= sheet.opens)) onChange?.(index);
      if (typeof sheet.opens === 'object') {
        setTimeout(() => onAnimate?.(-1, index), sheet.opens.starts);
        if (sheet.opens.ends < Infinity) setTimeout(() => onChange?.(index), sheet.opens.ends);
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
  Object.assign(sheet, { opens: 'at once', mounts: 0, asked: [], start: () => {} });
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

  it('lets a slow opening end: it is not mounted again, and the button it had offered goes away', async () => {
    sheet.opens = { starts: 2_500, ends: 6_800 };
    await show();
    await advance(2_400);
    expect(screenText()).toContain(SHOW_AGAIN());
    for (let at = 2_400; at < 6_700; at += 100) {
      await advance(100);
      expect(screenText().includes(SHOW_AGAIN())).toBe(false);
    }
    // Asked at 1 and 2 s; from 2.5 s it is on its way, maybe with a finger on it, and is left alone.
    expect(sheet.asked).toEqual([1, 1]);
    await advance(20_000);
    expect(screenText()).toContain(SHOW_AGAIN());
    expect(sheet.asked).toEqual([1, 1]);
    expect(sheet.mounts).toBe(1);
  });

  // Review of #2093: from the sixth second it was asked again, and at the ninth mounted again.
  it.each([10_000, 13_000])('an opening that takes %i ms is neither moved nor mounted again', async (ends) => {
    sheet.opens = { starts: 100, ends };
    await show();
    for (let at = 0; at < ends - 100; at += 500) {
      await advance(500);
      expect(screenText().includes(SHOW_AGAIN())).toBe(at + 500 >= ends);
    }
    await advance(20_000);
    expect(sheet.asked).toEqual([]);
    expect(sheet.mounts).toBe(1);
  });

  it('an opening that starts and never ends leaves the button, and only the driver mounts it again', async () => {
    sheet.opens = { starts: 100, ends: Infinity };
    await show();
    await advance(14_500);
    expect(screenText()).not.toContain(SHOW_AGAIN());
    await advance(30_000);
    expect(sheet.asked).toEqual([]);
    expect(sheet.mounts).toBe(1);
    sheet.opens = 'at once';
    await press(getButton(SHOW_AGAIN()));
    expect(sheet.mounts).toBe(2);
  });

  /** `n` seconds of a phone so busy that each check comes 600 ms late. */
  async function lateSeconds(n: number) {
    for (let i = 0; i < n; i += 1) {
      vi.setSystemTime(Date.now() + 600);
      await advance(1_000);
    }
  }

  it('a second in which the JS thread was stuck does not bring a new mount nearer, but asks in it too', async () => {
    sheet.opens = 'never';
    await show();
    vi.setSystemTime(Date.now() + 5_000);
    await advance(4_100);
    // Four seconds were looked at and the first came 5 s late: three quiet seconds.
    expect(sheet.asked).toEqual([1, 1, 1, 1]);
    expect(sheet.mounts).toBe(1);
    await advance(1_000);
    expect(sheet.mounts).toBe(2);
  });

  // Third review of #2093: with every second late nothing was counted, and the button never came.
  it('on a phone where every second is late the button comes all the same, and nothing is mounted again', async () => {
    sheet.opens = 'never';
    await show();
    await lateSeconds(1);
    expect(screenText()).not.toContain(SHOW_AGAIN());
    await lateSeconds(1);
    expect(screenText()).toContain(SHOW_AGAIN());
    await lateSeconds(28);
    expect(screenText()).toContain(SHOW_AGAIN());
    expect(sheet.mounts).toBe(1);
  });

  it('an opening that does not end gives the button back also when every second is late', async () => {
    sheet.opens = 'never';
    await show();
    await act(async () => { sheet.start(); });
    await lateSeconds(14);
    expect(screenText()).not.toContain(SHOW_AGAIN());
    await lateSeconds(1);
    expect(screenText()).toContain(SHOW_AGAIN());
    expect(sheet.mounts).toBe(1);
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

  // Second review of #2093: the checks had ended, so nothing brought the button back.
  it.each([
    ['after the last mount gave up', 'never' as const, 3],
    ['after another one that did not end in time', { starts: 100, ends: Infinity }, 1],
  ])('an opening that starts %s and does not end gives the button back', async (_name, opens, mounts) => {
    sheet.opens = opens;
    await show();
    for (let i = 0; i < 4; i += 1) await advance(10_000);
    expect(sheet.mounts).toBe(mounts);
    expect(screenText()).toContain(SHOW_AGAIN());
    await act(async () => { sheet.start(); });
    expect(screenText()).not.toContain(SHOW_AGAIN());
    const asked = sheet.asked.length;
    await advance(14_500);
    expect(screenText()).not.toContain(SHOW_AGAIN());
    await advance(1_000);
    expect(screenText()).toContain(SHOW_AGAIN());
    // It only gives the button back: nothing is asked nor mounted.
    await advance(30_000);
    expect(sheet.asked).toHaveLength(asked);
    expect(sheet.mounts).toBe(mounts);
  });

  it('a screen reader finds that button also under an open sheet: one lost later says nothing', async () => {
    await show();
    expect(getButton(SHOW_AGAIN()).closest('[aria-hidden="true"]')).toBeNull();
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
