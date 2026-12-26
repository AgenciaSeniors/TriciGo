// Two taps before a button is drawn as busy: one tip, one cancel, one rating (TG-18).
import { act, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, isDisabled, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { CancelRideDialog } from '@/app/track/[id]/CancelRideDialog';
import { FareRaiseCard } from '@/app/track/[id]/FareRaiseCard';
import { RateDriverCard } from '@/components/RateDriverCard';
import { TipFlow } from '@/components/TipFlow';
import { DRIVER_USER_ID, RIDE_ID, RIDER_ID, serveRide, type TrackServer } from './trackServer';

const TIP_KEY = `tricigo_tip:${RIDE_ID}`;
const twice = async (button: HTMLElement) => { await act(async () => { button.click(); button.click(); }); await flush(); };
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));
let server: TrackServer;

/** The lock every tab of a browser shares (navigator.locks), where the web keeps it (webLockManager.ts). */
const LOCKS = Symbol.for('tricigo.originalWebLocks');
const browserLocks = () => {
  const last = new Map<string, Promise<unknown>>();
  return {
    request: <T,>(name: string, _options: { mode: 'exclusive' }, fn: () => Promise<T>): Promise<T> => {
      const run = (last.get(name) ?? Promise.resolve()).then(fn);
      last.set(name, run.catch(() => undefined));
      return run;
    },
  };
};
const setLocks = (locks: unknown) => { (globalThis as Record<symbol, unknown>)[LOCKS] = locks; };
/** A browser without them. Not undefined: the code would take the ones of Node 24. */
const NO_LOCKS = {};
beforeEach(() => setLocks(browserLocks()));
beforeEach(async () => { server = await serveRide({ status: 'searching', driver_id: null }); });
afterEach(() => { vi.restoreAllMocks(); });

describe('one tap, one action', () => {
  it('a tip', async () => {
    server.backend.onPath('/rest/v1/rpc/add_tip', () => json('tip-id'));
    await renderScreen(TipFlow, { rideId: RIDE_ID, userId: RIDER_ID, fareCup: 1000 });
    await twice(queryAllButtons(/%/)[0]!);
    await waitFor(() => expect(screenText()).toContain(tr('ride.thanks_tip', { ns: 'web' })));
    expect(server.posts('/rest/v1/rpc/add_tip')).toHaveLength(1);
  });

  describe('a tip whose answer is lost', () => {
    const lost = () => { throw new TypeError('Failed to fetch'); };
    const already = (amount: string) => tr('ride.tip_already_sent_detail', { ns: 'rider', amount });
    beforeEach(() => { localStorage.clear(); vi.spyOn(console, 'error').mockImplementation(() => undefined); });
    const sendIt = async () => {
      await renderScreen(TipFlow, { rideId: RIDE_ID, userId: RIDER_ID, fareCup: 1000 });
      await press(queryAllButtons(/%/)[0]!);
    };

    it('is the tip of the ride when it did go out: it is not offered again', async () => {
      server.backend.onPath('/rest/v1/rpc/add_tip', () => { server.ride = { ...server.ride, tip_amount: 100 }; return lost(); });
      await sendIt();
      await waitFor(() => expect(screenText()).toContain(tr('ride.thanks_tip', { ns: 'web' })));
      expect(server.posts('/rest/v1/rpc/add_tip')).toHaveLength(1);
    });

    const unknown = () => waitFor(() => expect(screenText()).toContain(tr('ride.tip_unknown', { ns: 'web' })));
    const notOffered = () => {
      expect(queryAllButtons(/%/)).toHaveLength(0);
      expect(queryAllButtons(tr('ride.tip_send', { ns: 'web' }))).toHaveLength(0);
      expect(document.querySelector('a[href="/wallet"]')?.textContent).toBe(tr('ride.tip_see_wallet', { ns: 'web' }));
    };

    it('is not offered again though the ride has none: the first one may still be on its way', async () => {
      server.ride = { ...server.ride, tip_amount: 0 };
      server.backend.onPath('/rest/v1/rpc/add_tip', lost);
      await sendIt();
      await unknown();
      notOffered();
      await press(getButton(tr('ride.tip_check', { ns: 'web' })));
      await waitFor(() => expect(screenText()).toContain(tr('ride.tip_not_yet', { ns: 'web' })));
      notOffered();
      // Now the first one ends.
      server.ride = { ...server.ride, tip_amount: 100 };
      await press(getButton(tr('ride.tip_check', { ns: 'web' })));
      await waitFor(() => expect(screenText()).toContain(tr('ride.thanks_tip', { ns: 'web' })));
      expect(server.posts('/rest/v1/rpc/add_tip')).toHaveLength(1);
    });

    it('a page older than the tip does not send another: it was given from another tab, or from the app', async () => {
      server.backend.onPath('/rest/v1/rpc/add_tip', () => json('tip-id'));
      await renderScreen(TipFlow, { rideId: RIDE_ID, userId: RIDER_ID, fareCup: 1000 });
      server.ride = { ...server.ride, tip_amount: 100 };
      await press(queryAllButtons(/%/)[0]!);
      await waitFor(() => expect(screenText()).toContain(already('100 TriciCoin')));
      expect(server.posts('/rest/v1/rpc/add_tip')).toHaveLength(0);
    });

    it('a ride that cannot be read first is not charged, and the tip can be sent again', async () => {
      let down = true;
      server.backend.onPath('/rest/v1/rides', (req) => (down ? lost() : restRowsResponse(req, [server.ride])));
      server.backend.onPath('/rest/v1/rpc/add_tip', () => json('tip-id'));
      await sendIt();
      await waitFor(() => expect(screenText()).toContain(tr('ride.tip_failed', { ns: 'web' })));
      expect(server.posts('/rest/v1/rpc/add_tip')).toHaveLength(0);
      down = false;
      await press(queryAllButtons(/%/)[0]!);
      await waitFor(() => expect(screenText()).toContain(tr('ride.thanks_tip', { ns: 'web' })));
      expect(server.posts('/rest/v1/rpc/add_tip')).toHaveLength(1);
    });

    it('refused in the tab that sent it: «Comprobar» offers it again here', async () => {
      localStorage.setItem(TIP_KEY, 'sent');
      await renderScreen(TipFlow, { rideId: RIDE_ID, userId: RIDER_ID, fareCup: 1000 });
      await unknown();
      localStorage.clear();
      await press(getButton(tr('ride.tip_check', { ns: 'web' })));
      await waitFor(() => expect(queryAllButtons(/%/)).toHaveLength(3));
    });

    it.each(['PGRST000', 'PGRST002', 'PGRST003'])('%s: the server never reached its database, so it is a refusal', async (code) => {
      server.backend.onPath('/rest/v1/rpc/add_tip', () => json({ code, message: 'no connection' }, { status: 503 }));
      await sendIt();
      await waitFor(() => expect(screenText()).toContain(tr('ride.tip_failed', { ns: 'web' })));
      expect(queryAllButtons(/%/)).toHaveLength(3);
    });

    it.each([
      ['a gateway that got tired', () => new Response('<html>504</html>', { status: 504 })],
      ['the connection of the server with its database', () => json({ code: '08006', message: 'connection failure' }, { status: 503 })],
      ['the database going away', () => json({ code: '57P01', message: 'terminating connection' }, { status: 503 })],
    ])('%s says nothing either', async (_, answer) => {
      server.backend.onPath('/rest/v1/rpc/add_tip', answer);
      await sendIt();
      await unknown();
      notOffered();
    });

    it('nor after closing the page and coming back, in this one or in the detail of the ride', async () => {
      server.backend.onPath('/rest/v1/rpc/add_tip', lost);
      const first = await renderScreen(TipFlow, { rideId: RIDE_ID, userId: RIDER_ID, fareCup: 1000 });
      await press(queryAllButtons(/%/)[0]!);
      await unknown();
      await first.unmount();
      const again = await renderScreen(TipFlow, { rideId: RIDE_ID, userId: RIDER_ID, fareCup: 1000 });
      await unknown();
      notOffered();
      await again.unmount();
      // Another ride has nothing to do with it.
      await renderScreen(TipFlow, { rideId: '55555555-5555-4555-8555-555555555555', userId: RIDER_ID, fareCup: 1000 });
      expect(queryAllButtons(/%/).length).toBeGreaterThan(0);
    });

    it('nor from another tab that was already open', async () => {
      await renderScreen(TipFlow, { rideId: RIDE_ID, userId: RIDER_ID, fareCup: 1000 });
      localStorage.setItem(TIP_KEY, 'sent');
      await press(queryAllButtons(/%/)[0]!);
      await unknown();
      expect(server.posts('/rest/v1/rpc/add_tip')).toHaveLength(0);
    });

    // Review of #2065: with the storage full the mark stayed in one tab, and the other one sent a second tip.
    it.each([
      ['with the lock of the browser', true],
      ['in a browser without it', false],
    ])('a browser that cannot keep the mark sends none, and says why, %s', async (_name, withLock) => {
      if (!withLock) setLocks(NO_LOCKS);
      const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
      server.backend.onPath('/rest/v1/rpc/add_tip', () => { server.ride = { ...server.ride, tip_amount: 100 }; return json('tip-id'); });
      await sendIt();
      await waitFor(() => expect(screenText()).toContain(tr('ride.tip_no_storage', { ns: 'web' })));
      expect(server.posts('/rest/v1/rpc/add_tip')).toHaveLength(0);
      // With room again, it goes out.
      full.mockRestore();
      await press(queryAllButtons(/%/)[0]!);
      await waitFor(() => expect(screenText()).toContain(tr('ride.thanks_tip', { ns: 'web' })));
      expect(server.posts('/rest/v1/rpc/add_tip')).toHaveLength(1);
    });

    // Review of #2065: the turn takes more room than the mark. Both tabs failed to write their turn, both
    // kept the mark and two tips went out.
    it('two tabs with room for the mark and not for the turn send none, without the lock of the browser', async () => {
      setLocks(NO_LOCKS);
      const keep = Storage.prototype.setItem;
      const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, name: string, value: string) {
        if (name.length + value.length > 60) throw new DOMException('full', 'QuotaExceededError');
        keep.call(this, name, value);
      });
      server.backend.onPath('/rest/v1/rpc/add_tip', () => json('tip-id'));
      await renderScreen(() => (
        <>
          <TipFlow rideId={RIDE_ID} userId={RIDER_ID} fareCup={1000} />
          <TipFlow rideId={RIDE_ID} userId={RIDER_ID} fareCup={1000} />
        </>
      ));
      const [first, , , second] = queryAllButtons(/%/);
      await act(async () => { first!.click(); second!.click(); });
      const why = tr('ride.tip_no_storage', { ns: 'web' });
      await waitFor(() => expect(screenText().split(why)).toHaveLength(3));
      expect(server.posts('/rest/v1/rpc/add_tip')).toHaveLength(0);
      expect(localStorage.getItem(TIP_KEY)).toBeNull();
      full.mockRestore();
    });

    // Review of #2065: a browser that has the lock and does not give it. The button came back with no word.
    it('a browser that refuses the turn sends none, says so and leaves the button ready', async () => {
      setLocks({ request: () => Promise.reject(new DOMException('denied', 'SecurityError')) });
      server.backend.onPath('/rest/v1/rpc/add_tip', () => json('tip-id'));
      await sendIt();
      await waitFor(() => expect(screenText()).toContain(tr('ride.tip_failed', { ns: 'web' })));
      expect(server.posts('/rest/v1/rpc/add_tip')).toHaveLength(0);
      expect(localStorage.getItem(TIP_KEY)).toBeNull();
      expect(isDisabled(queryAllButtons(/%/)[0]!)).toBe(false);
      setLocks(browserLocks());
      await press(queryAllButtons(/%/)[0]!);
      await waitFor(() => expect(screenText()).toContain(tr('ride.thanks_tip', { ns: 'web' })));
      expect(server.posts('/rest/v1/rpc/add_tip')).toHaveLength(1);
    });

    // The lock can also break once it is given. Another tab can have it then: a tip that is not out yet stays
    // here, and one that is goes on, because only it knows how it ends.
    it.each([
      ['reads the ride: the tip stays here, and says so', '/rest/v1/rides', 'ride.tip_failed', 0],
      ['sends the tip: nobody says that it did not go out', '/rest/v1/rpc/add_tip', 'ride.thanks_tip', 1],
    ])('a turn that breaks while it %s', async (_name, path, says, sent) => {
      let broken = false;
      setLocks({
        request: async (_n: string, _o: unknown, fn: () => Promise<unknown>) => {
          void fn();
          await vi.waitFor(() => expect(server.backend.requests.some((r) => r.path.startsWith(path))).toBe(true));
          broken = true;
          throw new DOMException('broken', 'AbortError');
        },
      });
      let answer: () => void = () => undefined;
      const held = new Promise<void>((resolve) => { answer = resolve; });
      const wait = async (response: Response) => { await held; return response; };
      server.backend.onPath('/rest/v1/rides', (req) => (path.endsWith('rides') ? wait(restRowsResponse(req, [server.ride])) : restRowsResponse(req, [server.ride])));
      server.backend.onPath('/rest/v1/rpc/add_tip', () => (path.endsWith('rides') ? json('tip-id') : wait(json('tip-id'))));
      await sendIt();
      await waitFor(() => expect(broken).toBe(true));
      await flush();
      expect(screenText()).not.toContain(tr('ride.tip_failed', { ns: 'web' }));
      expect(isDisabled(queryAllButtons(/%/)[0]!)).toBe(true);
      answer();
      await waitFor(() => expect(screenText()).toContain(tr(says, { ns: 'web' })));
      expect(server.posts('/rest/v1/rpc/add_tip')).toHaveLength(sent);
      expect(localStorage.getItem(TIP_KEY)).toBe(sent ? 'done' : null);
    });

    it('can be sent again when the server said that it did not take it', async () => {
      let balance = 0;
      server.backend.onPath('/rest/v1/rpc/add_tip', () => (balance ? json('id') : json({ code: 'P0001', message: 'Insufficient balance for tip' }, { status: 400 })));
      await sendIt();
      // Trying again changes nothing: it says why, and where the balance is.
      await waitFor(() => expect(screenText()).toContain(tr('ride.tip_balance', { ns: 'web' })));
      expect(screenText()).not.toContain(tr('ride.tip_failed', { ns: 'web' }));
      expect(document.querySelector('a[href="/wallet"]')).toBeTruthy();
      expect(isDisabled(queryAllButtons(/%/)[0]!)).toBe(false);
      balance = 1;
      await press(queryAllButtons(/%/)[0]!);
      await waitFor(() => expect(screenText()).toContain(tr('ride.thanks_tip', { ns: 'web' })));
      expect(localStorage.getItem(TIP_KEY)).toBe('done');
    });

    // From the app, after this page read the ride: the server takes one tip per ride (00818).
    it('refused because the ride just got one, it says how much and offers no other', async () => {
      server.backend.onPath('/rest/v1/rpc/add_tip', () => {
        server.ride = { ...server.ride, tip_amount: 50 };
        return json({ code: 'P0001', message: 'Este viaje ya tiene tu propina de 50 TriciCoin. No te cobramos otra.', details: 'tip_already_sent', hint: '50' }, { status: 400 });
      });
      await sendIt();
      await waitFor(() => expect(screenText()).toContain(already('50 TriciCoin')));
      expect(queryAllButtons(/%/)).toHaveLength(0);
      expect(server.posts('/rest/v1/rpc/add_tip')).toHaveLength(1);
    });

    describe('the ride is read before it goes out', () => {
      /** The reads of the ride wait for `go`; each one answers what the ride was when it was asked. */
      const holdReads = () => {
        const waiting: (() => void)[] = [];
        server.backend.onPath('/rest/v1/rides', (req) => {
          const then = { ...server.ride };
          return new Promise<Response>((resolve) => { waiting.push(() => resolve(restRowsResponse(req, [then]))); });
        });
        return waiting;
      };
      const Tabs = () => (
        <>
          <TipFlow rideId={RIDE_ID} userId={RIDER_ID} fareCup={1000} />
          <TipFlow rideId={RIDE_ID} userId={RIDER_ID} fareCup={1000} />
        </>
      );
      const go = async (...reads: (() => void)[]) => { await act(async () => { reads.forEach((read) => read()); }); await flush(); };

      it('a page closed meanwhile never sent it, so it can be sent later', async () => {
        const waiting = holdReads();
        server.backend.onPath('/rest/v1/rpc/add_tip', () => json('tip-id'));
        const closed = await renderScreen(TipFlow, { rideId: RIDE_ID, userId: RIDER_ID, fareCup: 1000 });
        await press(queryAllButtons(/%/)[0]!);
        await waitFor(() => expect(waiting).toHaveLength(1));
        expect(localStorage.getItem(TIP_KEY)).toBeNull();
        await closed.unmount();
        // The browser frees the lock of a page that closes.
        setLocks(browserLocks());
        server.backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [server.ride]));
        await sendIt();
        await waitFor(() => expect(screenText()).toContain(tr('ride.thanks_tip', { ns: 'web' })));
        expect(server.posts('/rest/v1/rpc/add_tip')).toHaveLength(1);
      });

      it('and it is marked before the request leaves', async () => {
        const marks: (string | null)[] = [];
        server.backend.onPath('/rest/v1/rpc/add_tip', () => { marks.push(localStorage.getItem(TIP_KEY)); return json('tip-id'); });
        await sendIt();
        await waitFor(() => expect(marks).toEqual(['sent']));
      });

      it('two tabs that read it at the same time send one', async () => {
        const waiting = holdReads();
        server.backend.onPath('/rest/v1/rpc/add_tip', lost);
        await renderScreen(Tabs);
        await press(queryAllButtons(/%/)[0]!);
        await press(queryAllButtons(/%/)[3]!);
        // The second waits for the turn of the first.
        await waitFor(() => expect(waiting).toHaveLength(1));
        // The one that sends it reads the ride again after the lost answer.
        server.backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [server.ride]));
        await go(...waiting);
        await waitFor(() => expect(queryAllButtons(/%/)).toHaveLength(0));
        expect(server.posts('/rest/v1/rpc/add_tip')).toHaveLength(1);
      });

      // Review of #2065: two tabs read the mark at the same instant, before either had written it.
      it.each([
        ['with the lock of the browser', true],
        ['in a browser without it', false],
      ])('two tabs that do not see yet what the other wrote send one, %s', async (_name, withLock) => {
        if (!withLock) setLocks(NO_LOCKS);
        server.backend.onPath('/rest/v1/rpc/add_tip', () => { server.ride = { ...server.ride, tip_amount: 100 }; return json('tip-id'); });
        await renderScreen(Tabs);
        const kept = Storage.prototype.getItem;
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, name: string) {
          return name === TIP_KEY ? null : kept.call(this, name);
        });
        const chips = queryAllButtons(/%/);
        await act(async () => { chips[0]!.click(); chips[3]!.click(); });
        await waitFor(() => expect(screenText()).toContain(tr('ride.thanks_tip', { ns: 'web' })));
        await waitFor(() => expect(queryAllButtons(/%/).every((button) => !isDisabled(button))).toBe(true));
        expect(server.posts('/rest/v1/rpc/add_tip')).toHaveLength(1);
      });

      it('«Comprobar» believes another tab that was told that it went out', async () => {
        localStorage.setItem(TIP_KEY, 'sent');
        await renderScreen(TipFlow, { rideId: RIDE_ID, userId: RIDER_ID, fareCup: 1000 });
        await unknown();
        localStorage.setItem(TIP_KEY, 'done');
        await press(getButton(tr('ride.tip_check', { ns: 'web' })));
        await waitFor(() => expect(screenText()).toContain(tr('ride.thanks_tip', { ns: 'web' })));
      });
    });

    it('is only checked while nobody knows', async () => {
      let online = true;
      server.backend.onPath('/rest/v1/rpc/add_tip', () => { online = false; server.ride = { ...server.ride, tip_amount: 100 }; return lost(); });
      server.backend.onPath('/rest/v1/rides', (req) => (online ? restRowsResponse(req, [server.ride]) : lost()));
      await sendIt();
      await unknown();
      notOffered();
      online = true;
      await press(getButton(tr('ride.tip_check', { ns: 'web' })));
      await waitFor(() => expect(screenText()).toContain(tr('ride.thanks_tip', { ns: 'web' })));
      expect(server.posts('/rest/v1/rpc/add_tip')).toHaveLength(1);
    });
  });

  it('a raise of the fare', async () => {
    server.backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [
      { key: 'fare_raise_enabled', value: true }, { key: 'fare_raise_after_s', value: 45 }, { key: 'fare_raise_steps_pct', value: [10, 20, 30] },
      { key: 'fare_raise_max_pct', value: 50 }, { key: 'fare_raise_min_interval_s', value: 30 },
    ]));
    server.backend.onPath('/rest/v1/rpc/raise_ride_fare', () => json({ success: true, fare_cup: 1375, raise_pct: 10 }));
    const ride = { ...server.ride, created_at: new Date(Date.now() - 120_000).toISOString() };
    await renderScreen(FareRaiseCard, { ride, onRaised: () => undefined } as never);
    await twice(await waitFor(() => queryAllButtons(/10/)[0]!.closest('button')!));
    await waitFor(() => expect(server.posts('/rest/v1/rpc/raise_ride_fare').length).toBeGreaterThan(0));
    expect(server.posts('/rest/v1/rpc/raise_ride_fare')).toHaveLength(1);
    expect(server.posts('/rest/v1/rpc/raise_ride_fare')[0]).toMatchObject({ p_expected_fare_cup: 1250 });
  });

  describe('a raise of the fare whose answer is lost', () => {
    const mount = async () => {
      server.backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [
        { key: 'fare_raise_enabled', value: true }, { key: 'fare_raise_after_s', value: 45 }, { key: 'fare_raise_steps_pct', value: [10, 20, 30] },
        { key: 'fare_raise_max_pct', value: 50 }, { key: 'fare_raise_min_interval_s', value: 30 },
      ]));
      const ride = { ...server.ride, created_at: new Date(Date.now() - 120_000).toISOString() };
      let set!: (ride: unknown) => void;
      const read = vi.fn();
      function Host() {
        const [shown, setShown] = useState<unknown>(ride);
        set = setShown;
        return <FareRaiseCard ride={shown as never} onRaised={read} />;
      }
      await renderScreen(Host);
      const button = await waitFor(() => queryAllButtons(/10/)[0]!.closest('button')!);
      return { ride, button, read, move: (next: Record<string, unknown>) => act(async () => { set({ ...ride, ...next }); }) };
    };
    const text = (key: string, vars = {}) => tr(key, { ns: 'web', ...vars });

    it('is not offered again: it says that it checks, reads the ride and tells how it ended', async () => {
      server.backend.onPath('/rest/v1/rpc/raise_ride_fare', () => { throw new TypeError('Failed to fetch'); });
      const { button, read, move } = await mount();
      await press(button);
      await waitFor(() => expect(screenText()).toContain(text('track.fare_raise_unknown')));
      expect(screenText()).not.toContain(text('track.fare_raise_error_generic'));
      expect(read).toHaveBeenCalled();
      expect(queryAllButtons(/%/).every((b) => isDisabled(b))).toBe(true);
      await move({ fare_raise_pct: 10, fare_raise_cup: 125, estimated_fare_cup: 1375, fare_raised_at: new Date().toISOString() });
      await waitFor(() => expect(screenText()).toContain(text('track.fare_raise_done', { price: '1,375 CUP' })));
      expect(server.posts('/rest/v1/rpc/raise_ride_fare')).toHaveLength(1);
    });

    it('has failed only when the ride says so: with the ride out of reach for a minute it still checks', async () => {
      server.backend.onPath('/rest/v1/rpc/raise_ride_fare', () => { throw new TypeError('Failed to fetch'); });
      const { button, move } = await mount();
      server.backend.onPath('/rest/v1/rides', () => { throw new TypeError('Failed to fetch'); });
      await press(button);
      await waitFor(() => expect(screenText()).toContain(text('track.fare_raise_unknown')));
      const asked = () => server.backend.requests.filter((r) => r.path.startsWith('/rest/v1/rides')).length;
      const before = asked();
      const real = Date.now.bind(Date);
      vi.spyOn(Date, 'now').mockImplementation(() => real() + 60_000);
      await waitFor(() => expect(asked()).toBeGreaterThan(before));
      await flush();
      expect(screenText()).toContain(text('track.fare_raise_unknown'));
      expect(queryAllButtons(/%/).every((b) => isDisabled(b))).toBe(true);
      // The connection is back, and the raise is not on the ride: now it is known.
      server.backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...server.ride, fare_raise_cup: 0 }]));
      await waitFor(() => expect(screenText()).toContain(text('track.fare_raise_error_generic')), 8_000);
      expect(queryAllButtons(/%/).some((b) => !isDisabled(b))).toBe(true);
      // It was only late: what it said is corrected.
      await move({ fare_raise_pct: 10, fare_raise_cup: 125, estimated_fare_cup: 1375, fare_raised_at: new Date().toISOString() });
      await waitFor(() => expect(screenText()).toContain(text('track.fare_raise_done', { price: '1,375 CUP' })));
      expect(screenText()).not.toContain(text('track.fare_raise_error_generic'));
    });

    it('a refusal of the server can be tried again', async () => {
      server.backend.onPath('/rest/v1/rpc/raise_ride_fare', () => json({ code: 'P0001', message: 'no' }, { status: 400 }));
      const { button } = await mount();
      await press(button);
      await waitFor(() => expect(screenText()).toContain(text('track.fare_raise_error_generic')));
      expect(queryAllButtons(/%/).some((b) => !isDisabled(b))).toBe(true);
    });
  });

  it('a cancel', async () => {
    const SEARCH = { status: 'searching', driver_id: null, driver_redispatch_at: null };
    let canceled = 0;
    server.backend.onPath('/rest/v1/rpc/cancel_ride', () => json({ success: true, status: 'canceled' }));
    await renderScreen(CancelRideDialog, {
      rideId: RIDE_ID, userId: RIDER_ID, expected: SEARCH, current: SEARCH, cancelable: true, onClose: () => undefined,
      onCanceled: () => { canceled += 1; }, onVersionChanged: () => undefined, onReview: () => undefined,
    } as never);
    await twice(getButton(tr('ride.cancel_search_confirm', { ns: 'rider' })));
    await waitFor(() => expect(canceled).toBeGreaterThan(0));
    expect(server.posts('/rest/v1/rpc/cancel_ride')).toHaveLength(1);
    expect(canceled).toBe(1);
  });

  it('a rating', async () => {
    server.backend.onPath('/rest/v1/reviews', (req) => json(req.method === 'POST' ? { id: '1' } : []));
    await renderScreen(RateDriverCard, { rideId: RIDE_ID, reviewerId: RIDER_ID, driverUserId: DRIVER_USER_ID, driverName: 'Carlos Pérez' });
    await waitFor(() => expect(document.querySelectorAll('.rate-driver button, .rate-driver input').length).toBeGreaterThan(4));
    const stars = document.querySelectorAll<HTMLElement>('.rate-driver input[type="radio"], .rate-driver [role="radio"], .rate-driver button[aria-label]');
    await act(async () => { stars[4]!.click(); });
    await twice(getButton(tr('ride.submit_review', { ns: 'rider' })));
    await waitFor(() => expect(screenText()).toContain(tr('ride.review_thanks', { ns: 'rider' })));
    expect(server.posts('/rest/v1/reviews')).toHaveLength(1);
  });
});
