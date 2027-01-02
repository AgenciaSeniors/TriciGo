// TG-15 section 3. Exercise the page, services and CSV writer up to the intercepted click.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  flush, getButton, getByText, isDisabled, press, queryAllButtons, renderScreen, screenText,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import CodePerformancePage from '@/app/code-performance/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { at, deferred } from './pagingFixture';

const stats = '/rest/v1/rpc/admin_signup_code_stats';
const label = (key: string, opts = {}) => tr('code_performance.' + key, { ns: 'admin', ...opts });
// The adjacent tabs and two CSV headings use Spanish defaults on this page.
const tab = (name: string) => press(getByText(name).closest('button')!);
const download = () => getButton(label('export_csv'));
const rows = [
  // Older RPCs omit the promotion and bonus columns.
  {
    code: 'QA-B', label: 'Muestra B', channel: 'bolsas', audience: 'pasajeros', is_active: false, created_at: at,
    signups: '9', rider_signups: '9', driver_signups: '0', drivers_approved: '0',
    riders_with_ride: '4', drivers_with_ride: '0',
  },
  {
    code: 'QA-A', label: 'Prueba, "Ámbar"', channel: 'grupos', audience: 'ambos', is_active: true, created_at: at,
    signups: '12', rider_signups: '7', driver_signups: '5', drivers_approved: '4',
    riders_with_ride: '3', drivers_with_ride: '2', promotion_id: 'internal', promotion_code: 'QA-LINK',
    promo_rides: '1', driver_bonus_cup: '25', drivers_bonus_paid: '2', driver_bonus_paid_cup: '50',
  },
];

let backend: FakeSupabase;
const open = async () => {
  await renderScreen(() => <AdminToastProvider><CodePerformancePage /></AdminToastProvider>);
  await tab(label('tab_acquisition'));
};

function totals() {
  const group = getByText(label('kpi_signups')).closest('.admin-card')!.parentElement!;
  return Array.from(group.querySelectorAll('[data-tabular]'), node => node.textContent);
}

function tableCodes() {
  return Array.from(document.querySelectorAll('tbody tr'), row => row.querySelector('td')?.textContent);
}

function readCsv(blob: Blob): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).split('\n'));
    reader.readAsText(blob);
  });
}

describe('acquisition code statistics', () => {
  const files: Blob[] = [];
  const clicked: string[] = [];
  const revoke = vi.fn();

  beforeEach(() => {
    backend = installFakeSupabase();
    for (const table of ['promotions', 'panel_rides', 'referrals']) {
      backend.onPath('/rest/v1/' + table, () => json([]));
    }
    backend.onPath(stats, () => json(rows));
    files.length = clicked.length = 0;
    revoke.mockClear();
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL(blob: Blob) {
        files.push(blob);
        return 'blob:synthetic-codes';
      }
      static revokeObjectURL = revoke;
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this.download);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    for (const request of backend.requests) {
      if (request.path === stats) expect(request.method).toBe('POST');
      else {
        expect(request.method).toBe('GET');
        expect(request.path).toMatch(/^\/rest\/v1\/(promotions|panel_rides|referrals)(\?|$)/);
      }
    }
  });

  it('adds both first-ride counts and exports all 18 columns in the visible numeric sort order', async () => {
    await open();
    expect(totals()).toEqual(['21', '16', '5', '9']);
    expect(screenText()).toContain(label('first_rides_split', { riders: 7, drivers: 2 }));
    expect(screenText()).toContain(label('kpi_drivers_approved_hint', { n: 4 }));
    expect(tableCodes()).toEqual(['QA-A', 'QA-B']);
    const reads = backend.requests.length;
    await press(download());
    const headers = [
      'col_code', 'col_label', 'col_channel', 'col_audience', 'col_signups', 'col_rider_signups',
      'col_driver_signups', 'col_drivers_approved', 'csv_riders_with_ride', 'csv_drivers_with_ride',
      'col_first_rides',
    ].map(key => label(key)).concat('Promoción', 'Usaron el descuento', [
      'csv_driver_bonus_cup', 'csv_drivers_bonus_paid',
      'csv_driver_bonus_paid_cup', 'col_active', 'col_created',
    ].map(key => label(key))).join(',');
    const linked = [
      'QA-A', '"Prueba, ""Ámbar"""', label('channel_grupos'), label('audience_ambos'),
      12, 7, 5, 4, 3, 2, 5, 'QA-LINK', 1, 25, 2, 50, label('yes'), at,
    ].join(',');
    const legacy = [
      'QA-B', 'Muestra B', label('channel_bolsas'), label('audience_pasajeros'),
      9, 9, 0, 0, 4, 0, 4, '', 0, 0, 0, 0, label('no'), at,
    ].join(',');
    expect(clicked).toEqual([expect.stringMatching(/^codigos-de-origen-\d{4}-\d{2}-\d{2}\.csv$/)]);
    expect(files[0]!.type).toBe('text/csv;charset=utf-8');
    expect(await readCsv(files[0]!)).toEqual([headers, linked, legacy]);
    await press(getButton(label('col_first_rides')));
    expect(tableCodes()).toEqual(['QA-B', 'QA-A']);
    await press(download());
    expect(await readCsv(files[1]!)).toEqual([headers, legacy, linked]);
    expect(revoke).toHaveBeenCalledTimes(2);
    expect(backend.requests).toHaveLength(reads);
  });

  it('preserves the linked code in the CSV when the promotion lookup fails', async () => {
    backend.onPath('/rest/v1/promotions', () => json({ message: 'Synthetic lookup failure' }, { status: 403 }));
    await open();
    expect(screenText()).toContain('No se pudieron cargar las promociones.');
    expect(isDisabled(download())).toBe(false);
    await press(download());
    const lines = await readCsv(files[0]!);
    expect(lines[1]).toContain(',QA-LINK,1,');
    expect(lines[1]).not.toContain('internal');
  });

  it('keeps a late statistics response out of the referral tab and reuses it on return', async () => {
    const pending = deferred();
    backend.onPath(stats, () => pending.promise);
    await open();
    expect(isDisabled(download())).toBe(true);
    expect(totals()).toEqual([]);
    await tab('Códigos de referido');
    pending.release(json(rows));
    await flush();
    expect(screenText()).toContain('Sin referidos todavía');
    expect(screenText()).not.toContain('QA-A');
    expect(queryAllButtons(label('export_csv'))).toHaveLength(0);
    await tab(label('tab_acquisition'));
    expect(tableCodes()).toEqual(['QA-A', 'QA-B']);
    expect(isDisabled(download())).toBe(false);
    expect(backend.requests.filter(req => req.path === stats)).toHaveLength(1);
  });

  it('shows zero totals and no download for a successful empty response', async () => {
    backend.onPath(stats, () => json([]));
    await open();
    expect(totals()).toEqual(['0', '0', '0', '0']);
    expect(screenText()).toContain(label('empty_acquisition_title'));
    expect(queryAllButtons(label('retry'))).toHaveLength(0);
    expect(isDisabled(download())).toBe(true);
    await press(download());
    expect(files).toHaveLength(0);
  });

  it.each([
    ['PGRST202', 'missing', 404],
    ['42501', 'generic', 403],
  ] as const)('marks totals unknown for %s and retries only the statistics read', async (code, kind, status) => {
    backend.onPath(stats, () => json({ code, message: 'Synthetic failure' }, { status }));
    await open();
    expect(totals()).toEqual(['—', '—', '—', '—']);
    expect(screenText()).toContain(label('acquisition_error_' + kind));
    expect(screenText()).not.toContain(label('empty_acquisition_title'));
    expect(isDisabled(download())).toBe(true);
    await tab('Códigos promo');
    expect(screenText()).toContain('Sin códigos promo');
    expect(screenText()).not.toContain(label('acquisition_error_title'));
    expect(queryAllButtons(label('export_csv'))).toHaveLength(0);
    await tab(label('tab_acquisition'));
    const reads = backend.requests.length;
    backend.onPath(stats, () => json(rows));
    await press(getButton(label('retry')));
    expect(backend.requests.slice(reads).map(req => req.path)).toEqual([stats]);
    expect(screenText()).not.toContain(label('acquisition_error_title'));
    expect(totals()).toEqual(['21', '16', '5', '9']);
    expect(isDisabled(download())).toBe(false);
    await press(download());
    expect(await readCsv(files[0]!)).toHaveLength(3);
  });
});
