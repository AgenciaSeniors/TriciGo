import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { getButton, getField, press, renderScreen, screenText, typeInto } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { ShipmentDestination } from '@/components/company/ShipmentDestination';

const t = (key: string) => tr(`shipment_destination.${key}`, { ns: 'web' });
const parcel = {
  businessId: 'a', pickupId: 'p1', recipientName: 'Persona Prueba', recipientPhone: '+5350000001',
  description: 'Caja de prueba', instructions: 'No doblar', weightKg: 2.5, lengthCm: 15, widthCm: 10, heightCm: null,
};
const place = { id: 'p1', name: 'Almacén', address: 'Dirección del almacén' };
const business = { id: 'a', name: 'Taller de ejemplo' };
const owner = { operatorId: 'u1', businessId: business.id, contextId: 'one' };
const address = () => getField(t('address'));
const notes = () => getField(t('notes'));
const next = () => press(getButton(t('next')));

async function open(initialPickup = place) {
  const back = vi.fn();
  const proceed = vi.fn();
  function Page() {
    const [context, setContext] = useState(owner);
    const [busy, setBusy] = useState(false);
    const [places, setPlaces] = useState({ ...owner, items: [initialPickup] });
    const [draft, setDraft] = useState({ ...owner, parcel });
    return (
      <>
        <button onClick={() => setContext({ ...owner, businessId: 'b' })}>Other shop</button>
        <button onClick={() => setContext({ ...owner, operatorId: 'u2' })}>Other operator</button>
        <button onClick={() => setContext({ ...owner, contextId: 'two' })}>Return</button>
        <button onClick={() => setPlaces({ ...context, items: [] })}>Withdraw</button>
        <button onClick={() => setPlaces({ ...context, items: [place] })}>Places</button>
        <button onClick={() => setDraft({ ...context, parcel })}>Fresh draft</button>
        <button onClick={() => setBusy(true)}>Busy</button>
        <ShipmentDestination
          context={context} business={{ ...business, id: context.businessId }}
          draft={draft} places={places} onBack={back} onContinue={proceed} busy={busy}
        />
      </>
    );
  }
  await renderScreen(Page);
  return { back, proceed };
}

describe('TG-446 destination review', () => {
  it('keeps stored coordinates out of the review without rewriting typed destination text', async () => {
    const coordinates = '23.1353, -82.3589';
    await open({ ...place, address: coordinates });
    expect(screenText()).toContain(place.name);
    expect(screenText()).not.toContain('23.1353');
    await typeInto(address(), 'Calle 15, ');
    expect(address().value).toBe('Calle 15, ');
  });

  it('reviews the current pickup and normalized parcel and separates private notes from the public address', async () => {
    const { proceed } = await open();
    for (const text of [business.name, place.address, place.name, parcel.recipientPhone, parcel.recipientName,
      parcel.description, parcel.instructions, '2,5', '15', '10']) expect(screenText()).toContain(text);
    await typeInto(address(), '  Calle de prueba 4  ');
    await typeInto(notes(), '  Piso 2\nTocar el timbre  ');
    await next();
    expect(proceed).toHaveBeenCalledExactlyOnceWith({
      ...owner, parcel, dropoffAddress: 'Calle de prueba 4', dropoffNotes: 'Piso 2\nTocar el timbre',
    });
  });

  it.each(['Other shop', 'Other operator'])('rejects delayed data across %s and back', async change => {
    const { proceed } = await open();
    await typeInto(address(), 'Destino anterior');
    await typeInto(notes(), 'Nota privada');
    await press(getButton(change));
    expect(screenText()).not.toContain(parcel.recipientName);
    await press(getButton('Return'));
    expect(screenText()).not.toContain(parcel.recipientPhone);
    await press(getButton('Places'));
    expect(screenText()).not.toContain(parcel.description);
    await press(getButton('Fresh draft'));
    expect(address().value).toBe('');
    expect(notes().value).toBe('');
    expect(proceed).not.toHaveBeenCalled();
  });

  it('removes destination fields when the selected pickup disappears', async () => {
    const { back } = await open();
    await typeInto(notes(), 'Nota');
    await press(getButton('Withdraw'));
    expect(screenText()).not.toContain(parcel.recipientName);
    await press(getButton(t('edit')));
    expect(back).toHaveBeenCalledOnce();
    await press(getButton('Places'));
    expect(notes().value).toBe('');
  });

  it.each(['   ', '---', 'Calle\t2', 'a'.repeat(501)])('focuses an invalid destination and keeps it editable', async value => {
    const { proceed } = await open();
    await typeInto(address(), value);
    await next();
    expect(screenText()).toContain(t('invalid_address'));
    expect(document.activeElement).toBe(address());
    expect(proceed).not.toHaveBeenCalled();
    await typeInto(address(), 'A'.repeat(500));
    await next();
    expect(proceed).toHaveBeenCalledWith(expect.objectContaining({ dropoffNotes: null }));
  });

  it.each(['1'.repeat(201), 'Piso\t4'])('checks the private note separately', async value => {
    const { proceed } = await open();
    await typeInto(address(), 'Calle 1');
    await typeInto(notes(), value);
    await next();
    expect(document.activeElement).toBe(notes());
    expect(screenText()).toContain(t('invalid_notes'));
    expect(proceed).not.toHaveBeenCalled();
    await typeInto(notes(), 'x'.repeat(200));
    await next();
    expect(proceed).toHaveBeenCalledOnce();
  });

  it('does not navigate or advance during handoff', async () => {
    const { back, proceed } = await open();
    await typeInto(address(), 'Calle 1');
    await press(getButton('Busy'));
    await next();
    await press(getButton(t('edit')));
    expect(back).not.toHaveBeenCalled();
    expect(proceed).not.toHaveBeenCalled();
  });
});
