import { act } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { flush, getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import DriverReviewsScreen from '../../../app/profile/reviews';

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
