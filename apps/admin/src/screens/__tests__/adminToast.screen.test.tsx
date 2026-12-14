// ============================================================
// Panel: a toast's timer ends with the provider.
//
// The timer used to outlive it. In CI it fired after a test file had finished and its jsdom was
// gone: every test passed and the run still failed with "window is not defined" (2026-12-10,
// master c573fd1c, massSends.screen.test.tsx).
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { AdminToastProvider, useToast } from '@/components/ui/AdminToast';

function Page() {
  const { showToast } = useToast();
  return (
    <>
      <button onClick={() => showToast('success', 'Guardado')}>Guardar</button>
      <button onClick={() => showToast('warning', 'Carga el bono a mano', 10_000)}>Avisar</button>
    </>
  );
}

const Screen = () => <AdminToastProvider><Page /></AdminToastProvider>;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('panel toasts', () => {
  it('each toast leaves after its own time', async () => {
    await renderScreen(Screen);
    await press(getButton('Guardar'));
    await press(getButton('Avisar'));

    await advance(5_000);
    expect(screenText()).not.toContain('Guardado');
    expect(screenText()).toContain('Carga el bono a mano');

    await advance(5_000);
    expect(screenText()).not.toContain('Carga el bono a mano');
  });

  it('no timer is left when the provider goes away with toasts on screen', async () => {
    const before = vi.getTimerCount();
    const screen = await renderScreen(Screen);
    await press(getButton('Guardar'));
    await press(getButton('Avisar'));
    expect(vi.getTimerCount()).toBeGreaterThan(before);

    await screen.unmount();
    expect(vi.getTimerCount()).toBe(before);
  });
});
