import { expect, it } from 'vitest';
import { flush, getButton, getByText, press, renderScreen } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import Moto from '@/app/moto-deportiva/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { deferred } from './pagingFixture';

function reply(days: number, failed = false) {
  if (failed) return json({ message: 'Unavailable' }, { status: 400 });
  return json({
    days, subscribers_now: 0, subscribers_new: 0, notices_sent: 0, people_notified: 0,
    requests: days * 2, completed: days, canceled: days, switched_to_moto: 1,
    revenue_cup: days * 500, first_ride_people: 2, pilot_hours_online: Math.min(days, 30),
  });
}

it.each([
  ['ordered', false, false], ['ordered', true, false], ['late', false, false],
  ['late', true, false], ['late', false, true],
] as const)('%s replies with 7-day error %s and 90-day error %s', async (order, err7, err90) => {
  const backend = installFakeSupabase();
  const path = '/rest/v1/rpc/admin_moto_deportiva_';
  backend.onPath(path + 'overview', () => json({
    active: false, status: 'off', visible: true, waitlist_count: 0, last_notice_at: null, pilots: [],
  }));
  backend.onPath(path + 'subscribers', () => json({ subscribers: [] }));
  const seven = deferred(), ninety = deferred();
  backend.onPath(path + 'metrics', req => {
    const days = (req.body as { p_days: number }).p_days;
    if (days === 7) return seven.promise;
    if (days === 90) return ninety.promise;
    return reply(30);
  });
  await renderScreen(() => <AdminToastProvider><Moto /></AdminToastProvider>);
  await press(getButton('7 días'));
  await press(getButton('90 días'));
  expect(backend.requests.filter(r => r.path === path + 'metrics').map(r => r.body))
    .toEqual([{ p_days: 30 }, { p_days: 7 }, { p_days: 90 }]);
  const read = () => {
    expect(getButton('90 días').getAttribute('aria-pressed')).toBe('true');
    const section = getByText('Métricas').closest('section')!;
    return Array.from(section.querySelectorAll('p')).find(p => p.textContent === 'Pedidos')
      ?.nextElementSibling?.textContent ?? 'unavailable';
  };
  if (order === 'ordered') {
    seven.release(reply(7, err7));
    await flush();
  }
  ninety.release(reply(90, err90));
  await flush();
  const expected = err90 ? 'unavailable' : '180';
  expect(read()).toBe(expected);
  if (order === 'late') {
    seven.release(reply(7, err7));
    await flush();
  }
  expect(read()).toBe(expected);
});

it.each(['ordered', 'pending', 'same-success', 'same-error', 'current-error'] as const)(
  'keeps requests with the current selection: %s', async mode => {
    const backend = installFakeSupabase();
    const path = '/rest/v1/rpc/admin_moto_deportiva_';
    backend.onPath(path + 'overview', () => json({
      active: false, status: 'off', visible: true, waitlist_count: 0, last_notice_at: null, pilots: [],
    }));
    backend.onPath(path + 'subscribers', () => json({ subscribers: [] }));
    const first = deferred(), middle = deferred(), last = deferred();
    const queue = [first, middle, last];
    backend.onPath(path + 'metrics', () => queue.shift()!.promise);
    await renderScreen(() => <AdminToastProvider><Moto /></AdminToastProvider>);
    const read = () => Array.from(getByText('Métricas').closest('section')!.querySelectorAll('p'))
      .find(p => p.textContent === 'Pedidos')?.nextElementSibling?.textContent;
    const initial = async () => {
      first.release(mode === 'same-error' ? reply(30, true)
        : json({ ...await reply(30).json(), requests: 58 }));
      await flush();
    };
    if (mode === 'ordered' || mode === 'pending') await initial();
    await press(getButton('7 días'));
    if (mode === 'pending') expect.soft(read()).toBeUndefined();
    middle.release(reply(7));
    await flush();
    expect(read()).toBe('14');
    await press(getButton('30 días'));
    if (mode === 'pending') expect.soft(read()).toBeUndefined();
    last.release(reply(30, mode === 'current-error'));
    await flush();
    const expected = mode === 'current-error' ? undefined : '60';
    expect(read()).toBe(expected);
    if (mode !== 'ordered' && mode !== 'pending') await initial();
    expect(getButton('30 días').getAttribute('aria-pressed')).toBe('true');
    expect(backend.requests.filter(r => r.path === path + 'metrics').map(r => r.body))
      .toEqual([{ p_days: 30 }, { p_days: 7 }, { p_days: 30 }]);
    expect(read()).toBe(expected);
  },
);
