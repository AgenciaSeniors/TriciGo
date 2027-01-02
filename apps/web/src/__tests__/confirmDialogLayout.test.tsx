import { expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { ConfirmDialog } from '@/components/ConfirmDialog';

// jsdom exposes layout rules. The TG-352 browser matrix checks actual focus bounds.
it.each([true, false])('keeps the confirmation scrollable and actions wrappable (destructive=%s)', async (destructive) => {
  const confirmLabel = 'Confirmar'.repeat(8);
  await renderScreen(ConfirmDialog, {
    title: 'Confirmación',
    message: destructive ? '¿Cerrar todas las sesiones?' : undefined,
    cancelLabel: 'Cancelar',
    confirmLabel,
    destructive,
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
  });

  const panel = document.querySelector<HTMLElement>('[role="alertdialog"]')!;
  const buttons = Array.from(panel.querySelectorAll('button'));
  expect(buttons.map(button => button.textContent)).toEqual(['Cancelar', confirmLabel]);
  expect(document.activeElement).toBe(buttons[0]);
  expect(panel.style.maxHeight).toBe('100%');
  expect(panel.style.overflowY).toBe('auto');
  expect(panel.style.overflowWrap).toBe('anywhere');
  expect(buttons[0]!.parentElement!.style.flexWrap).toBe('wrap');
  for (const button of buttons) {
    expect(button.style.flexBasis).toBe('8rem');
    expect(button.style.minHeight).toBe('44px');
    expect(button.style.scrollMarginBottom).toBe('4rem');
    expect(button.style.overflowWrap).toBe('anywhere');
  }
});
