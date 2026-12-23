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
      <button onClick={() => showToast('error', 'Example'.repeat(6))}>Error</button>
      <button onClick={() => showToast('success', 'Guardado')}>Guardar</button>
      <button onClick={() => showToast('warning', 'Carga el bono a mano', 10_000)}>Avisar</button>
    </>
  );
}

const Screen = () => <AdminToastProvider><Page /></AdminToastProvider>;
/** The notices live on <body>, over any open window. */
const notices = () => document.querySelector<HTMLElement>('[data-above-dialogs]')!;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('panel toasts', () => {
  it('reserves both side margins on a narrow screen even when two toasts are open', async () => {
    await renderScreen(Screen);
    await press(getButton('Guardar'));
    await press(getButton('Avisar'));
    const stack = notices();
    expect(stack.textContent).toContain('Guardado');
    expect(stack.textContent).toContain('Carga el bono a mano');
    // jsdom checks the width rule. src/browser/fits.browser.test.ts measures the edges in Chromium.
    expect(stack.style.maxWidth).toBe('min(400px, calc(100% - 1rem))');
    expect(stack.classList.contains('right-2')).toBe(true);
  });

  it('wraps an unbroken error without truncating the live message', async () => {
    await renderScreen(Screen);
    await press(getButton('Error'));
    // role="alert" is an assertive live region by itself.
    const alert = notices().querySelector('[role="alert"]')!;
    const text = alert.querySelector('p')!;
    expect(text.textContent).toBe('Example'.repeat(6));
    expect(text.classList.contains('[overflow-wrap:anywhere]')).toBe(true);
  });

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
