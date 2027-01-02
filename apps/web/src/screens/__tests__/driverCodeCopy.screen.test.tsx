import { act, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { advance, cleanupScreens, getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { ReferralCapture } from '@/app/conductores/ReferralCapture';

const query = vi.hoisted(() => new URLSearchParams());
vi.mock('next/navigation', () => ({ useSearchParams: () => query }));

const writeText = vi.fn<(code: string) => Promise<void>>();
const label = () => document.querySelector('button')?.textContent;

beforeEach(() => {
  vi.useFakeTimers();
  query.set('ref', 'QA01');
  writeText.mockReset().mockResolvedValue(undefined);
  const nav = Object.create(window.navigator);
  Object.defineProperty(nav, 'clipboard', { value: { writeText } });
  vi.stubGlobal('navigator', nav);
});

afterEach(async () => {
  await cleanupScreens();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('clears the old success when a retry fails and keeps the code available', async () => {
  await renderScreen(ReferralCapture);
  await press(getButton('Copiar código'));
  writeText.mockRejectedValueOnce(new Error('Clipboard unavailable'));
  await press(getButton('¡Copiado!'));
  expect(label()).toBe('Copiar código');
  expect(screenText()).toContain('QA01');

  await press(getButton('Copiar código'));
  expect(label()).toBe('¡Copiado!');
});

it('keeps the full two seconds for the newest successful copy', async () => {
  await renderScreen(ReferralCapture);
  await press(getButton('Copiar código'));
  await advance(1500);
  await press(getButton('¡Copiado!'));
  expect(writeText).toHaveBeenCalledTimes(2);
  await advance(1999);
  expect(label()).toBe('¡Copiado!');
  await advance(1);
  expect(label()).toBe('Copiar código');
});

it.each(['before', 'after'])('ignores the old copy completed %s the query changes', async timing => {
  let finish!: () => void;
  writeText.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  let refresh!: () => void;
  function Route() {
    const [, setTick] = useState(0);
    refresh = () => setTick(n => n + 1);
    return <ReferralCapture />;
  }
  await renderScreen(Route);
  await press(getButton('Copiar código'));
  expect(writeText).toHaveBeenCalledWith('QA01');
  if (timing === 'before') await act(async () => finish());
  query.set('ref', 'QA02');
  await act(async () => refresh());
  if (timing === 'after') await act(async () => finish());

  expect(screenText()).toContain('QA02');
  expect(label()).toBe('Copiar código');
  await press(getButton('Copiar código'));
  expect(writeText).toHaveBeenLastCalledWith('QA02');
  expect(label()).toBe('¡Copiado!');
});

it('allows one pending copy and releases its confirmation timer on unmount', async () => {
  let finish!: () => void;
  writeText.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  const screen = await renderScreen(ReferralCapture);
  const button = getButton('Copiar código');
  await press(button);
  await press(button);
  expect.soft(writeText).toHaveBeenCalledTimes(1);
  expect.soft(button.getAttribute('aria-disabled')).toBe('true');
  await act(async () => finish());
  expect(label()).toBe('¡Copiado!');
  await screen.unmount();
  expect(vi.getTimerCount()).toBe(0);
});
