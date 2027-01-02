import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { DriverAcceptedBroadcast, SearchingDriverPresence } from '@tricigo/types';

// presenceService against a fake Supabase client whose channels behave like realtime-js 2.99.1:
// track() and untrack() reject when the channel has never joined (RealtimeChannel._push throws
// "tried to push 'presence' to '…' before joining"), and the channel only joins after
// realtime.setAuth() resolves and subscribe() reports SUBSCRIBED.
//
// track, untrack and send are plain functions that only record their calls in a vi.fn: a vi.fn that
// returns a promise attaches its own handlers to it (to record the settled result), so a
// rejection it returns would never count as unhandled and the check after each test would pass.
//
// Sentry TRICIGO-MOBILE-16 (driver app 1.8.1, 39 events, 13 people): the offer card re-runs its
// presence effect on every GPS fix, so it left the channel (untrack) before setAuth() had even
// resolved, and the rejection went unhandled. The pending setAuth().then() then subscribed the
// channel that had already been removed.

interface FakeChannel {
  topic: string;
  state: 'closed' | 'joined';
  joinedOnce: boolean;
  subscribeCb: ((status: string, err?: Error) => void) | null;
  subscribe: ReturnType<typeof vi.fn>;
  track: (presence: unknown) => Promise<string>;
  untrack: () => Promise<string>;
  /** Records each track() call. */
  tracked: Mock<(presence: unknown) => void>;
  /** Records each untrack() call. */
  untracked: Mock<() => void>;
  /** The next push rejects with this, like a push that times out or a socket that throws. */
  failNextPush: string | null;
  send: (message: unknown) => Promise<string>;
  /** Records each send() call. */
  sent: Mock<(message: unknown) => void>;
  on: ReturnType<typeof vi.fn>;
  presenceState: () => Record<string, unknown[]>;
}

const fake = vi.hoisted(() => ({
  channels: [] as unknown[],
  created: [] as unknown[],
  auths: [] as Array<{ resolve: () => void }>,
  /** Every channel removeChannel() was called with. */
  removals: [] as unknown[],
  /** removeChannel() rejects, like a socket that throws while it sends phx_leave. */
  failRemovals: false,
}));

function newChannel(topic: string): FakeChannel {
  // async, like RealtimeChannel.track/untrack: a throw in _push becomes a rejection.
  const push = async () => {
    if (!ch.joinedOnce) throw `tried to push 'presence' to '${topic}' before joining`;
    if (ch.failNextPush) {
      const reason = ch.failNextPush;
      ch.failNextPush = null;
      throw reason;
    }
    return 'ok';
  };
  const ch: FakeChannel = {
    topic,
    state: 'closed',
    joinedOnce: false,
    subscribeCb: null,
    subscribe: vi.fn((cb: (status: string, err?: Error) => void) => {
      ch.joinedOnce = true;
      ch.subscribeCb = cb;
      return ch;
    }),
    track: (presence: unknown) => {
      ch.tracked(presence);
      return push();
    },
    untrack: () => {
      ch.untracked();
      return push();
    },
    tracked: vi.fn(),
    untracked: vi.fn(),
    failNextPush: null,
    send: (message: unknown) => {
      ch.sent(message);
      return push();
    },
    sent: vi.fn(),
    on: vi.fn(() => ch),
    presenceState: () => ({}),
  };
  return ch;
}

vi.mock('../../client', () => ({
  getSupabaseClient: () => ({
    // Like RealtimeClient.channel: an open channel with the same topic is reused.
    channel: (name: string) => {
      const topic = `realtime:${name}`;
      const open = (fake.channels as FakeChannel[]).find((c) => c.topic === topic);
      if (open) return open;
      const ch = newChannel(topic);
      fake.channels.push(ch);
      fake.created.push(ch);
      return ch;
    },
    removeChannel: async (ch: FakeChannel) => {
      fake.removals.push(ch);
      if (fake.failRemovals) throw 'socket closed while leaving';
      fake.channels = (fake.channels as FakeChannel[]).filter((c) => c !== ch);
      ch.state = 'closed';
      return 'ok';
    },
    realtime: {
      setAuth: () => new Promise<void>((resolve) => fake.auths.push({ resolve })),
    },
  }),
}));

import { presenceService } from '../presence.service';

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => unhandled.push(reason);
beforeAll(() => process.on('unhandledRejection', onUnhandled));
afterAll(() => process.off('unhandledRejection', onUnhandled));

// Kept from before any test fakes the timers, so flush() always lets real time pass.
const realSetTimeout = setTimeout;
const flush = () => new Promise((r) => realSetTimeout(r, 0));
const created = () => fake.created as FakeChannel[];
const presence = (lat: number): SearchingDriverPresence => ({
  driverId: 'd1',
  name: 'Ana',
  avatarUrl: null,
  vehicleType: 'moto_standard',
  rating: 4.9,
  location: { latitude: lat, longitude: -82.3 },
  joinedAt: 1,
});
const authorize = async () => {
  for (const a of fake.auths.splice(0)) a.resolve();
  await flush();
};
const join = (ch: FakeChannel) => {
  ch.state = 'joined';
  ch.subscribeCb?.('SUBSCRIBED');
};

beforeEach(() => {
  fake.failRemovals = false;
  presenceService.cleanupAll();
  fake.channels = [];
  fake.created = [];
  fake.auths = [];
  fake.removals = [];
  unhandled.length = 0;
});
afterEach(async () => {
  await flush();
  await flush();
  expect(unhandled).toEqual([]);
});

describe('presenceService, driver side', () => {
  it('tracks the presence once the channel has joined', async () => {
    presenceService.joinRideSearch('r1', presence(23.1));
    await authorize();
    const [ch] = created();
    expect(ch!.subscribe).toHaveBeenCalledTimes(1);
    expect(ch!.tracked).not.toHaveBeenCalled();
    join(ch!);
    expect(ch!.tracked).toHaveBeenCalledExactlyOnceWith(presence(23.1));
  });

  it('leaving before the socket is authorized pushes nothing and never joins the channel', async () => {
    presenceService.joinRideSearch('r1', presence(23.1));
    presenceService.leaveRideSearch('r1');
    await authorize();
    const [ch] = created();
    expect(ch!.untracked).not.toHaveBeenCalled();
    expect(ch!.subscribe).not.toHaveBeenCalled();
  });

  it('a second join before the channel joined waits, and tracks the latest presence', async () => {
    presenceService.joinRideSearch('r1', presence(23.1));
    presenceService.joinRideSearch('r1', presence(23.2));
    const [ch] = created();
    expect(ch!.tracked).not.toHaveBeenCalled();
    await authorize();
    join(ch!);
    expect(ch!.tracked).toHaveBeenCalledExactlyOnceWith(presence(23.2));
  });

  it('a join on a joined channel tracks right away', async () => {
    presenceService.joinRideSearch('r1', presence(23.1));
    await authorize();
    const [ch] = created();
    join(ch!);
    presenceService.joinRideSearch('r1', presence(23.3));
    expect(ch!.tracked).toHaveBeenLastCalledWith(presence(23.3));
  });

  it('leaving a joined channel untracks and removes it', async () => {
    presenceService.joinRideSearch('r1', presence(23.1));
    await authorize();
    const [ch] = created();
    join(ch!);
    presenceService.leaveRideSearch('r1');
    expect(ch!.untracked).toHaveBeenCalledTimes(1);
    expect(fake.channels).toEqual([]);
  });

  it('a SUBSCRIBED that arrives after leaving tracks nothing', async () => {
    presenceService.joinRideSearch('r1', presence(23.1));
    await authorize();
    const [ch] = created();
    presenceService.leaveRideSearch('r1');
    join(ch!);
    expect(ch!.tracked).not.toHaveBeenCalled();
  });

  it('a presence push that fails is not left unhandled', async () => {
    presenceService.joinRideSearch('r1', presence(23.1));
    await authorize();
    const [ch] = created();
    ch!.failNextPush = 'timed out';
    join(ch!);
    expect(ch!.tracked).toHaveBeenCalledTimes(1);
    ch!.failNextPush = 'timed out';
    presenceService.leaveRideSearch('r1');
    expect(ch!.untracked).toHaveBeenCalledTimes(1);
  });

  it('the offer card leaving and joining again on a new GPS fix keeps one live channel', async () => {
    presenceService.joinRideSearch('r1', presence(23.1));
    presenceService.leaveRideSearch('r1');
    presenceService.joinRideSearch('r1', presence(23.2));
    await authorize();
    const [first, second] = created();
    expect(first!.subscribe).not.toHaveBeenCalled();
    expect(second!.subscribe).toHaveBeenCalledTimes(1);
    join(second!);
    expect(second!.tracked).toHaveBeenCalledExactlyOnceWith(presence(23.2));
  });
});

describe('presenceService, rider side', () => {
  it('unsubscribing before the socket is authorized never joins the channel', async () => {
    presenceService.subscribeToSearchingDrivers('r1', vi.fn(), vi.fn());
    presenceService.unsubscribeSearch('r1');
    await authorize();
    expect(created()[0]!.subscribe).not.toHaveBeenCalled();
  });

  it('subscribes once the socket is authorized', async () => {
    presenceService.subscribeToSearchingDrivers('r1', vi.fn(), vi.fn());
    await authorize();
    expect(created()[0]!.subscribe).toHaveBeenCalledTimes(1);
  });

  // TG-107: the searching screen hides "Pide ayuda" while a driver has the offer open. A channel
  // that dropped keeps its last presence state, so it would hide the button with nobody looking.
  it.each(['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'])('forgets who was looking when the channel reports %s', async (status) => {
    const onSync = vi.fn();
    presenceService.subscribeToSearchingDrivers('r1', onSync, vi.fn());
    await authorize();
    const report = created()[0]!.subscribe.mock.calls[0]![0] as (status: string, err?: Error) => void;
    report('SUBSCRIBED');
    expect(onSync).not.toHaveBeenCalled();
    report(status);
    expect(onSync).toHaveBeenCalledExactlyOnceWith([]);
  });
});

describe('presenceService, the accept broadcast', () => {
  const accepted: DriverAcceptedBroadcast = {
    type: 'driver_accepted',
    driverId: 'd1',
    name: 'Ana',
    avatarUrl: null,
    vehicleType: 'moto_standard',
    rating: 4.9,
    location: { latitude: 23.1, longitude: -82.3 },
    vehicleMake: null,
    vehicleModel: null,
    vehicleColor: null,
    vehiclePlate: null,
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a temporary channel whose removal fails after the broadcast is not left unhandled', async () => {
    fake.failRemovals = true;
    presenceService.broadcastDriverAccepted('r1', accepted);
    await authorize();
    const [ch] = created();
    join(ch!);
    expect(ch!.sent).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10_000);
    expect(fake.removals).toEqual([ch]);
  });

  it('a temporary channel that never joins, and whose removal fails, is not left unhandled', async () => {
    fake.failRemovals = true;
    presenceService.broadcastDriverAccepted('r1', accepted);
    await authorize();
    const [ch] = created();
    vi.advanceTimersByTime(10_000);
    expect(ch!.sent).not.toHaveBeenCalled();
    expect(fake.removals).toEqual([ch]);
  });

  it('a broadcast that fails on the temporary channel is not left unhandled', async () => {
    presenceService.broadcastDriverAccepted('r1', accepted);
    await authorize();
    const [ch] = created();
    ch!.failNextPush = 'socket closed';
    join(ch!);
    expect(ch!.sent).toHaveBeenCalledTimes(1);
  });

  it('a broadcast that fails on the open channel is not left unhandled', async () => {
    presenceService.joinRideSearch('r1', presence(23.1));
    await authorize();
    const [ch] = created();
    join(ch!);
    ch!.failNextPush = 'socket closed';
    presenceService.broadcastDriverAccepted('r1', accepted);
    expect(ch!.sent).toHaveBeenCalledTimes(1);
  });
});
