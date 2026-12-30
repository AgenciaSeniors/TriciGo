import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
    canExport: mode !== 'readOnly',
    items: mode === 'csv' ? [
      { ...items[0], employee: { ...one, name: 'Fuera del filtro' } },
      { ...items[1], branch: { ...north, name: '20.35000, -74.50000' }, employee: { ...one, name: '=1+1' } },
      { ...items[2], branch: { ...south, name: 'Café, Sur' }, employee: { ...two, name: 'José;@SUM(A1)' } },
    ] : mode === 'empty' ? [] : mode === 'mixed' ? [...items, { ...items[0], reference: 'A007', businessId: 'z' }]
      : mode === 'undated' ? [{ ...items[0], createdAt: '2026-12-02T03:59:59' }]
      : mode === 'point' ? [{ ...items[0], branch: { ...north, name: '20.35000, -74.50000' } }] : items,
  };
  return <>
    <button onClick={() => change({ ...context, operatorId: 'other' })}>Switch operator</button>
    <button onClick={() => change({ ...context, businessId: 'other' })}>Switch shop</button>
    <button onClick={() => change({ ...context, contextId: '2' })}>Return</button>
    {['fresh', 'csv', 'readOnly', 'empty', 'mixed', 'undated', 'point', 'loading', 'failed'].map(value =>
      <button key={value} onClick={() => update(value)}>{value}</button>)}
    <ShipmentHistory context={scope} snapshot={mode === 'loading' || mode === 'failed' ? mode : result} />
  </>;
}

const downloadVisible = () => screenText().includes(t('download'));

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
    expect(downloadVisible()).toBe(false);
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
    expect(downloadVisible()).toBe(false);
  });

  it.each(['Switch operator', 'Switch shop'])('drops choices on %s and rejects old data on return', async action => {
    await renderScreen(Page);
    await set('branch', 's');
    await click(action);
    expect(downloadVisible()).toBe(false);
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
    expect(downloadVisible()).toBe(false);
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

  it('removes the export action when the snapshot becomes read-only', async () => {
    await renderScreen(Page);
    expect(downloadVisible()).toBe(true);
    await click('readOnly');
    expect(downloadVisible()).toBe(false);
    expect(visible()).toHaveLength(6);
  });

  it('downloads only the visible rows as UTF-8 with a BOM, safe cells, local dates and CRLF', async () => {
    await renderScreen(Page);
    await click('csv');
    const previous = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    const create = vi.fn((_blob: Blob) => 'blob:test');
    const revoke = vi.fn();
    const save = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    URL.createObjectURL = create;
    URL.revokeObjectURL = revoke;
    try {
      await typeInto(getField(t('from')), '2026-12-02');
      expect(create).not.toHaveBeenCalled();
      await click(t('download'));
      expect(save).toHaveBeenCalledTimes(1);
      expect(revoke).toHaveBeenCalledWith('blob:test');
      expect(document.querySelector('a[download]')).toBeNull();
      const blob = create.mock.calls[0]![0];
      expect(blob.type).toContain('text/csv');
      const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(blob);
      });
      expect(Array.from(new Uint8Array(bytes).slice(0, 3))).toEqual([239, 187, 191]);
      const fallback = tr('location.no_address', { ns: 'common' });
      expect(new TextDecoder().decode(bytes)).toBe([
        [t('reference'), t('created'), t('employee'), t('branch'), t('status')].join(','),
        `A003,2026-12-02 23:59,"José;'@SUM(A1)","Café, Sur",${t('active')}`,
        `A002,2026-12-02 00:00,'=1+1,${fallback},${t('active')}`,
        '',
      ].join('\r\n'));
    } finally {
      save.mockRestore();
      URL.createObjectURL = previous.create;
      URL.revokeObjectURL = previous.revoke;
    }
  });
});
