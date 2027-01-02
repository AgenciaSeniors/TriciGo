import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { Stories } from '../components/HomeStories';

it('advances when visible, stops on a choice or detail and only restarts on play', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('IntersectionObserver', undefined);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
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
      timer()!.dispatchEvent(new Event('animationend', { bubbles: true }));
    });
    expect(selected()).toBe('para-otra-persona');
    await click('#moment button');
    expect(timer()).toBeNull();
    expect(el.querySelector('#moment')?.textContent).toContain('Yoel');
    await click('#funciones button[aria-label]');
    expect(timer()).not.toBeNull();
    await click('#para-otra-persona');
    expect(timer()).toBeNull();
    expect(selected()).toBe('para-otra-persona');
  } finally {
    await act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
