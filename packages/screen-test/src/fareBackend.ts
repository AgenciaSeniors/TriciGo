// TG-36: the fake backend answers with one ride of fareRides.ts, and the screen's fare lines are
// read back as a person reads them. The same rides go through every place that shows a price.
import { emptyRestResponse, json, restRowsResponse, type FakeSupabase } from './fakeSupabase';
import type { FareRideCase, ReadLine } from './fareRides';

/** Every read of the current ride's price, as PostgREST answers it. Anything else is empty. */
export function serveFareRide(backend: FakeSupabase, current: () => FareRideCase): void {
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', (req) => {
    const { ride, snapshots } = current();
    return restRowsResponse(req, [{
      ...ride,
      pickup_lat: 23.1352, pickup_lng: -82.3597, dropoff_lat: 23.1418, dropoff_lng: -82.3806,
      // The lists read the snapshots inside the ride.
      ride_pricing_snapshots: snapshots,
    }]);
  });
  // The latest first, and only one for the reads that ask for one (getPricingSnapshot).
  backend.onPath('/rest/v1/ride_pricing_snapshots', (req) => {
    const kind = /[?&]snapshot_type=eq\.(\w+)/.exec(req.path)?.[1];
    const latest = current().snapshots
      .filter((snapshot) => !kind || snapshot.snapshot_type === kind)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    return restRowsResponse(req, /[?&]limit=1(&|$)/.test(req.path) ? latest.slice(0, 1) : latest);
  });
  backend.onPath('/rest/v1/ride_waypoints', (req) => restRowsResponse(req, current().stops.map((stop) => ({ id: `stop-${stop.sort_order}`, ...stop }))));
  // The driver only sees the side of the subsidy that is on their own account.
  backend.onPath('/rest/v1/ledger_transactions', (req) => {
    const subsidy = current().driver?.subsidyCup ?? 0;
    return restRowsResponse(req, subsidy > 0 ? [{ id: 'promo-subsidy', idempotency_key: `promo_subsidy:${current().ride.id}`, ledger_entries: [{ amount: subsidy }] }] : []);
  });
}

/** The fare lines on screen (FareLines of the rider app and of the web), in order. */
export function fareLinesOnScreen(root: ParentNode = document): ReadLine[] {
  return Array.from(root.querySelectorAll('[data-testid^="fare-line-"]')).map((row) => {
    const [label, amount] = Array.from(row.children).map((el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim());
    return [label ?? '', amount ?? ''];
  });
}

/** Why the price is that, as FareLines says it, in order. */
export function fareReasonsOnScreen(root: ParentNode = document): string[] {
  return Array.from(root.querySelectorAll('[data-testid="fare-reason"]')).map((el) => (el.textContent ?? '').trim());
}

/** What waiting would cost, said before booking. */
export function fareWaitOnScreen(root: ParentNode = document): string[] {
  return Array.from(root.querySelectorAll('[data-testid="fare-wait"]')).map((el) => (el.textContent ?? '').trim());
}

/** The "label, amount" rows of a receipt PDF, in order. */
export function receiptRows(html: string): ReadLine[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return Array.from(doc.querySelectorAll('tr')).map((row) => {
    const [label, amount] = Array.from(row.children).map((el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim());
    return [label ?? '', amount ?? ''];
  });
}
