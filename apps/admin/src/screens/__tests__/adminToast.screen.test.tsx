// ============================================================
// Panel: a toast's timer ends with the provider.
//
// The timer used to outlive it. In CI it fired after a test file had finished and its jsdom was
// gone: every test passed and the run still failed with "window is not defined" (2026-12-10,
// master c573fd1c, massSends.screen.test.tsx).
// ============================================================

import { act } from 'react';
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

  // The pointer and the focus used to share one mark: the pointer leaving a notice let it go away with
  // the focus on its ×, and closing any notice let go of all of them (cross-review of #2061, R1).
  describe('waits while someone is on it', () => {
    const notice = (text: string) => [...notices().querySelectorAll<HTMLElement>('p')].find((p) => p.textContent === text)?.parentElement ?? null;
    const close = (text: string) => notice(text)!.querySelector('button')!;
    // React hears «enter» and «leave» through these two.
    const pointer = (type: 'pointerover' | 'pointerout', el: HTMLElement) => act(async () => { el.dispatchEvent(new MouseEvent(type, { bubbles: true, relatedTarget: document.body })); });
    const focus = (el: HTMLElement) => act(async () => { el.focus(); });
    const FOREVER = 60_000;

    beforeEach(async () => {
      await renderScreen(Screen);
      await press(getButton('Guardar'));
      await press(getButton('Avisar'));
    });

    it('the pointer that leaves does not free the notice whose × has the focus', async () => {
      await pointer('pointerover', notice('Guardado')!);
      await focus(close('Guardado'));
      await pointer('pointerout', notice('Guardado')!);
      await advance(FOREVER);
      expect(document.activeElement).toBe(close('Guardado'));
      await focus(getButton('Error'));
      await advance(10_000);
      expect(notices().textContent).toBe('');
    });

    it('nor does the focus that leaves free the one under the pointer', async () => {
      await focus(close('Guardado'));
      await pointer('pointerover', notice('Guardado')!);
      await focus(getButton('Error'));
      await advance(FOREVER);
      expect(notice('Guardado')).not.toBeNull();
      await pointer('pointerout', notice('Guardado')!);
      await advance(10_000);
      expect(notices().textContent).toBe('');
    });

    it('closing another notice does not free it', async () => {
      await focus(close('Guardado'));
      await pointer('pointerover', notice('Carga el bono a mano')!);
      // A click that does not take the focus, as in Safari.
      await act(async () => { close('Carga el bono a mano').click(); });
      expect(notice('Carga el bono a mano')).toBeNull();
      await advance(FOREVER);
      expect(document.activeElement).toBe(close('Guardado'));
    });

    it('a notice closed with the pointer and the focus on it holds nothing any more', async () => {
      await pointer('pointerover', notice('Guardado')!);
      await focus(close('Guardado'));
      await act(async () => { close('Guardado').click(); });
      await advance(10_000);
      expect(notices().textContent).toBe('');
    });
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
