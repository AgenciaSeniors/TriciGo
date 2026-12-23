import { expect, it, vi } from 'vitest';
import { getField, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { AdjustWalletModal } from '@/components/ui/AdjustWalletModal';
import { SendGiftModal } from '@/components/ui/SendGiftModal';

/**
 * TG-122: the person reads, in the history of their wallet, the text the team writes here (00820).
 * Each dialog says so next to the field, before anything is sent.
 */
it('the adjustment says that the person reads its reason, and where else it goes', async () => {
  await renderScreen(() => <AdjustWalletModal open loading={false} userName="Prueba" onConfirm={vi.fn()} onCancel={vi.fn()} />);
  const label = getField('Explica por qué se hace este ajuste…').closest('label')!;
  expect(label.textContent).toContain('La persona lee este texto en su historial: no escribas datos de otras personas ni notas internas.');
  expect(label.textContent).toContain('se envía al correo del equipo');
});

it('the gift says that the person reads its reason', async () => {
  await renderScreen(() => <SendGiftModal open loading={false} onConfirm={vi.fn()} onCancel={vi.fn()} />);
  const label = getField('Ej: compensación por incidencia…').closest('label')!;
  expect(label.textContent).toContain('La persona lee este texto con su regalo: no escribas datos de otras personas ni notas internas.');
  expect(screenText()).not.toContain('gifts.');
});
