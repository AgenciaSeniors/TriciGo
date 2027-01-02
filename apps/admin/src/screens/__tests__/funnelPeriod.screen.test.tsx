import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, selectOption, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import * as clock from '@tricigo/api/serverClock';
import FunnelPage from '@/app/funnel/page';

// The second week contains the Havana spring clock change. Its upper bound is exclusive.
const before = ['gte.2026-02-23T05:00:00.000Z', 'lt.2026-03-02T05:00:00.000Z'];
const after = ['gte.2026-03-02T05:00:00.000Z', 'lt.2026-03-09T04:00:00.000Z'];
const monday = Date.parse('2026-03-09T04:00:00Z');
const completions = (query: URLSearchParams) =>
  (query.get('accepted_at') ?? query.get('created_at')) === after[0] ? 3 : 1;
const select = () => document.querySelector('select')!;
const count = (n: number) => new Response(null, { headers: { 'Content-Range': `*/${n}` } });

let now: number;
let reads: URLSearchParams[];
let completed: (query: URLSearchParams) => Response | Promise<Response>;

beforeEach(() => {
  now = Date.parse('2026-03-08T15:00:00Z');
  vi.spyOn(clock, 'serverNowMs').mockImplementation(() => now);
  reads = [];
  completed = query => count(completions(query));
  installFakeSupabase().onPath('/rest/v1/panel_rides', request => {
    if (request.method === 'GET') return json([]); // The test-account column probe.
    const query = new URL(request.path, 'https://fixture.invalid').searchParams;
    reads.push(query);
    if (query.has('created_at')) return count(query.has('status') ? completions(query) : 8);
    if (!query.has('status')) return count(4);
    if (query.get('status') === 'eq.completed') return completed(query);
    return count(query.get('status') === 'eq.canceled' ? 4 - completions(query) : 0);
  });
});

async function chooseWeek() {
  await renderScreen(FunnelPage);
  await waitFor(() => expect(document.querySelector('tbody')).not.toBeNull());
  reads = [];
  await selectOption(select(), 'last-week');
}

function expectWeek(bounds: string[], rate: string) {
  expect(select().value).toBe('last-week');
  expect(document.querySelector('[data-funnel-step="completed"]')?.textContent).toContain(rate);
  expect(document.querySelector('tbody tr:last-child')?.textContent).toContain(rate);
  for (const field of ['created_at', 'accepted_at']) {
    const cohort = reads.filter(query => query.has(field));
    expect(cohort).toHaveLength(4);
    for (const query of cohort) {
      expect(query.getAll(field)).toEqual(bounds);
      expect(query.get('customer_is_test')).toBe('eq.false');
    }
  }
}

describe('last complete week in the admin funnel', () => {
  it('rechecks the week when the last outstanding count arrives on Monday', async () => {
    let release!: () => void;
    const respond = completed;
    completed = query => query.get('accepted_at') === before[0]
      ? new Promise<Response>(resolve => { release = () => resolve(count(1)); })
      : respond(query);
    await chooseWeek();
    await waitFor(() => expect(release).toBeTypeOf('function'));
    expect(document.querySelector('tbody')).toBeNull();
    now = monday;
    reads = [];
    release();
    await waitFor(() => expectWeek(after, '75.0%'));
    expect(screenText()).toContain('2026-03-08');
  });

  it('refreshes on focus only when the last complete week has changed', async () => {
    await chooseWeek();
    await waitFor(() => expectWeek(before, '25.0%'));
    now = monday - 1;
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expectWeek(before, '25.0%');
    reads = [];
    now = monday;
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expectWeek(after, '75.0%'));
  });

  it('withholds partial counts and retries the selected week after one failed read', async () => {
    const respond = completed;
    completed = query => query.get('accepted_at') === before[0]
      ? json({ message: 'Count unavailable' }, { status: 400 })
      : respond(query);
    await chooseWeek();
    const retry = await waitFor(() => getButton('Reintentar'));
    expect(document.querySelector('tbody')).toBeNull();
    expect(document.querySelector('[data-funnel-step]')).toBeNull();
    completed = respond;
    reads = [];
    await press(retry);
    await waitFor(() => expectWeek(before, '25.0%'));
    expect(screenText()).not.toContain('Reintentar');
  });
});
