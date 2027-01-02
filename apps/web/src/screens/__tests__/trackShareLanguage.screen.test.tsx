// ============================================================
// The shared trip link /track/share/<token> in the language the person chose
// (TG-351). The page reads the ride again when the language changes. If the
// read made in Spanish answers after the one made in the chosen language,
// its notice must not bring Spanish back.
// ============================================================

import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useParams: () => ({ token: 'ef'.repeat(12) }),
  usePathname: () => '/track/share/x',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/dynamic', () => ({ default: () => () => <div data-testid="map" /> }));

import SharedTrackingPage from '@/app/track/share/[token]/page';

vi.setConfig({ testTimeout: 30_000 });

const FULL_RIDE = '/rest/v1/rpc/get_shared_ride_by_token';
const text = (key: string, lng: string) => String(i18n.t(key, { ns: 'web', lng }));
let backend: FakeSupabase;

type Outcome = 'no_ride' | 'failed';
const answer = (outcome: Outcome) =>
  outcome === 'no_ride' ? json([]) : json({ message: 'Request failed' }, { status: 400 });
const noticeKey = (outcome: Outcome) => (outcome === 'no_ride' ? 'track.invalid_link' : 'track.error_loading');

/** Every full read gets the same outcome; the first one answers only when the returned function runs. */
function holdFirstRead(outcome: Outcome): () => Promise<void> {
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  let first = true;
  backend.onPath(FULL_RIDE, async () => {
    const response = answer(outcome);
    if (first) { first = false; await released; }
    return response;
  });
  return () => act(async () => { release(); await new Promise((resolve) => setTimeout(resolve, 50)); });
}

const paragraph = () => document.querySelector('.track-page p')?.textContent;
const homeLink = () => document.querySelector('a[href="/"]')?.textContent;

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
});

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('es'); });
});

describe('recipient notice keeps the chosen language (TG-351)', () => {
  for (const lng of ['en', 'pt']) {
    for (const outcome of ['no_ride', 'failed'] as const) {
      it(`${lng}, ${outcome}: the Spanish read answering last does not bring Spanish back`, async () => {
        const releaseFirst = holdFirstRead(outcome);
        await renderScreen(SharedTrackingPage);
        await act(async () => { await i18n.changeLanguage(lng); });
        await waitFor(() => expect(paragraph()).toBe(text(noticeKey(outcome), lng)));
        await releaseFirst();
        expect(paragraph()).toBe(text(noticeKey(outcome), lng));
        expect(homeLink()).toBe(text('track.go_tricigo', lng));
        expect(document.querySelector('[data-testid="map"]')).toBeNull();
      });
    }
  }

  for (const outcome of ['no_ride', 'failed'] as const) {
    it(`es, ${outcome}: the notice is in Spanish whatever the order`, async () => {
      const releaseFirst = holdFirstRead(outcome);
      await renderScreen(SharedTrackingPage);
      await releaseFirst();
      await waitFor(() => expect(paragraph()).toBe(text(noticeKey(outcome), 'es')));
      expect(homeLink()).toBe(text('track.go_tricigo', 'es'));
      expect(screenText()).not.toContain(text(outcome === 'no_ride' ? 'track.error_loading' : 'track.invalid_link', 'es'));
    });
  }
});
