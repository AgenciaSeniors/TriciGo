// ============================================================
// The expo-router focus stub (TG-110 m2 R2): a focus callback replaced while the screen is blurred
// (a useCallback whose dependency changed on another tab) does not run until the screen is
// focused again, and then runs once. It used to track blur by the callback's identity, so the new
// callback ran with the screen still blurred and hid regressions of screens that swap callbacks
// while on another tab.
// ============================================================

import { describe, expect, it } from 'vitest';
import { act, createElement, useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { blurScreens, refocusScreens } from '../stubs/expo-router';
import { renderScreen } from '../dom';

const log: string[] = [];
let setDep: (d: string) => void = () => {};

function Probe() {
  const [dep, set] = useState('a');
  setDep = set;
  useFocusEffect(
    useCallback(() => {
      log.push(`start ${dep}`);
      return () => { log.push(`stop ${dep}`); };
    }, [dep]),
  );
  return null;
}

describe('useFocusEffect stub', () => {
  it('a callback replaced while blurred waits for the refocus, then runs once', async () => {
    log.length = 0;
    await renderScreen(() => createElement(Probe));
    await act(async () => { blurScreens(); });
    await act(async () => { setDep('b'); });
    expect(log).toEqual(['start a', 'stop a']);
    await act(async () => { refocusScreens(); });
    expect(log).toEqual(['start a', 'stop a', 'start b']);
    await act(async () => { refocusScreens(); }); // already focused: no second start of b after a blur
    await act(async () => { blurScreens(); });
    expect(log.filter((l) => l === 'stop b')).toHaveLength(1);
  });

  it('a callback replaced while focused stops the old one and starts the new one, as expo-router', async () => {
    log.length = 0;
    const view = await renderScreen(() => createElement(Probe));
    await act(async () => { setDep('b'); });
    expect(log).toEqual(['start a', 'stop a', 'start b']);
    await view.unmount();
    expect(log).toEqual(['start a', 'stop a', 'start b', 'stop b']);
  });

  it('unmounted while blurred: no second stop', async () => {
    log.length = 0;
    const view = await renderScreen(() => createElement(Probe));
    await act(async () => { blurScreens(); });
    await view.unmount();
    expect(log).toEqual(['start a', 'stop a']);
  });
});
