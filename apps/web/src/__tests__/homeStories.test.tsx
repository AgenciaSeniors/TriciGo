import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { Stories } from '../components/HomeStories';

it('advances even on slow connections, stops on a choice or detail and only restarts on play', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('IntersectionObserver', undefined);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('navigator', { connection: { downlink: 0.5, effectiveType: '2g', saveData: true } });
  const el = document.createElement('div');
  const root = createRoot(el);
  const timer = () => el.querySelector('#funciones circle');
  const selected = () => el.querySelector('[aria-pressed="true"]')?.getAttribute('id');
  const click = (selector: string) =>
    act(() => {
      el.querySelector<HTMLButtonElement>(selector)!.click();
    });
  try {
    await act(() => root.render(<Stories />));
    expect(timer()).not.toBeNull();
    await act(() => {
      vi.advanceTimersByTime(12_000);
    });
    expect(selected()).toBe('para-otra-persona');
    await click('#moment button');
    expect(timer()).toBeNull();
    expect(el.querySelector('#moment')?.textContent).toContain('Yoel');
    await click('#funciones button[aria-label]');
    expect(timer()).not.toBeNull();
    await click('#para-otra-persona');
    expect(timer()).toBeNull();
    await act(() => {
      vi.advanceTimersByTime(24_000);
    });
    expect(selected()).toBe('para-otra-persona');
  } finally {
    await act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('respects reduced motion until the visitor requests playback', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('IntersectionObserver', undefined);
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const el = document.createElement('div');
  const root = createRoot(el);
  try {
    await act(() => root.render(<Stories />));
    expect(el.querySelector('#funciones circle')).toBeNull();
    await act(() => el.querySelector<HTMLButtonElement>('#funciones button[aria-label]')!.click());
    expect(el.querySelector('#funciones circle')).not.toBeNull();
  } finally {
    await act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
