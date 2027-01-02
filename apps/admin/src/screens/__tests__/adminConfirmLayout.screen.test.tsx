import { expect, it, vi } from 'vitest';
import { getButton, press, renderScreen } from '@tricigo/screen-test/dom';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';

it('lets actions wrap without moving initial focus away from Cancel', async () => {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  await renderScreen(() => (
    <AdminConfirmModal
      open title="Quitar del aviso" message="Prueba dejará de recibir el aviso."
      cancelLabel="Cancelar" confirmLabel="Quitar del aviso" variant="danger"
      onCancel={onCancel} onConfirm={onConfirm}
    />
  ));
  const cancel = getButton('Cancelar');
  const confirm = getButton('Quitar del aviso');
  expect(document.activeElement).toBe(cancel);
  // jsdom has no layout. The TG-382 browser check measures the actual left edge.
  expect(cancel.parentElement?.classList.contains('flex-wrap')).toBe(true);
  expect(Array.from(cancel.parentElement!.children)).toEqual([cancel, confirm]);
  for (const button of [cancel, confirm]) expect(button.classList.contains('max-w-full')).toBe(true);
  await press(cancel);
  expect(onCancel).toHaveBeenCalledOnce();
  expect(onConfirm).not.toHaveBeenCalled();
  await press(confirm);
  expect(onConfirm).toHaveBeenCalledOnce();
});

it('allows long names to wrap and leaves a disabled confirmation unavailable', async () => {
  const message = 'Z'.repeat(64);
  const onConfirm = vi.fn();
  await renderScreen(() => (
    <AdminConfirmModal
      open title="Remove from notices" message={message} confirmLabel="Remove"
      onCancel={vi.fn()} onConfirm={onConfirm} confirmDisabled
    />
  ));
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.querySelector('p')?.textContent).toBe(message);
  expect(dialog.classList.contains('[overflow-wrap:anywhere]')).toBe(true);
  await press(getButton('Remove'));
  expect(onConfirm).not.toHaveBeenCalled();
});
