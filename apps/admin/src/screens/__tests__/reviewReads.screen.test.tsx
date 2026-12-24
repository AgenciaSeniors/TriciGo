// TG-15 section 8. Read paths complement moderationRoles.screen.test.tsx.
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  flush, getButton, isDisabled, press, renderScreen, screenText, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import Reviews from '@/app/reviews/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { deferred, id, params, serve } from './pagingFixture';

vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'marketing', loading: false }) }));

let backend: FakeSupabase;
beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/review_tags', () => json([]));
});

afterEach(() => {
  expect(backend.requests.filter(req => !['GET', 'HEAD'].includes(req.method))).toEqual([]);
});

function review(n: number, rating = 5, createdAt = '2026-01-10T12:00:00.000Z') {
  return {
    id: id(n), reviewer_id: 'rider', reviewee_id: 'driver', rating,
    reviewer: { is_test: false }, reviewee: { is_test: false },
    comment: 'Reseña ' + id(n), created_at: createdAt, is_visible: true,
  };
}

const open = () => renderScreen(() => <AdminToastProvider><Reviews /></AdminToastProvider>);
const next = () => getButton(/^(Página )?siguiente$/i);
const shown = (n: number) => waitFor(() => expect(screenText()).toContain('Reseña ' + id(n)));

it('stops at twenty matches, then starts a new rating on page one', async () => {
  const rows = Array.from({ length: 21 }, (_, n) =>
    review(n, n === 20 ? 1 : 5, new Date(Date.UTC(2026, 0, 10, 12, 0, 21 - n)).toISOString()));
  serve(backend, 'reviews', rows);
  await open();
  await shown(19);
  expect(screenText()).not.toContain(rows[20]!.comment);
  await press(next());
  await shown(20);
  expect(screenText()).not.toContain(rows[19]!.comment);

  await press(getButton('5 ★'));
  await shown(19);
  expect(screenText()).not.toContain(rows[20]!.comment);
  expect(isDisabled(next())).toBe(true);
});

it('uses both Havana midnights and clears only the dates', async () => {
  serve(backend, 'reviews', [
    review(1, 4, '2026-01-10T04:59:59.999Z'), review(2, 4, '2026-01-10T05:00:00.000Z'),
    review(3, 4, '2026-01-11T04:59:59.999Z'), review(4, 4, '2026-01-11T05:00:00.000Z'),
    review(5, 5),
  ]);
  await open();
  await shown(5);
  await press(getButton('4 ★'));
  await press(getButton(tr('common.filters', { ns: 'admin' })));
  const fields = document.querySelectorAll<HTMLInputElement>('input[type=date]');
  expect(fields).toHaveLength(2);
  for (const field of fields) await typeInto(field, '2026-01-10');
  await shown(2);
  await shown(3);
  for (const n of [1, 4, 5]) expect(screenText()).not.toContain('Reseña ' + id(n));

  await press(getButton(tr('reviews.clear_dates', { ns: 'admin' })));
  await shown(1);
  await shown(4);
  expect(screenText()).not.toContain('Reseña 0005');
});

it('ignores a late tag lookup after switching star filters', async () => {
  const slow = deferred();
  serve(backend, 'reviews', [review(1, 1), review(2)]);
  let lookups = 0;
  backend.onPath('/rest/v1/review_tags', () => ++lookups === 1 ? slow.promise : json([]));
  await open();
  await waitFor(() => expect(lookups).toBe(1));
  await press(getButton('1 ★'));
  await shown(1);
  slow.release(json([]));
  await flush();
  expect(screenText()).toContain('Reseña 0001');
  expect(screenText()).not.toContain('Reseña 0002');
});

it('retries a failed list with the selected rating instead of reporting no matches', async () => {
  let attempts = 0;
  serve(backend, 'reviews', [review(1, 1), review(2)], req => {
    if (params(req).get('rating') === 'eq.1' && ++attempts === 1) {
      return json({ message: 'Lectura interrumpida' }, { status: 400 });
    }
  });
  await open();
  await shown(2);
  await press(getButton('1 ★'));
  const retry = await waitFor(() => getButton(tr('common.retry', { ns: 'admin' })));
  expect(screenText()).not.toContain(tr('reviews.empty_title', { ns: 'admin' }));
  expect(screenText()).not.toContain('Reseña 0002');
  await press(retry);
  await shown(1);
  expect(screenText()).not.toContain('Reseña 0002');
  expect(attempts).toBe(2);
});

it('keeps the global average when the visible list is filtered', async () => {
  serve(backend, 'reviews', [review(1, 1), review(2, 5)]);
  await open();
  await shown(2);
  const average = tr('reviews.kpi_average', { ns: 'admin' }) + '3.0';
  await waitFor(() => expect(screenText()).toContain(average));
  await press(getButton('1 ★'));
  await shown(1);
  expect(screenText()).not.toContain('Reseña 0002');
  expect(screenText()).toContain(average);
});

it('reports zero when the server confirms an empty review collection', async () => {
  const api = serve(backend, 'reviews', []);
  await open();
  await waitFor(() => expect(screenText()).toContain(tr('reviews.empty_title', { ns: 'admin' })));
  await waitFor(() => expect(api.heads()).toHaveLength(2));
  expect(screenText()).toContain(tr('reviews.kpi_total', { ns: 'admin' }) + '0');
  expect(screenText()).toContain(tr('reviews.kpi_average', { ns: 'admin' }) + '—');
});

it.each([
  'empty', 'one-page', 'high-first', 'low-first', 'tail', 'lost-page',
  'partial-page', 'missing-total', 'missing-today', 'today-error',
] as const)('paged summary: %s', async mode => {
  const single = ['one-page', 'missing-total', 'missing-today', 'today-error'].includes(mode);
  const count = mode === 'empty' ? 0 : single ? 1000 : mode === 'tail' ? 2001 : 2000;
  const now = new Date().toISOString();
  const rows = Array.from({ length: count }, (_, n) =>
    review(n, n === 2000 ? 3 : (n < 1000) !== (mode === 'low-first') ? 5 : 1, now));
  rows.push({ ...review(3000, 1, now), reviewer: { is_test: true } });
  rows.push({ ...review(3001, 1, now), reviewee: { is_test: true } });
  const reads: number[] = [];
  let recovering = false;
  serve(backend, 'reviews', rows, (req, matches) => {
    const q = params(req);
    if (!recovering && req.method === 'HEAD') {
      const today = q.has('created_at');
      if (mode === (today ? 'missing-today' : 'missing-total')) return new Response(null);
      if (today && mode === 'today-error') return new Response(null, { status: 400 });
    }
    if (req.method !== 'GET' || !q.get('select')?.split(',').includes('rating')) return;
    const offset = Number(q.get('offset'));
    reads.push(offset);
    if (!recovering && offset === 1000 && mode === 'lost-page') return new Response(null, { status: 400 });
    const limit = Math.min(1000, Number(q.get('limit') ?? 1000));
    const size = !recovering && offset === 1000 && mode === 'partial-page' ? limit - 1 : limit;
    return json(matches.slice(offset, offset + size).map(({ id, rating }) => ({ id, rating })));
  });
  await open();
  await waitFor(() => expect(screenText()).toContain('Reseña '));
  await flush();
  const kpi = (key: string) => tr('reviews.kpi_' + key, { ns: 'admin' });
  const noTotal = mode === 'missing-total';
  const noToday = mode === 'missing-today' || mode === 'today-error';
  const broken = mode === 'lost-page' || mode === 'partial-page';
  const mean = !count || noTotal || broken ? '—' : count === 1000 ? '5.0' : '3.0';
  expect.soft(screenText()).toContain(kpi('total') + (noTotal ? '—' : count));
  expect.soft(screenText()).toContain(kpi('today') + (noToday ? '—' : count));
  expect.soft(screenText()).toContain(kpi('average') + mean);
  const expectedOffsets = Array.from({ length: Math.ceil(count / 1000) }, (_, i) => i * 1000);
  expect(reads).toEqual(noTotal ? [] : expectedOffsets);
  if (noTotal || noToday || broken) {
    recovering = true;
    reads.length = 0;
    await press(getButton(/reintentar/i));
    await waitFor(() => expect(screenText()).toContain(kpi('today') + count));
    await waitFor(() => expect(screenText()).toContain(kpi('total') + count));
    await waitFor(() => expect(screenText()).toContain(kpi('average') + (single ? '5.0' : '3.0')));
    expect(reads).toEqual(expectedOffsets);
  }
});

it.each(['invalid', 'extra', 'empty', 'total-error'])('TG206 rejects incomplete statistics: %s', async mode => {
  serve(backend, 'reviews', [review(1, 3)], req => {
    const query = params(req);
    if (req.method === 'HEAD' && !query.has('created_at') && mode === 'total-error') {
      return new Response(null, { status: 400 });
    }
    if (req.method !== 'GET' || !query.get('select')?.split(',').includes('rating')) return;
    expect(query.get('order')).toBe('id.asc');
    if (mode === 'invalid') return json([{ rating: 6 }]);
    if (mode === 'empty') return json([]);
    return json([{ rating: 5 }, { rating: 3 }]);
  });
  await open();
  await shown(1);
  await waitFor(() => getButton(/reintentar/i));
  expect(screenText()).toContain(tr('reviews.kpi_average', { ns: 'admin' }) + '—');
  expect(screenText()).toContain(tr('reviews.kpi_total', { ns: 'admin' }) + (mode === 'total-error' ? '—' : '1'));
});

it('TG207 ignores an earlier retry and does not reload the list', async () => {
  const delayed = deferred();
  let attempts = 0;
  let lists = 0;
  serve(backend, 'reviews', [review(1, 4)], req => {
    const q = params(req);
    if (req.method === 'HEAD' && !q.has('created_at')) {
      attempts++;
      if (attempts === 1) return new Response(null);
      if (attempts === 2) return delayed.promise;
    }
    if (req.method === 'GET' && q.get('limit') === '21') lists++;
  });
  await open();
  await shown(1);
  const retry = await waitFor(() => getButton(/reintentar/i));
  await act(async () => { retry.click(); retry.click(); });
  const expected = tr('reviews.kpi_average', { ns: 'admin' }) + '4.0';
  await waitFor(() => expect(screenText()).toContain(expected));
  delayed.release(new Response(null, { status: 400 }));
  await flush();
  expect(attempts).toBe(3);
  expect(screenText()).toContain(expected);
  expect(lists).toBe(1);
});
