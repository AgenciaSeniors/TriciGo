// TG-15 section 4. Exercise the shared directory with a synthetic operator and read-only HTTP.
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  advance, flush, getButton, getField, getSelect, isDisabled, press, queryAllButtons,
  renderScreen, screenText, selectOption, typeInto,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import Drivers from '@/app/drivers/page';
import { countResponse, deferred, params, serve } from './pagingFixture';

const panel = vi.hoisted(() => ({ role: 'operator' }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));

const now = Date.parse('2026-12-18T12:00:00Z');
const ago = (days: number, extraMs = 0) => new Date(now - days * 86_400_000 - extraMs).toISOString();
const path = '/rest/v1/panel_driver_profiles';
const label = (key: string) => tr(key, { ns: 'admin' });
const select = (key: string) => getSelect(label(`drivers.filter_${key}_aria`));
const search = () => getField(label('filters.search_driver_placeholder'));
const directory = [
  { id: 'north', province: 'la_habana', rating_avg: 4.5, created_at: ago(7), last_heartbeat_at: ago(7) },
  { id: 'south', province: 'la_habana', rating_avg: 3.5, created_at: ago(7, 1), last_heartbeat_at: ago(7, 1) },
  { id: 'east', province: 'matanzas', rating_avg: 4, created_at: ago(30), last_heartbeat_at: ago(1) },
  { id: 'west', province: 'matanzas', rating_avg: 5, created_at: ago(30, 1), last_heartbeat_at: ago(15) },
].map((driver, i) => ({
  ...driver, full_name: 'Sample ' + driver.id, status: i === 0 ? 'under_review' : 'approved',
  is_online: false, vehicle_type: i % 2 ? 'auto' : 'moto', plate_number: 'TEST-' + i,
  // Deliberately disagree with the obsolete total.
  total_rides_completed: i % 2, total_rides: 1 - (i % 2),
}));
let backend: FakeSupabase;

function readDirectory() {
  return serve(backend, 'panel_driver_profiles', directory, (req, rows) => {
    // The shared fixture handles equality and date ranges. Add the positive-trip predicate.
    if (params(req).get('total_rides_completed') !== 'gt.0') return;
    const matches = rows.filter(row => Number(row.total_rides_completed) > 0);
    return req.method === 'HEAD' ? countResponse(matches.length) : json(matches);
  });
}

function expectDrivers(...ids: string[]) {
  const links = Array.from(document.querySelectorAll('tbody a'), a => a.getAttribute('href'));
  expect(links).toEqual(ids.map(id => '/drivers/' + id));
  for (const id of ids) expect(screenText()).toContain('Sample ' + id);
}

beforeEach(() => {
  panel.role = 'operator';
  vi.useFakeTimers({ now });
  backend = installFakeSupabase();
});

afterEach(() => {
  vi.useRealTimers();
  for (const req of backend.requests) {
    expect(['GET', 'HEAD']).toContain(req.method);
    // TG-143: the one probe of whether 00777 is applied (a column read with limit=0, no rows).
    if (req.path.split('?')[0] === '/rest/v1/panel_rides') {
      expect(params(req).get('select')).toBe('customer_is_test');
      expect(params(req).get('limit')).toBe('0');
      continue;
    }
    expect(req.path.split('?')[0]).toBe(path);
  }
});

describe('driver directory filters', () => {
  it.each([
    ['connection', 'active_7d', ['north', 'east']],
    ['connection', 'inactive_7d', ['south', 'west']],
    ['registered', 'last_7d', ['north']],
    ['registered', 'last_30d', ['north', 'south', 'east']],
    ['trips', 'none', ['north', 'east']],
    ['trips', 'some', ['south', 'west']],
  ] as const)('applies %s = %s to the displayed drivers', async (key, value, ids) => {
    readDirectory();
    await renderScreen(Drivers);
    await selectOption(select(key), value);
    expectDrivers(...ids);
    expect(screenText()).toContain(`1 a ${ids.length} de ${ids.length}`);
  });

  it('uses the same province, vehicle, rating and activity for the rows and all three counts', async () => {
    const api = readDirectory();
    await renderScreen(Drivers);
    await selectOption(select('province'), 'la_habana');
    await selectOption(document.querySelector('option[value="moto"]')!.closest('select')!, 'moto');
    const rating = document.querySelector('option[value="4.0"]')!.closest('select')!;
    await selectOption(rating, '4.0');
    expect(rating.value).toBe('4.0');
    const start = api.calls.length;
    await selectOption(select('connection'), 'active_7d');
    expectDrivers('north');
    const calls = api.calls.slice(start);
    expect(calls.filter(req => req.method === 'GET')).toHaveLength(1);
    expect(calls.filter(req => req.method === 'HEAD')).toHaveLength(3);
    for (const req of calls) {
      const query = params(req);
      expect(query.get('province')).toBe('eq.la_habana');
      expect(query.get('vehicle_type')).toBe('eq.moto');
      expect(query.get('rating_avg')).toBe('gte.4');
      expect(query.getAll('last_heartbeat_at')).toContain('gte.' + ago(7));
    }
    await press(getButton(label('filters.clear_all')));
    expectDrivers('north', 'south', 'east', 'west');
    expect(rating.value).toBe('');
    expect(select('province').value).toBe('');
    expect(queryAllButtons(label('filters.clear_all'))).toHaveLength(0);
  });

  it('clears every control without restoring a search that was still being typed', async () => {
    const api = readDirectory();
    await renderScreen(Drivers);
    await selectOption(select('registered'), 'last_30d');
    await selectOption(select('trips'), 'some');
    await typeInto(search(), 'Sample');
    await advance(150);
    await press(getButton(label('filters.clear_all')));
    await advance(350);
    expect(search().value).toBe('');
    expect(select('registered').value).toBe('');
    expect(select('trips').value).toBe('');
    expect(api.calls.some(req => params(req).has('or'))).toBe(false);
    expectDrivers('north', 'south', 'east', 'west');
  });
});

describe('independent driver directory reads', () => {
  it('keeps a failed pending count unavailable without losing online zero or the directory', async () => {
    serve(backend, 'panel_driver_profiles', directory, req =>
      req.method === 'HEAD' && params(req).has('status') ? new Response(null, { status: 403 }) : undefined);
    await renderScreen(Drivers);
    expectDrivers('north', 'south', 'east', 'west');
    expect(screenText()).toContain(label('pagination.total_unavailable') + ' ' + label('drivers.pending_label'));
    expect(screenText()).toContain('0 ' + label('drivers.online_label'));
    expect(document.querySelector('[role=alert]')).toBeNull();
  });

  it('retries the selected province after a row failure and clears the alert', async () => {
    readDirectory();
    await renderScreen(Drivers);
    serve(backend, 'panel_driver_profiles', directory, req =>
      req.method === 'GET' ? json({ message: 'List unavailable' }, { status: 400 }) : undefined);
    await selectOption(select('province'), 'matanzas');
    expect(document.querySelector('[role=alert]')).not.toBeNull();
    expect(isDisabled(getButton(label('common.export_csv')))).toBe(true);
    const api = readDirectory();
    await press(getButton(label('common.retry')));
    expect(api.lastPage().get('province')).toBe('eq.matanzas');
    expectDrivers('east', 'west');
    expect(document.querySelector('[role=alert]')).toBeNull();
  });

  it.each(['success', 'failure'])('ignores a late province counter %s', async result => {
    const slow = deferred();
    let started = false;
    serve(backend, 'panel_driver_profiles', directory, req => {
      if (req.method === 'HEAD' && params(req).get('province') === 'eq.la_habana' && params(req).has('status')) {
        started = true;
        return slow.promise;
      }
    });
    await renderScreen(Drivers);
    await selectOption(select('province'), 'la_habana');
    expect(started).toBe(true);
    await selectOption(select('province'), 'matanzas');
    expectDrivers('east', 'west');
    expect(screenText()).toContain('0 ' + label('drivers.pending_label'));
    slow.release(result === 'success' ? countResponse(1) : new Response(null, { status: 403 }));
    await flush();
    expect(screenText()).toContain('0 ' + label('drivers.pending_label'));
    expectDrivers('east', 'west');
  });
});

// TG-216: a failed row read must never look like an empty directory.
describe('failed driver list read with successful counts', () => {
  const emptyTexts = () => [label('drivers.no_drivers'), label('pagination.empty')];
  const table = () => document.querySelector('tbody')!;
  const banner = () => document.querySelector('[role=alert]');
  const loadError = () => label('drivers.load_error');

  function failRows() {
    // One pending driver, none online, one in total: only the row read fails.
    backend.onPath(path, req => req.method === 'HEAD'
      ? countResponse(params(req).has('is_online') ? 0 : 1)
      : json({ message: 'List unavailable' }, { status: 400 }));
  }

  it.each(['operator', 'marketing', 'admin', 'super_admin'])('shows the error, not the empty state, for %s', async role => {
    panel.role = role;
    failRows();
    await renderScreen(Drivers);
    expect(banner()).not.toBeNull();
    expect(screenText()).toContain('1 ' + label('drivers.pending_label'));
    expect(screenText()).toContain(label('pagination.total_unavailable') + ' ' + label('drivers.in_page'));
    for (const text of emptyTexts()) expect(screenText()).not.toContain(text);
    expect(table().textContent).toContain(loadError());
    expect(document.body.textContent!.split(loadError()).length - 1).toBe(2); // table and compact cards
    expect(queryAllButtons(label('common.retry'))).toHaveLength(1);
  });

  it('keeps the failure and offers retry in the list after the alert is dismissed', async () => {
    failRows();
    await renderScreen(Drivers);
    await press(getButton(label('common.dismiss_error')));
    expect(banner()).toBeNull();
    for (const text of emptyTexts()) expect(screenText()).not.toContain(text);
    expect(table().textContent).toContain(loadError());
    const retries = queryAllButtons(label('common.retry'));
    expect(retries.length).toBeGreaterThan(0);
    readDirectory();
    await press(retries[0]!);
    expectDrivers('north', 'south', 'east', 'west');
    expect(screenText()).not.toContain(loadError());
  });

  it('recovers after retry and shows the driver', async () => {
    failRows();
    await renderScreen(Drivers);
    readDirectory();
    await press(getButton(label('common.retry')));
    expect(banner()).toBeNull();
    expectDrivers('north', 'south', 'east', 'west');
    expect(screenText()).not.toContain(loadError());
  });

  it.each(['operator', 'marketing', 'admin', 'super_admin'])('still shows the empty state after a successful empty read for %s', async role => {
    panel.role = role;
    backend.onPath(path, req => req.method === 'HEAD' ? countResponse(0) : json([]));
    await renderScreen(Drivers);
    expect(banner()).toBeNull();
    for (const text of emptyTexts()) expect(screenText()).toContain(text);
    expect(screenText()).not.toContain(loadError());
  });
});
