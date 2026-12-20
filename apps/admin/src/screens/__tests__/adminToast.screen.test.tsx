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

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('panel toasts', () => {
  it('reserves both side margins on a narrow screen even when two toasts are open', async () => {
    const { container } = await renderScreen(Screen);
    await press(getButton('Guardar'));
    await press(getButton('Avisar'));
    const alerts = container.querySelectorAll<HTMLElement>('[role="alert"]');
    expect(alerts).toHaveLength(2);
    const stack = alerts[0]!.parentElement!;
    expect(alerts[1]!.parentElement).toBe(stack);
    // jsdom checks the width rule. TG-415 measures the actual edges in Chromium.
    expect(stack.style.maxWidth).toBe('min(400px, calc(100% - 1rem))');
    expect(stack.classList.contains('right-2')).toBe(true);
  });

  it('wraps an unbroken error without truncating the live message', async () => {
    const { container } = await renderScreen(Screen);
    await press(getButton('Error'));
    const alert = container.querySelector('[role="alert"]')!;
    expect(alert.getAttribute('aria-live')).toBe('assertive');
    const text = alert.lastElementChild!;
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
