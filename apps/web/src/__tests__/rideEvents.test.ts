// ============================================================
// The web's ride events carry the passenger app's names and properties
// (lib/rideEvents.ts), TG-16, and /book and /track send them.
//
// The app's calls are read from apps/client, so a property renamed there
// breaks this test instead of splitting the metric in PostHog.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const analytics = vi.hoisted(() => ({ trackEvent: vi.fn() }));
vi.mock('@tricigo/utils/analytics', () => analytics);

import { trackPromoApplied, trackRideCanceled, trackRideRated, trackRideRequested } from '../lib/rideEvents';

const REPO = [resolve(__dirname, '../../../..'), resolve(process.cwd(), '../..'), process.cwd()].find((p) =>
  existsSync(resolve(p, 'apps/client/src/hooks/useRide.ts')),
)!;
const read = (path: string) => readFileSync(resolve(REPO, path), 'utf8');

/** The property names of the app's trackEvent('<event>', { ... }) call. */
function appProps(path: string, event: string): string[] {
  const src = read(path);
  const at = src.indexOf(`trackEvent('${event}', {`);
  expect(at, `${event} in ${path}`).toBeGreaterThan(-1);
  const body = src.slice(src.indexOf('{', at) + 1, src.indexOf('}', at));
  // `key: value` or the shorthand `key`.
  return body
    .split(',')
    .map((entry) => /^\s*(\w+)/.exec(entry)?.[1])
    .filter((key): key is string => !!key)
    .sort();
}

beforeEach(() => analytics.trackEvent.mockReset());

function sent(): [string, Record<string, unknown>] {
  expect(analytics.trackEvent).toHaveBeenCalledTimes(1);
  return analytics.trackEvent.mock.calls[0] as [string, Record<string, unknown>];
}

describe('ride events: same names and properties as the app', () => {
  it('ride_requested', () => {
    trackRideRequested({ rideId: 'r1', serviceType: 'moto_standard', paymentMethod: 'cash', hasPromo: true });
    const [name, props] = sent();
    expect(name).toBe('ride_requested');
    expect(props).toEqual({ ride_id: 'r1', service_type: 'moto_standard', payment_method: 'cash', has_promo: true });
    expect(Object.keys(props).sort()).toEqual(appProps('apps/client/src/hooks/useRide.ts', 'ride_requested'));
  });

  it('promo_applied', () => {
    trackPromoApplied('BIENVENIDA', 500);
    const [name, props] = sent();
    expect(name).toBe('promo_applied');
    expect(props).toEqual({ code: 'BIENVENIDA', discount: 500 });
    expect(Object.keys(props).sort()).toEqual(appProps('apps/client/src/hooks/useRide.ts', 'promo_applied'));
  });

  it('ride_canceled, with and without a rating impact', () => {
    trackRideCanceled('r1', 'rider_canceled', { rating_penalized: true, stars_after: 4.2 });
    expect(sent()).toEqual(['ride_canceled', { ride_id: 'r1', reason: 'rider_canceled', rating_penalized: true, stars_after: 4.2 }]);
    analytics.trackEvent.mockReset();
    trackRideCanceled('r1', 'moto_deportiva_fallback', null);
    const [, props] = sent();
    expect(props).toEqual({ ride_id: 'r1', reason: 'moto_deportiva_fallback', rating_penalized: false, stars_after: null });
    expect(Object.keys(props).sort()).toEqual(appProps('apps/client/src/hooks/useRide.ts', 'ride_canceled'));
  });

  it('ride_rated', () => {
    trackRideRated('r1', 5);
    const [name, props] = sent();
    expect(name).toBe('ride_rated');
    expect(props).toEqual({ ride_id: 'r1', rating: 5 });
    expect(Object.keys(props).sort()).toEqual(appProps('apps/client/src/components/RideCompleteView.tsx', 'ride_rated'));
  });
});

describe('the pages send them where the app does', () => {
  const book = read('apps/web/src/app/book/page.tsx');
  const track = read('apps/web/src/app/track/[id]/page.tsx');

  it('/book: ride_requested right after the ride is created', () => {
    const created = book.indexOf('await rideService.createRide({');
    const tracked = book.indexOf('trackRideRequested({', created);
    expect(created).toBeGreaterThan(-1);
    expect(tracked).toBeGreaterThan(created);
    // Nothing that can fail (the delivery details) runs in between.
    expect(book.slice(created, tracked)).not.toContain('createDeliveryDetails');
  });

  it('/book: promo_applied for a code the rider applied, not for the signup code applied on its own', () => {
    expect(book).toContain("if (action === 'validate') void handleApplyPromo({ auto: true });");
    expect(book).toContain('if (!opts?.auto) trackPromoApplied(code, result.discountAmount);');
    expect(book).toContain('onClick={() => handleApplyPromo()}');
  });

  it('/track: ride_canceled after each cancel, ride_rated after the review is saved', () => {
    for (const reason of ['rider_canceled', 'moto_deportiva_fallback']) {
      const at = track.indexOf(`await rideService.cancelRide(rideId, userId ?? undefined, '${reason}')`);
      expect(at, reason).toBeGreaterThan(-1);
      expect(track.slice(at, at + 300)).toContain(`trackRideCanceled(rideId, '${reason}', canceled?.ratingImpact);`);
    }
    const saved = track.indexOf('await reviewService.submitReview({');
    const rated = track.indexOf('trackRideRated(rideId, rating);', saved);
    expect(rated).toBeGreaterThan(saved);
    expect(track.slice(saved, rated)).toContain('setReviewSubmitted(true);');
  });
});
