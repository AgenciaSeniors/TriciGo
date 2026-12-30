import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanupScreens, getButton, getField, press, renderScreen, screenText, typeInto } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { ShipmentHistory } from '@/components/company/ShipmentHistory';

const t = (key: string, reference?: string) => tr(`repeat_parcel.${key}`, { ns: 'web', reference });
const click = (label: string) => press(getButton(label));
const context = { contextId: 'read', operatorId: 'operator', businessId: 'shop' };
const row = {
  businessId: 'shop', reference: 'TEST1', status: 'completed', canRepeat: true,
  employee: { id: 'e', name: 'Employee' }, branch: { id: 'p', name: 'Sucursal Norte' },
  createdAt: '2026-12-02T04:00:00Z',
} as const;
const parcel = {
  businessId: 'shop', pickupId: 'p', recipientName: 'Nombre de prueba', recipientPhone: '+5350000001',
  description: 'Libros', weightKg: 2.5, lengthCm: 30, widthCm: null, heightCm: null,
  instructions: 'Nota anterior', proofCode: 'OLD-PROOF', transactionId: 'OLD-ID', quote: 324,
  tracking: 'OLD-LINK', dropoffAddress: 'Destino anterior',
};

async function open() {
  const onDraft = vi.fn();
  const requested = vi.fn();
  function Page() {
    const [selection, select] = useState<{ requestId: string; reference: string } | null>(null);
    const [mode, change] = useState('ok');
    const item = { ...row, canRepeat: mode !== 'withdraw' };
    const items = [item, { ...row, status: 'active', reference: 'TEST2' } as const,
      { ...row, status: 'cancelled', reference: 'TEST3' } as const, { ...row, canRepeat: false, reference: 'TEST4' }];
    const source = {
      ...context, operatorId: mode === 'operator' ? 'old' : context.operatorId,
      contextId: mode === 'stale' ? 'old' : context.contextId,
      requestId: mode === 'late' ? 'previous' : 'attempt',
      reference: mode === 'wrong' ? 'TEST3' : 'TEST1',
      parcel: { ...parcel, weightKg: mode === 'weight' ? -2 : 2.5, businessId: mode === 'shop' ? 'other' : 'shop', pickupId: mode === 'retired' ? 'other' : 'p' },
    };
    return <>
      {['withdraw', 'operator', 'stale', 'late', 'wrong', 'shop', 'retired', 'weight', 'loading'].map(action =>
        <button key={action} onClick={() => change(action)}>{action}</button>)}
      <ShipmentHistory context={context} snapshot={{ ...context, items }} repeat={{
        onSelect: (reference: string) => { requested(reference); select({ requestId: 'attempt', reference }); },
        selection, source: mode === 'loading' ? null : source, onBack: () => select(null), onDraft,
      }} />
    </>;
  }
  await renderScreen(Page);
  expect(screenText()).not.toContain(parcel.recipientName);
  await click(t('action', 'TEST1'));
  return { onDraft, requested };
}
afterEach(cleanupScreens);

describe('TG-446 repeat parcel', () => {
  it('offers a new draft only for eligible inactive shipments and can leave without creating it', async () => {
    const { onDraft, requested } = await open();
    expect(requested).toHaveBeenCalledExactlyOnceWith('TEST1');
    expect(screenText()).toContain(t('notice'));
    expect(screenText()).toContain('2,5');
    expect(screenText()).not.toContain(parcel.instructions);
    expect(screenText()).not.toContain(parcel.proofCode);
    await typeInto(getField(t('recipient')), 'Cambio');
    await click(t('back'));
    expect(screenText()).toContain(t('action', 'TEST3'));
    expect(screenText()).not.toContain(t('action', 'TEST2'));
    expect(screenText()).not.toContain(t('action', 'TEST4'));
    await click(t('action', 'TEST1'));
    expect(getField(t('recipient')).value).toBe(parcel.recipientName);
    expect(onDraft).not.toHaveBeenCalled();
  });

  it('hands off only reviewed parcel fields once, with a valid Cuban mobile', async () => {
    const { onDraft } = await open();
    await typeInto(getField(t('phone')), '111');
    await click(t('next'));
    expect(onDraft).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(getField(t('phone')));
    await typeInto(getField(t('phone')), ' 6 123 4567 ');
    await typeInto(getField(t('recipient')), '  Persona de prueba ');
    await typeInto(getField(t('description')), '  Libros y revistas ');
    await click(t('next'));
    await click(t('next'));
    expect(onDraft).toHaveBeenCalledExactlyOnceWith({
      businessId: 'shop', pickupId: 'p', recipientName: 'Persona de prueba', recipientPhone: '+5361234567',
      description: 'Libros y revistas', instructions: null, weightKg: 2.5, lengthCm: 30, widthCm: null, heightCm: null,
    });
  });

  it.each(['withdraw', 'operator', 'stale', 'late', 'wrong', 'shop', 'retired', 'weight', 'loading'])(
    'closes the preview on a mismatched or missing selection (%s)', async mode => {
      const { onDraft } = await open();
      expect(getField(t('phone')).value).toBe(parcel.recipientPhone);
      await click(mode);
      expect(document.querySelector('input[type=tel]')).toBeNull();
      expect(screenText()).not.toContain(t('next'));
      expect(onDraft).not.toHaveBeenCalled();
    });
});
