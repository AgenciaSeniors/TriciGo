import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  cleanupScreens, getButton, getByText, getField, press, renderScreen, screenText, selectOption, typeInto,
} from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { ShipmentHistory } from '@/components/company/ShipmentHistory';

const t = (key: string) => tr(`shipment_history.${key}`, { ns: 'web' });
const select = (key: string) => (getByText(t(key)) as HTMLLabelElement).control as HTMLSelectElement;
const set = (key: string, value: string) => selectOption(select(key), value);
const click = (label: string) => press(getButton(label));
const context = { businessId: 'b', operatorId: 'me', contextId: '1' };
const north = { id: 'n', name: 'Sucursal Norte' };
const south = { id: 's', name: 'Sucursal Sur' };
const one = { id: 'e1', name: 'Empleado Uno' };
const two = { id: 'e2', name: 'Empleado Dos' };
const base = { businessId: 'b', employee: one, branch: north, status: 'active' } as const;
const items = [
  { ...base, reference: 'A001', createdAt: '2026-12-02T03:59:59Z' },
  { ...base, reference: 'A002', createdAt: '2026-12-02T04:00:00Z' },
  { ...base, reference: 'A003', createdAt: '2026-12-03T03:59:59Z', employee: two },
  { ...base, reference: 'A004', createdAt: '2026-12-02T15:15:00Z', branch: south },
  { ...base, reference: 'A005', createdAt: '2026-12-02T17:30:00Z', status: 'cancelled' },
  { ...base, reference: 'A006', createdAt: '2026-12-03T04:00:00Z', status: 'completed' },
] as const;
const visible = () => Array.from(document.querySelectorAll('li'), li => li.textContent?.match(/A\d+/)?.[0]);

function Page() {
  const [scope, change] = useState(context);
  const [mode, update] = useState('ready');
  const result = {
    ...(mode === 'fresh' ? scope : context),
    items: mode === 'empty' ? [] : mode === 'mixed' ? [...items, { ...items[0], reference: 'A007', businessId: 'z' }]
      : mode === 'undated' ? [{ ...items[0], createdAt: '2026-12-02T03:59:59' }]
      : mode === 'point' ? [{ ...items[0], branch: { ...north, name: '20.35000, -74.50000' } }] : items,
  };
  return <>
    <button onClick={() => change({ ...context, operatorId: 'other' })}>Switch operator</button>
    <button onClick={() => change({ ...context, businessId: 'other' })}>Switch shop</button>
    <button onClick={() => change({ ...context, contextId: '2' })}>Return</button>
    {['fresh', 'empty', 'mixed', 'undated', 'point', 'loading', 'failed'].map(value =>
      <button key={value} onClick={() => update(value)}>{value}</button>)}
    <ShipmentHistory context={scope} snapshot={mode === 'loading' || mode === 'failed' ? mode : result} />
  </>;
}

afterEach(cleanupScreens);

describe('TG-446 shipment history', () => {
  it('lists active, cancelled and completed shipments, most recent first', async () => {
    await renderScreen(Page);
    expect(visible()).toEqual(['A006', 'A003', 'A005', 'A004', 'A002', 'A001']);
    await set('status', 'cancelled');
    expect(visible()).toEqual(['A005']);
    await set('status', 'completed');
    expect(visible()).toEqual(['A006']);
  });

  it('intersects all filters using both ends of a Cuban day during the extended summer time', async () => {
    await renderScreen(Page);
    await typeInto(getField(t('from')), '2026-12-02');
    await typeInto(getField(t('to')), '2026-12-02');
    expect(visible()).toEqual(['A003', 'A005', 'A004', 'A002']);
    await set('employee', 'e1');
    expect(visible()).toEqual(['A005', 'A004', 'A002']);
    await set('branch', 'n');
    expect(visible()).toEqual(['A005', 'A002']);
    await set('status', 'active');
    expect(visible()).toEqual(['A002']);
    await set('employee', 'e2');
    await set('branch', 's');
    expect(visible()).toEqual([]);
    expect(screenText()).toContain(t('no_matches'));
    await click(t('clear'));
    expect(visible()).toHaveLength(6);
    expect(getField(t('from')).value).toBe('');
    expect(select('branch').value).toBe('');
  });

  it('marks the end date when the interval is inverted', async () => {
    await renderScreen(Page);
    await typeInto(getField(t('to')), '2026-12-01');
    expect(visible()).toEqual(['A001']);
    await typeInto(getField(t('from')), '2026-12-02');
    expect(visible()).toEqual([]);
    expect(getField(t('to')).getAttribute('aria-invalid')).toBe('true');
    expect(screenText()).toContain(t('inverted'));
  });

  it.each(['Switch operator', 'Switch shop'])('drops choices on %s and rejects old data on return', async action => {
    await renderScreen(Page);
    await set('branch', 's');
    await click(action);
    expect(screenText()).not.toContain(one.name);
    expect(visible()).toEqual([]);
    await click('Return');
    expect(screenText()).not.toContain(south.name);
    expect(visible()).toEqual([]);
    await click('fresh');
    expect(visible()).toHaveLength(6);
    expect(select('branch').value).toBe('');
  });

  it.each(['empty', 'loading', 'failed', 'mixed', 'undated'])('removes rows and choices for %s', async mode => {
    await renderScreen(Page);
    await click(mode);
    expect(screenText()).not.toContain(two.name);
    expect(visible()).toEqual([]);
    expect(document.querySelector('select')).toBeNull();
    expect(screenText()).toContain(t(mode === 'mixed' || mode === 'undated' ? 'failed' : mode));
  });

  it('keeps raw coordinates out of branch options and rows', async () => {
    await renderScreen(Page);
    await click('point');
    expect(screenText()).not.toContain('-74.50000');
    expect(screenText()).toContain(tr('location.no_address', { ns: 'common' }));
  });
});
