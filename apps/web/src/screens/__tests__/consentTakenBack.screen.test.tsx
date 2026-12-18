// ============================================================
// "Aceptar" and then "no" while posthog-js is still downloading (TG-16).
//
// On a slow connection the download takes seconds. The banner only stopped
// PostHog once it was on, so an answer taken back before that was lost: the
// download ended, PostHog started and the page sent events without consent.
// The banner and lib/webAnalytics.ts are the real ones; only posthog-js is a
// fake, and it arrives when the test says so (its own file: a module is
// downloaded once per test file).
// ============================================================

import { act, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen } from '@tricigo/screen-test/dom';

const download = vi.hoisted(() => {
  let finish!: () => void;
  const done = new Promise<void>((resolve) => { finish = resolve; });
  return { done, finish: () => finish(), asked: false };
});
const ph = vi.hoisted(() => {
  const instance = { capture: vi.fn(), identify: vi.fn(), reset: vi.fn(), set_config: vi.fn(), get_property: vi.fn(), __loaded: true };
  return { ...instance, init: vi.fn(() => instance) };
});
vi.mock('posthog-js', async () => {
  download.asked = true;
  await download.done;
  return { default: ph };
});
vi.mock('@/app/providers', () => ({ useAuth: () => ({ user: null, isLoading: false }) }));
vi.mock('next/navigation', () => ({ usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

import { CookieConsent } from '@/components/CookieConsent';
import { clearConsent } from '@/lib/cookieConsent';
import { trackRideRated } from '@/lib/rideEvents';

afterEach(() => {
  vi.unstubAllEnvs();
  localStorage.clear();
});

it('sends nothing when the answer was taken back during the download, and starts if accepted again', async () => {
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_API_KEY', 'phc_screen_test_project');
  await renderScreen(CookieConsent);
  await press(getButton('Aceptar'));
  await vi.waitFor(() => expect(download.asked).toBe(true));

  await act(async () => { clearConsent(); });
  await press(getButton('Solo esenciales'));
  await act(async () => {
    download.finish();
    await import('posthog-js');
  });
  trackRideRated('ride-1', 5);
  expect(ph.init).not.toHaveBeenCalled();
  expect(ph.capture).not.toHaveBeenCalled();

  await act(async () => { clearConsent(); });
  await press(getButton('Aceptar'));
  await vi.waitFor(() => expect(ph.init).toHaveBeenCalledTimes(1));
  trackRideRated('ride-2', 4);
  expect(ph.capture.mock.calls.filter(([name]) => name !== '$pageview')).toEqual([['ride_rated', { ride_id: 'ride-2', rating: 4 }]]);
});
