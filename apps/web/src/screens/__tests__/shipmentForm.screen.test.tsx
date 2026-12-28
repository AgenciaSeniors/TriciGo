import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cleanupScreens, getButton, getByText, getField, press, renderScreen, screenText, selectOption, typeInto,
} from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { ShipmentForm } from '@/components/company/ShipmentForm';

const a = { id: 'a', name: 'Taller Azul' };
const b = { id: 'b', name: 'Floristería Sur' };
const first = { id: 'one', name: 'Centro', address: 'Calle de prueba 1' };
const second = { id: 'two', name: 'Plaza', address: 'Calle de prueba 2' };
const labels = (key: string) => tr(`business_shipment.${key}`, { ns: 'web' });
const field = (key: string) => getField(labels(key));
const fill = (key: string, value: string) => typeInto(field(key), value);
const next = () => press(getButton(labels('next')));
const pick = () => (getByText(labels('pickup')) as HTMLLabelElement).control as HTMLSelectElement;

async function open() {
  const proceed = vi.fn();
  function TestPage() {
    const [business, setBusiness] = useState(a);
    const [operator, setOperator] = useState('u1');
    const [places, setPlaces] = useState({ operatorId: 'u1', businessId: 'a', items: [first, second] });
    return (
      <>
        <button onClick={() => setBusiness(b)}>B</button>
        <button onClick={() => setBusiness(a)}>A</button>
        <button onClick={() => setOperator('u2')}>Switch first</button>
        <button onClick={() => { setOperator('u2'); setPlaces({ operatorId: 'u2', businessId: 'a', items: [first] }); }}>Swap</button>
        <button onClick={() => setPlaces({ operatorId: 'u1', businessId: 'a', items: [first] })}>Remove</button>
        <button onClick={() => setPlaces({ operatorId: 'u1', businessId: 'a', items: [] })}>Clear</button>
        <ShipmentForm operatorId={operator} business={business} places={places} onContinue={proceed} />
      </>
    );
  }
  await renderScreen(TestPage);
  return proceed;
}

async function complete() {
  await selectOption(pick(), second.id);
  await fill('recipient', '  Zoé  ');
  await fill('mobile', ' 53 (6123) 45-67 ');
  await fill('description', '  Flores\nFrágil  ');
}

afterEach(cleanupScreens);

describe('Business shipment draft (TG-446)', () => {
  it('passes only the selected place and normalized details to the next local step', async () => {
    const proceed = await open();
    expect(screenText()).toContain(a.name);
    await complete();
    expect(screenText()).toContain(second.address);
    await fill('weight', '2,75');
    await fill('length', '0.5');
    await fill('width', '12,1');
    await fill('instructions', '  No doblar  ');
    await next();
    expect(proceed).toHaveBeenCalledTimes(1);
    expect(proceed).toHaveBeenCalledWith({
      businessId: 'a', pickupId: 'two', recipientName: 'Zoé', recipientPhone: '+5361234567',
      description: 'Flores\nFrágil', weightKg: 2.75, lengthCm: 1, widthCm: 13, heightCm: null,
      instructions: 'No doblar',
    });
  });

  it('discards all details on A → B → A even with the former places still present', async () => {
    const proceed = await open();
    await complete();
    await fill('instructions', 'Frágil');
    await fill('height', '7');
    await press(getButton('B'));
    expect(screenText()).toContain(b.name);
    expect(screenText()).not.toContain(first.name);
    expect(screenText()).not.toContain(second.address);
    expect(document.querySelector('form')).toBeNull();
    await press(getButton('A'));
    for (const key of ['recipient', 'mobile', 'description', 'instructions', 'height']) {
      expect(field(key).value).toBe('');
    }
    expect(pick().value).toBe('');
    await next();
    expect(document.activeElement).toBe(pick());
    expect(proceed).not.toHaveBeenCalled();
  });

  it('hides the old list until the current operator has fresh places', async () => {
    await open();
    await complete();
    await press(getButton('Switch first'));
    expect(screenText()).not.toContain(second.address);
    expect(screenText()).toContain(labels('loading'));
    expect(document.querySelector('select')).toBeNull();
    await press(getButton('Swap'));
    expect(pick().value).toBe('');
    expect(field('recipient').value).toBe('');
  });

  it('forgets errors and personal data on a change of operator in the same business', async () => {
    await open();
    await fill('recipient', 'Zoé');
    await next();
    expect(field('mobile').getAttribute('aria-invalid')).toBe('true');
    await press(getButton('Swap'));
    expect(field('recipient').value).toBe('');
    expect(field('mobile').hasAttribute('aria-invalid')).toBe(false);
  });

  it('never substitutes the remaining pickup or continues with a removed pickup', async () => {
    const proceed = await open();
    await complete();
    await press(getButton('Remove'));
    expect(pick().value).toBe('');
    expect(field('recipient').value).toBe('');
    await next();
    expect(proceed).not.toHaveBeenCalled();
    await press(getButton('Clear'));
    expect(screenText()).toContain(labels('empty'));
    expect(document.querySelector('form')).toBeNull();
  });

  it('focuses the first error, rejects landlines and foreign phones and accepts a corrected mobile', async () => {
    const proceed = await open();
    await complete();
    for (const phone of ['72000000', '+14085550101', '5123']) {
      await fill('mobile', phone);
      await next();
      expect(document.activeElement).toBe(field('mobile'));
      expect(screenText()).toContain(labels('invalid_mobile'));
      expect(proceed).not.toHaveBeenCalled();
    }
    await fill('mobile', '5 123 4567');
    await next();
    expect(proceed).toHaveBeenCalledWith(expect.objectContaining({
      recipientPhone: '+5351234567', instructions: null, weightKg: null, heightCm: null,
    }));
  });

  it.each([
    ['recipient', '123'], ['description', '...'], ['instructions', 'A\tB'],
    ['weight', '0.001'], ['weight', '1001'], ['length', '0'], ['height', '2147483648'], ['width', '2 kg'],
  ])('refuses an invalid %s (%s) before proceeding', async (key, raw) => {
    const proceed = await open();
    await complete();
    await fill(key, raw);
    await next();
    expect(field(key).getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(field(key));
    expect(proceed).not.toHaveBeenCalled();
  });
});
