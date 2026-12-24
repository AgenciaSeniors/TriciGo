// «Guardado» next to a save button (useBriefly): how long it stays, a second save, and a page
// that was left before the answer came. Review profile-read-errors-v2, reservation P2-1.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { useBriefly } from '@/hooks/useBriefly';

const SHOWN_MS = 3000;
let show: (value: string | null) => void = () => {};

function Probe() {
  const [value, setValue] = useBriefly<string>(SHOWN_MS);
  show = setValue;
  return <span>{value ?? ''}</span>;
}

async function say(value: string | null) {
  await act(async () => show(value));
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useBriefly', () => {
  it('shows the value for its time, then nothing', async () => {
    await renderScreen(Probe);
    await say('Guardado');
    expect(screenText()).toBe('Guardado');
    await advance(SHOWN_MS - 1);
    expect(screenText()).toBe('Guardado');
    await advance(1);
    expect(screenText()).toBe('');
  });

  it('a second save starts the time over: the first timer does not take the second «Guardado» away', async () => {
    await renderScreen(Probe);
    await say('Guardado');
    await advance(2000);
    await say('Guardado otra vez');
    // The first timer would have fired here, 3 s after the first save.
    await advance(1500);
    expect(screenText()).toBe('Guardado otra vez');
    await advance(SHOWN_MS - 1500);
    expect(screenText()).toBe('');
  });

  it('null takes the value away at once and leaves no timer running', async () => {
    await renderScreen(Probe);
    await say('Guardado');
    await say(null);
    expect(screenText()).toBe('');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('leaving the page clears its timer', async () => {
    const page = await renderScreen(Probe);
    await say('Guardado');
    expect(vi.getTimerCount()).toBe(1);
    await page.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('the answer to a save that comes after the page was left starts nothing and updates nothing', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const page = await renderScreen(Probe);
    await page.unmount();
    await say('Guardado');
    expect(vi.getTimerCount()).toBe(0);
    await advance(SHOWN_MS);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});
