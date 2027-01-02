// ============================================================
// The confirmation the web uses instead of window.confirm() (TG-135).
//
// role="alertdialog" with its title and message, focus on Cancel (the safe
// answer), Tab kept inside, Escape and the backdrop cancel, and focus back on
// what opened it.
// ============================================================

import { act, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { getButton, press, renderScreen } from '@tricigo/screen-test/dom';
import { useConfirmDialog } from '@/components/ConfirmDialog';

function Page({ onAnswer }: { onAnswer: (ok: boolean) => void }) {
  const { confirm, dialog } = useConfirmDialog();
  const [asked, setAsked] = useState(0);
  return (
    <div>
      <button
        type="button"
        onClick={async () => {
          setAsked((n) => n + 1);
          onAnswer(await confirm({ title: '¿Borrar?', message: 'No se puede deshacer.', confirmLabel: 'Borrar', destructive: true }));
        }}
      >
        Abrir {asked}
      </button>
      {dialog}
    </div>
  );
}

function dialog(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[role="alertdialog"]');
}

async function key(name: string, shift = false) {
  await act(async () => {
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: name, shiftKey: shift, bubbles: true, cancelable: true }));
  });
}

async function open(answers: boolean[]) {
  await renderScreen(() => <Page onAnswer={(ok) => answers.push(ok)} />);
  const opener = getButton(/^Abrir/);
  opener.focus();
  await press(opener);
  return opener;
}

describe('ConfirmDialog', () => {
  it('names itself, and starts on Cancel', async () => {
    await open([]);
    const el = dialog()!;
    expect(el.getAttribute('aria-modal')).toBe('true');
    expect(document.getElementById(el.getAttribute('aria-labelledby')!)?.textContent).toBe('¿Borrar?');
    expect(document.getElementById(el.getAttribute('aria-describedby')!)?.textContent).toBe('No se puede deshacer.');
    expect(document.activeElement?.textContent).toBe('Cancelar');
  });

  it('keeps Tab inside', async () => {
    await open([]);
    const [cancel, confirm] = Array.from(dialog()!.querySelectorAll('button'));
    // A Tab from the last button goes back to the first, and the reverse.
    confirm!.focus();
    await key('Tab');
    expect(document.activeElement).toBe(cancel);
    await key('Tab', true);
    expect(document.activeElement).toBe(confirm);
  });

  it('Escape answers no and gives the focus back', async () => {
    const answers: boolean[] = [];
    const opener = await open(answers);
    await key('Escape');
    expect(dialog()).toBeNull();
    expect(answers).toEqual([false]);
    expect(document.activeElement).toBe(opener);
  });

  it('the action answers yes', async () => {
    const answers: boolean[] = [];
    await open(answers);
    await press(getButton('Borrar'));
    expect(dialog()).toBeNull();
    expect(answers).toEqual([true]);
  });

  it('a click on the backdrop answers no', async () => {
    const answers: boolean[] = [];
    await open(answers);
    const backdrop = document.querySelector<HTMLElement>('[data-confirm-dialog]')!;
    await act(async () => {
      backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(dialog()).toBeNull();
    expect(answers).toEqual([false]);
  });
});
