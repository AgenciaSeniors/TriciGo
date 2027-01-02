import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, isDisabled, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import DriverReviewsScreen from '../../../app/profile/reviews';

// The real FlatList, wrapped only to read the props it last rendered with, so a
// test can call onEndReached as a scroll to the bottom would.
let lastListProps: Record<string, unknown> | null = null;
vi.mock('react-native', async importOriginal => {
  const rn = await importOriginal<typeof import('react-native')>();
  const React = await import('react');
  const FlatList = (props: Record<string, unknown>) => {
    lastListProps = props;
    return React.createElement(rn.FlatList as never, props);
  };
  return { ...rn, FlatList };
});

const driver = '00000000-0000-4000-8000-00000000d013';
const list = '/rest/v1/reviews';
const summary = '/rest/v1/rpc/get_review_summary';
const tags = '/rest/v1/rpc/get_review_tag_summary';
const empty = tr('reviews.no_reviews', { ns: 'driver' });
let backend: FakeSupabase;

function review(id: number) {
  return {
    id: String(id), reviewee_id: driver, rating: 5, comment: `Viaje de prueba ${id}`,
    created_at: `2026-12-0${id}T15:00:00Z`, tags: [], is_visible: true,
  };
}

function totals(count: number) {
  return json({
    average_rating: count ? 5 : 0, total_reviews: count,
    rating_distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: count },
  });
}

function answer(...ids: number[]) {
  backend.onPath(summary, () => totals(ids.length));
  backend.onPath(list, () => json(ids.map(review)));
}

function reads(path: string) {
  return backend.requests.filter(r => r.path.split('?')[0] === path);
}

async function refocus() {
  await act(async () => { refocusScreens(); });
  await flush();
}

beforeEach(async () => {
  backend = installFakeSupabase();
  await backend.signIn({ id: driver });
  backend.onPath('/rest/v1/', req => emptyRestResponse(req));
  backend.onPath(tags, () => json([]));
  useAuthStore.setState({ user: { id: driver } as never });
});

describe('reading the driver review list', () => {
  it('requests visible reviews for this driver and displays the first page in server order', async () => {
    answer(2, 1);
    await renderScreen(DriverReviewsScreen);
    await waitFor(() => expect(screenText()).toContain(review(1).comment));
    expect(screenText()).toMatch(/Viaje de prueba 2.*Viaje de prueba 1/s);
    expect(screenText()).toContain('2 reseñas');
    for (const req of reads(list)) {
      expect(req.method).toBe('GET');
      const query = new URLSearchParams(req.path.split('?')[1]);
      expect(query.get('reviewee_id')).toBe(`eq.${driver}`);
      expect(query.get('is_visible')).toBe('eq.true');
      expect(query.get('order')).toBe('created_at.desc');
      expect(query.get('offset')).toBe('0');
      expect(query.get('limit')).toBe('20');
    }
    for (const rpc of [summary, tags]) {
      expect(reads(rpc).at(-1)?.body).toEqual({ p_user_id: driver });
    }
  });

  it('replaces both the previous comments and the total on return', async () => {
    answer(1);
    await renderScreen(DriverReviewsScreen);
    await waitFor(() => expect(screenText()).toContain(review(1).comment));
    answer(3, 2);
    await refocus();
    await waitFor(() => expect(screenText()).toContain(review(3).comment));
    expect(screenText()).not.toContain(review(1).comment);
    expect(screenText()).toContain('2 reseñas');
  });

  it('clears the last review when the refreshed list is empty', async () => {
    answer(1);
    await renderScreen(DriverReviewsScreen);
    await waitFor(() => expect(screenText()).toContain(review(1).comment));
    answer();
    await refocus();
    await waitFor(() => expect(screenText()).toContain(empty));
    expect(screenText()).not.toContain(review(1).comment);
  });

  it('offers a retry on a failed list read and restores the review without reopening', async () => {
    answer(1);
    backend.onPath(list, () => json({ message: 'Temporal' }, { status: 503 }));
    await renderScreen(DriverReviewsScreen);
    const retry = await waitFor(() => getButton(/Reintentar/i));
    expect(screenText()).not.toContain(empty);
    const failedReads = reads(list).length;
    answer(1);
    await press(retry);
    await waitFor(() => expect(screenText()).toContain(review(1).comment));
    expect(reads(list)).toHaveLength(failedReads + 1);
  });
});

const temporal = () => json({ message: 'Temporal' }, { status: 503 });

describe('TG-217: only the newest read writes the screen', () => {
  it.each(['list', 'list error', 'summary'] as const)('ignores a late %s response from an older read', async late => {
    answer(1);
    await renderScreen(DriverReviewsScreen);
    await waitFor(() => expect(screenText()).toContain(review(1).comment));
    let release!: (r: Response) => void;
    const slow = new Promise<Response>(resolve => { release = resolve; });
    const delayed = late === 'summary' ? summary : list;
    const before = reads(delayed).length;
    backend.onPath(delayed, () => slow);
    await refocus();
    expect(reads(delayed)).toHaveLength(before + 1);
    answer(3, 2);
    await refocus();
    await waitFor(() => expect(screenText()).toContain(review(3).comment));
    expect(screenText()).toContain('2 reseñas');
    await act(async () => {
      release(late === 'list error' ? temporal() : late === 'summary' ? totals(1) : json([review(1)]));
    });
    await flush();
    const text = screenText();
    expect(text).toContain(review(3).comment);
    expect(text).toContain(review(2).comment);
    expect(text).not.toContain(review(1).comment);
    expect(text).toContain('2 reseñas');
    expect(text).not.toContain('1 reseña');
    expect(text).not.toMatch(/Reintentar/i);
  });
});

describe('TG-218: a current successful read replaces an older error', () => {
  it('clears the error when the screen regains focus with the network back', async () => {
    answer(1);
    backend.onPath(list, temporal);
    await renderScreen(DriverReviewsScreen);
    await waitFor(() => getButton(/Reintentar/i));
    answer(2, 1);
    await refocus();
    await waitFor(() => expect(screenText()).toContain(review(2).comment));
    const text = screenText();
    expect(text).not.toMatch(/Reintentar/i);
    expect(text).not.toContain('Temporal');
    expect(text).toContain(review(1).comment);
    expect(text).toContain('2 reseñas');
  });

  it('retry reads both the list and the summary again', async () => {
    answer(1);
    backend.onPath(list, temporal);
    await renderScreen(DriverReviewsScreen);
    const retry = await waitFor(() => getButton(/Reintentar/i));
    const listReads = reads(list).length;
    const summaryReads = reads(summary).length;
    answer(2, 1);
    await press(retry);
    await waitFor(() => expect(screenText()).toContain(review(2).comment));
    expect(reads(list)).toHaveLength(listReads + 1);
    expect(reads(summary)).toHaveLength(summaryReads + 1);
    expect(screenText()).toContain('2 reseñas');
    expect(screenText()).not.toMatch(/Reintentar/i);
  });
});

// Holds every request it answers until release(); each request gets its own
// Response, since a mount and a focus can both read the same path.
function pending() {
  const waiters: ((r: Response) => void)[] = [];
  const promise = () => new Promise<Response>(resolve => { waiters.push(resolve); });
  const release = (make: () => Response) => { for (const w of waiters.splice(0)) w(make()); };
  return { promise, release };
}

describe('TG-217 R1: a slow summary does not hold back received comments', () => {
  it('shows the comments and the report action before the summary answers', async () => {
    const slow = pending();
    backend.onPath(summary, slow.promise);
    backend.onPath(list, () => json([review(2), review(1)]));
    await renderScreen(DriverReviewsScreen);
    await waitFor(() => expect(screenText()).toContain(review(1).comment));
    expect(screenText()).toContain(review(2).comment);
    const report = tr('review.report', { ns: 'driver' });
    expect(document.querySelectorAll(`[aria-label="${report}"]`)).toHaveLength(2);
    expect(screenText()).not.toMatch(/\d+ reseñas?/);
    await act(async () => { slow.release(() => totals(2)); });
    await flush();
    expect(screenText()).toContain('2 reseñas');
  });

  it('hides the previous total next to new comments until the new summary answers', async () => {
    answer(1);
    await renderScreen(DriverReviewsScreen);
    await waitFor(() => expect(screenText()).toContain('1 reseña'));
    const slow = pending();
    backend.onPath(summary, slow.promise);
    backend.onPath(list, () => json([review(3), review(2)]));
    await refocus();
    await waitFor(() => expect(screenText()).toContain(review(3).comment));
    expect(screenText()).not.toMatch(/\d+ reseñas?/);
    await act(async () => { slow.release(() => totals(2)); });
    await flush();
    expect(screenText()).toContain('2 reseñas');
  });
});

// Rows 1..N with valid dates; ids are numeric strings so the list order is visible.
function pageOf(first: number, count = 20) {
  return Array.from({ length: count }, (_, i) => ({
    ...review(1), id: String(first + i), comment: `Fila ${first + i}.`,
    created_at: '2026-12-01T15:00:00Z',
  }));
}

function listOffsets() {
  return reads(list).map(r => Number(new URLSearchParams(r.path.split('?')[1]).get('offset')));
}

// The props of the screen's FlatList at its latest render.
function flatList() {
  return lastListProps!;
}

const listIds = () => (flatList().data as { id: string }[]).map(r => Number(r.id));

// Calls onEndReached, as a scroll to the bottom would.
async function reachEnd() {
  const props = flatList();
  await act(async () => { (props.onEndReached as (i: object) => void)({ distanceFromEnd: 0 }); });
  await flush();
}

describe('TG-217 R2: an append started during a reload never uses the old cursor', () => {
  it('waits for the reload and then reads offset 20 of the new list', async () => {
    backend.onPath(summary, () => totals(40));
    backend.onPath(list, req => {
      const offset = Number(new URLSearchParams(req.path.split('?')[1]).get('offset'));
      return json(offset === 0 ? pageOf(1) : pageOf(offset + 1));
    });
    await renderScreen(DriverReviewsScreen);
    await waitFor(() => expect(screenText()).toContain('Fila 1.'));
    await reachEnd();
    await waitFor(() => expect(listIds()).toHaveLength(40));
    expect(listOffsets().slice(-1)).toEqual([20]);
    const reload = pending();
    backend.onPath(list, req => {
      const offset = Number(new URLSearchParams(req.path.split('?')[1]).get('offset'));
      return offset === 0 ? reload.promise() : json(pageOf(offset + 1));
    });
    await refocus();
    await reachEnd();
    // No page is read from the list being replaced.
    expect(listOffsets().slice(-1)).toEqual([0]);
    await act(async () => { reload.release(() => json(pageOf(101))); });
    await flush();
    await waitFor(() => expect(listIds()).toEqual(pageOf(101).map(r => Number(r.id))));
    await reachEnd();
    // After the reload, the next page of the new list is offset 20.
    expect(listOffsets().slice(-1)).toEqual([20]);
    await waitFor(() => expect(listIds()).toHaveLength(40));
    expect(listIds().slice(19, 21)).toEqual([120, 21]);
  });
});

describe('TG-217 R3: a manual retry shows its progress and takes one tap', () => {
  async function failThenRetryPending() {
    answer(1);
    backend.onPath(list, temporal);
    await renderScreen(DriverReviewsScreen);
    const retry = await waitFor(() => getButton(/Reintentar/i));
    const before = reads(list).length;
    const slow = pending();
    backend.onPath(list, slow.promise);
    await press(retry);
    return { slow, before };
  }

  it('shows a spinner on the retry while it is pending and reads the list once for two taps', async () => {
    const { slow, before } = await failThenRetryPending();
    const busy = getButton(/Reintentar/i);
    expect(isDisabled(busy)).toBe(true);
    expect(document.querySelector('[role="progressbar"]')).not.toBeNull();
    await press(busy);
    expect(reads(list)).toHaveLength(before + 1);
    await act(async () => { slow.release(() => json([review(2), review(1)])); });
    await flush();
    await waitFor(() => expect(screenText()).toContain(review(2).comment));
    expect(screenText()).not.toMatch(/Reintentar/i);
  });

  it('offers the retry again after the retried read fails', async () => {
    const { slow, before } = await failThenRetryPending();
    await act(async () => { slow.release(temporal); });
    await flush();
    const retry = await waitFor(() => getButton(/Reintentar/i));
    expect(isDisabled(retry)).toBe(false);
    expect(document.querySelector('[role="progressbar"]')).toBeNull();
    answer(1);
    await press(retry);
    await waitFor(() => expect(screenText()).toContain(review(1).comment));
    expect(reads(list)).toHaveLength(before + 2);
  });
});

describe('TG-217 R4: a summary that answers first waits for its list', () => {
  it('never shows the new total next to the old comments', async () => {
    answer(1);
    await renderScreen(DriverReviewsScreen);
    await waitFor(() => expect(screenText()).toContain('1 reseña'));
    const slow = pending();
    backend.onPath(summary, () => totals(0));
    backend.onPath(list, slow.promise);
    await refocus();
    await waitFor(() => expect(reads(summary).length).toBeGreaterThanOrEqual(2));
    await flush();
    const between = screenText();
    expect(between).toContain(review(1).comment);
    expect(between).not.toContain('0 reseñas');
    await act(async () => { slow.release(() => json([])); });
    await flush();
    await waitFor(() => expect(screenText()).toContain(empty));
    expect(screenText()).not.toContain(review(1).comment);
    expect(screenText()).toContain('0 reseñas');
  });
});

// Seen on the emulator: with 20 comments on screen, a failed "load more" replaced them all with
// the error.
describe('TG-390: a failed next page leaves the comments on screen', () => {
  const serve = (nextPage: () => Response) => backend.onPath(list, req => {
    const offset = Number(new URLSearchParams(req.path.split('?')[1]).get('offset'));
    return offset === 0 ? json(pageOf(1)) : nextPage();
  });
  const broken = () => json({ code: 'PGRST002', message: 'Could not query the database for the schema cache' }, { status: 503 });

  async function failNextPage() {
    backend.onPath(summary, () => totals(40));
    serve(broken);
    await renderScreen(DriverReviewsScreen);
    await waitFor(() => expect(screenText()).toContain('Fila 1.'));
    await reachEnd();
    await waitFor(() => expect(listOffsets().at(-1)).toBe(20));
  }

  it('keeps them, says why below and offers the retry', async () => {
    await failNextPage();
    const retry = await waitFor(() => getButton(/Reintentar/i));
    expect(screenText()).toContain('Fila 1.');
    expect(listIds()).toHaveLength(20);
    expect(screenText()).toContain('40 reseñas');
    expect(screenText()).toContain(tr('ui.error_state.description'));
    expect(screenText()).not.toContain('schema cache');

    // The scroll does not ask again on its own; the driver does.
    const asked = listOffsets().length;
    await reachEnd();
    expect(listOffsets()).toHaveLength(asked);
    serve(() => json(pageOf(21)));
    await press(retry);
    await waitFor(() => expect(listIds()).toHaveLength(40));
    expect(listOffsets().slice(asked)).toEqual([20]);
    expect(screenText()).not.toMatch(/Reintentar/i);
  });

  it('a reload that works takes the notice away', async () => {
    await failNextPage();
    await waitFor(() => getButton(/Reintentar/i));
    serve(() => json(pageOf(21)));
    await refocus();
    await waitFor(() => expect(screenText()).not.toMatch(/Reintentar/i));
    await reachEnd();
    await waitFor(() => expect(listIds()).toHaveLength(40));
  });
});
