// TG-15 section 3. Exercise the real segment queries and CSV writer, stopping at the browser download.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  flush, getButton, getByText, getSelect, isDisabled, press, queryAllByText, renderScreen, screenText, selectOption, waitFor,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import Segments from '@/app/segments/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { deferred } from './pagingFixture';

const counts = { never_rode: 1, missed_ride: 2, lapsed: 3, new_users: 4, power_users: 5, inactive: 6 };
const users = '/rest/v1/rpc/admin_segment_users';
const label = (key: string, opts = {}) => tr(key, { ns: 'admin', ...opts });
const provinceSelect = () => getSelect(label('campaigns.field_province'));
const exportButton = (n: number) => getButton(label('segments.export_all', { n }));
const open = () => renderScreen(() => <AdminToastProvider><Segments /></AdminToastProvider>);

function card(segment: string) {
  const group = getByText(label(`segments.desc_${segment}`)).parentElement!;
  const button = group.querySelector('button')!;
  expect(group.textContent).toContain(label(`segments.type_${segment}`));
  expect(button.textContent).toBe(label('segments.view_users'));
  return { group, button };
}

function passenger(n: number, total = 1) {
  return {
    id: `person-${n}`, full_name: `Viajero ${n}`, phone: null, email: null, rides_count: 0,
    last_ride_at: null, last_pickup_province: 'CU-03', marketing_opt_in: null, total_count: total,
  };
}

type Query = { p_segment: string; p_province?: string; p_limit: number; p_offset: number };
let backend: FakeSupabase;
const queries = () => backend.requests.filter(r => r.path === users).map(r => r.body as Query);

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/rpc/admin_segment_counts', () => json(counts));
});

describe('passenger segments', () => {
  it('limits confirmed email width without losing the full address or adding an empty tab stop', async () => {
    const email = `${'w'.repeat(60)}@${'m'.repeat(40)}.example.org`;
    backend.onPath(users, () => json([{ ...passenger(1, 2), email }, passenger(2, 2)]));
    await open();
    await press(card('never_rode').button);

    const [first, second] = document.querySelectorAll('tbody tr');
    const cell = first!.querySelectorAll('td')[2]!;
    const empty = second!.querySelectorAll('td')[2]!;
    expect(cell.title).toBe(email);
    expect(cell.querySelector<HTMLElement>('.truncate')!.style.maxWidth).toBe('14rem');
    const address = cell.querySelector<HTMLElement>('[tabindex="0"]')!;
    address.focus();
    expect(document.activeElement).toBe(address);
    expect(address.textContent).toBe(email);
    expect(empty.textContent).toBe('—');
    expect(empty.querySelector('[tabindex]')).toBeNull();
    expect(queryAllByText(email).some(el => el.closest('li'))).toBe(true);
  });

  it.each(Object.entries(counts))('%s uses its own count and drops the province filter', async (segment, count) => {
    backend.onPath(users, req => (req.body as Query).p_segment === 'by_province'
      ? json([passenger(99)]) : json(Array.from({ length: count }, (_, i) => passenger(i, count))));
    await open();
    await selectOption(provinceSelect(), 'CU-03');
    const { button, group } = card(segment);
    expect(queryAllByText(String(count)).some(node => group.contains(node))).toBe(true);
    await press(button);
    expect(queries()).toEqual([
      { p_segment: 'by_province', p_province: 'CU-03', p_limit: 1, p_offset: 0 },
      { p_segment: segment, p_limit: 20, p_offset: 0 },
    ]);
    expect(getByText('Viajero 0')).toBeDefined();
    expect(isDisabled(exportButton(count))).toBe(false);
  });

  it('keeps the latest province count when the first preview response arrives last', async () => {
    const first = deferred();
    backend.onPath(users, req => (req.body as Query).p_province === 'CU-03'
      ? first.promise : json([{ ...passenger(2, 27), last_pickup_province: 'CU-04' }]));
    await open();
    await selectOption(provinceSelect(), 'CU-03');
    await selectOption(provinceSelect(), 'CU-04');
    expect(card('by_province').group.contains(getByText('27'))).toBe(true);
    first.release(json([passenger(1, 41)]));
    await flush();
    expect(card('by_province').group.contains(getByText('27'))).toBe(true);
    expect(queries().map(q => q.p_province)).toEqual(['CU-03', 'CU-04']);
  });

  it('offers the 16 provinces and the people without a request, and names the last pickup of each one', async () => {
    backend.onPath(users, () => json([
      { ...passenger(1, 2), last_pickup_province: 'CU-99' }, { ...passenger(2, 2), last_pickup_province: 'unknown' },
    ]));
    await open();
    const offered = Array.from(provinceSelect().options, (o) => [o.value, o.textContent]);
    expect(offered).toHaveLength(18);
    expect(offered).toContainEqual(['CU-03', 'La Habana']);
    expect(offered).toContainEqual(['CU-99', 'Isla de la Juventud']);
    expect(offered.at(-1)).toEqual(['unknown', 'Desconocida (sin pedidos)']);
    await selectOption(provinceSelect(), 'unknown');
    await press(card('by_province').button);
    expect(queries().at(-1)).toEqual({ p_segment: 'by_province', p_limit: 20, p_offset: 0, p_province: 'unknown' });
    const cells = Array.from(document.querySelectorAll('tbody tr'), (tr) => tr.lastElementChild!.textContent);
    expect(cells).toEqual(['Isla de la Juventud', 'Desconocida (sin pedidos)']);
    expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/cities'))).toBe(false);
  });

  const provinceTotal = () => card('by_province').group.querySelector('[data-tabular]')?.textContent;

  it('keeps the latest total after selecting A, B and then A again', async () => {
    const first = deferred();
    let preview = 0;
    backend.onPath(users, () => ++preview === 1 ? first.promise : json([passenger(2, preview * 10)]));
    await open();
    await selectOption(provinceSelect(), 'CU-03');
    await selectOption(provinceSelect(), 'CU-04');
    expect(provinceTotal()).toBe('20');
    await selectOption(provinceSelect(), 'CU-03');
    expect(provinceTotal()).toBe('30');
    first.release(json([passenger(1, 41)]));
    await flush();
    expect(provinceTotal()).toBe('30');
  });

  it('keeps the opened province list and its total when an earlier preview arrives late', async () => {
    const preview = deferred();
    backend.onPath(users, req => (req.body as Query).p_limit === 1
      ? preview.promise : json([passenger(2, 2), passenger(3, 2)]));
    await open();
    await selectOption(provinceSelect(), 'CU-03');
    await press(card('by_province').button);
    expect(provinceTotal()).toBe('2');
    preview.release(json([passenger(1, 41)]));
    await flush();
    expect(getByText('Viajero 2')).toBeDefined();
    expect(isDisabled(exportButton(2))).toBe(false);
    expect(provinceTotal()).toBe('2');
  });

  it('recovers after a failed preview without cancelling an unrelated list', async () => {
    const list = deferred();
    backend.onPath(users, req => {
      const { p_segment, p_province } = req.body as Query;
      if (p_segment === 'never_rode') return list.promise;
      return p_province === 'CU-03' ? json({}, { status: 400 }) : json([passenger(1, 19)]);
    });
    await open();
    await press(card('never_rode').button);
    await selectOption(provinceSelect(), 'CU-03');
    expect(provinceTotal()).toBe('—');
    await selectOption(provinceSelect(), 'CU-04');
    expect(provinceTotal()).toBe('19');
    list.release(json([passenger(8)]));
    await flush();
    expect(getByText('Viajero 8')).toBeDefined();
    expect(isDisabled(exportButton(1))).toBe(false);
    expect(provinceTotal()).toBe('19');
  });

  it('keeps a province preview if the opened list was abandoned before it returned', async () => {
    const preview = deferred();
    const abandoned = deferred();
    backend.onPath(users, req => {
      const { p_segment, p_limit } = req.body as Query;
      if (p_segment !== 'by_province') return json([passenger(6)]);
      return p_limit === 1 ? preview.promise : abandoned.promise;
    });
    await open();
    await selectOption(provinceSelect(), 'CU-03');
    await press(card('by_province').button);
    await press(card('never_rode').button);
    preview.release(json([passenger(1, 24)]));
    abandoned.release(json([passenger(2, 31)]));
    await flush();
    expect(getByText('Viajero 6')).toBeDefined();
    expect(provinceTotal()).toBe('24');
  });

  it('ignores an older province list after switching to another group', async () => {
    const first = deferred();
    backend.onPath(users, req => {
      const { p_segment, p_limit } = req.body as Query;
      if (p_segment !== 'by_province') return json([passenger(2)]);
      return p_limit === 1 ? json([passenger(1)]) : first.promise;
    });
    await open();
    await selectOption(provinceSelect(), 'CU-03');
    await press(card('by_province').button);
    await press(card('never_rode').button);
    expect(getByText('Viajero 2')).toBeDefined();
    first.release(json([passenger(1, 40)]));
    await flush();
    expect(screenText()).not.toContain('Viajero 1');
    expect(isDisabled(exportButton(1))).toBe(false);
  });

  it('clearing a province drops its pending page and leaves no exportable rows', async () => {
    const pending = deferred();
    backend.onPath(users, req => (req.body as Query).p_province === 'CU-04'
      ? pending.promise : json([passenger(1)]));
    await open();
    expect(isDisabled(card('by_province').button)).toBe(true);
    await selectOption(provinceSelect(), 'CU-03');
    await press(card('by_province').button);
    expect(isDisabled(exportButton(1))).toBe(false);
    await selectOption(provinceSelect(), 'CU-04');
    expect(isDisabled(exportButton(1))).toBe(true);
    await selectOption(provinceSelect(), '');
    pending.release(json([{ ...passenger(2), last_pickup_province: 'CU-04' }]));
    await flush();
    // No province chosen is not a segment without people.
    expect(screenText()).toContain(label('segments.pick_province_title'));
    expect(screenText()).not.toContain(label('segments.empty_title'));
    expect(screenText()).not.toContain('Viajero');
    expect(isDisabled(card('by_province').button)).toBe(true);
    expect(isDisabled(exportButton(0))).toBe(true);
  });

  it('shows the segment refusal and lets the user retry without exporting stale rows', async () => {
    backend.onPath(users, () => json([passenger(1)]));
    await open();
    await press(card('never_rode').button);
    expect(isDisabled(exportButton(1))).toBe(false);
    const message = 'No tienes acceso a este segmento.';
    backend.onPath(users, () => json({ code: '42501', details: 'segments_forbidden', message }, { status: 403 }));
    await press(card('lapsed').button);
    expect(screenText()).toContain(message);
    expect(screenText()).not.toContain('Viajero 1');
    expect(isDisabled(exportButton(0))).toBe(true);
    backend.onPath(users, () => json([passenger(2)]));
    await press(getButton(label('common.retry')));
    expect(queries().at(-1)).toEqual({ p_segment: 'lapsed', p_limit: 20, p_offset: 0 });
    expect(screenText()).not.toContain(message);
    expect(getByText('Viajero 2')).toBeDefined();
    expect(isDisabled(exportButton(1))).toBe(false);
  });
});

// Keep the actual downloaded bytes in memory. FileReader also works on jsdom Blob versions without text().
function csvLines(blob: Blob): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => {
      const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(reader.result as ArrayBuffer);
      resolve(text.split('\n'));
    };
    reader.readAsArrayBuffer(blob);
  });
}

describe('segment CSV download', () => {
  const files: Blob[] = [];
  const clicked: string[] = [];
  const revoke = vi.fn();

  beforeEach(() => {
    files.length = clicked.length = 0;
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL(blob: Blob) {
        files.push(blob);
        return 'blob:synthetic-download';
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
  });

  it('exports all pages of the selected province from page two with the seven requested columns', async () => {
    const rows = Array.from({ length: 1001 }, (_, i) => passenger(i + 1, 1001));
    Object.assign(rows[0]!, {
      full_name: 'Prueba, "Ámbar"', phone: '+5300000000', email: 'test@example.com',
      rides_count: 4, last_ride_at: '2026-01-10T14:00:00Z', marketing_opt_in: true,
    });
    Object.assign(rows[1]!, { full_name: '@Ejemplo', marketing_opt_in: false });
    Object.assign(rows[1000]!, { last_pickup_province: 'unknown' });
    backend.onPath(users, req => {
      const { p_offset, p_limit } = req.body as Query;
      return json(rows.slice(p_offset, p_offset + p_limit));
    });
    await open();
    await selectOption(provinceSelect(), 'CU-03');
    await press(card('by_province').button);
    await press(getButton(label('pagination.next_page')));
    expect(getByText('Viajero 21')).toBeDefined();
    expect(screenText()).not.toContain('Ámbar');
    await press(exportButton(1001));
    expect(queries()).toEqual([[1, 0], [20, 0], [20, 20], [1000, 0], [1000, 1000]].map(([limit, offset]) => ({
      p_segment: 'by_province', p_province: 'CU-03', p_limit: limit, p_offset: offset,
    })));
    expect(screenText()).toContain(label('segments.export_done', { n: 1001 }));
    expect(clicked).toEqual([expect.stringMatching(/^segment_by_province-\d{4}-\d{2}-\d{2}\.csv$/)]);
    expect(revoke).toHaveBeenCalledWith('blob:synthetic-download');
    expect(files).toHaveLength(1);
    expect(files[0]!.type).toBe('text/csv;charset=utf-8');
    const lines = await csvLines(files[0]!);
    expect(lines).toHaveLength(1002);
    const headers = ['name', 'email', 'phone', 'rides', 'last_ride', 'province', 'marketing'];
    expect(lines[0]).toBe('\uFEFF' + headers.map(key => label(`segments.csv_${key}`)).join(','));
    expect(lines[1]).toBe('"Prueba, ""Ámbar""",test@example.com,+5300000000,4,2026-01-10,La Habana,Sí');
    expect(lines[2]).toBe("'@Ejemplo,,,0,,La Habana,No");
    expect(lines.at(-1)).toBe('Viajero 1001,,,0,,Desconocida (sin pedidos),Sin respuesta');
    expect(lines.join('\n')).not.toContain('person-');
  });

  it('blocks duplicate downloads, discards a partial export and retries from the start', async () => {
    const last = deferred();
    const rows = Array.from({ length: 1001 }, (_, i) => passenger(i + 1, 1001));
    let retry = false;
    backend.onPath(users, req => {
      const { p_offset, p_limit } = req.body as Query;
      if (p_offset === 1000 && !retry) return last.promise;
      return json(rows.slice(p_offset, p_offset + p_limit));
    });
    await open();
    await press(card('missed_ride').button);
    await press(exportButton(1001));
    const busy = getButton(label('segments.exporting'));
    expect(isDisabled(busy)).toBe(true);
    await press(busy);
    const message = 'No se pudo leer la última página.';
    last.release(json({ message }, { status: 400 }));
    await waitFor(() => expect(screenText()).toContain(label('segments.export_error', { message })));
    expect(clicked).toEqual([]);
    expect(files).toEqual([]);
    expect(screenText()).not.toContain(label('segments.export_done', { n: 1000 }));
    retry = true;
    await press(exportButton(1001));
    expect(queries().filter(q => q.p_limit === 1000)).toEqual([0, 1000, 0, 1000].map(offset => ({
      p_segment: 'missed_ride', p_limit: 1000, p_offset: offset,
    })));
    expect(clicked).toHaveLength(1);
    expect((await csvLines(files[0]!)).at(-1)).toContain('Viajero 1001');
  });
});
