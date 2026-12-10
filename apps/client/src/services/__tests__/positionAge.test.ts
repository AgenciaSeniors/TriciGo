// ============================================================
// The age of the driver's position never says "recent" without proof (R9-04).
//
// A server that answers like get_driver_position in production, and random rides: phones with
// any clock, a driver who sends, stops, dies and comes back, a network that fails, a rider's
// phone that sleeps or has its clock set by hand. Whatever happens, an age of less than a
// minute has to be true.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPositionAge, momentAgo, type RidePoint } from '../positionAge';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const START = Date.parse('2026-12-10T15:00:00Z');

/** Repeatable random numbers (mulberry32). */
function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The server's clock is the fake timers'; only the phones' clocks are off. */
let elapsed = 0;
const serverNow = () => START + elapsed;
async function pass(ms: number) {
  elapsed += ms;
  await vi.advanceTimersByTimeAsync(ms);
}

function createServer(driverAhead: number) {
  const points: { recorded: number; received: number; thisRide: boolean }[] = [];
  let heartbeat = 0;
  const iso = (ms: number) => new Date(ms).toISOString();
  return {
    point({ ago = 0, thisRide = true } = {}) {
      const received = Math.floor(serverNow() - ago);
      points.push({ recorded: received + driverAhead, received, thisRide });
      heartbeat = received + 1;
    },
    beat() {
      heartbeat = Math.floor(serverNow());
    },
    /** get_driver_position: the last point less than a minute old by its own date, else the heartbeat. */
    position(): string {
      const last = points.filter((p) => p.recorded > serverNow() - MINUTE).sort((a, b) => b.recorded - a.recorded)[0];
      return iso(last ? last.recorded : heartbeat);
    },
    /** The ride's last point dated no later than the sample. */
    pointFor(sample: string): RidePoint | null {
      const p = points.filter((x) => x.thisRide && x.recorded <= Date.parse(sample)).sort((a, b) => b.recorded - a.recorded)[0];
      return p ? { recorded_at: iso(p.recorded), received_at: iso(p.received) } : null;
    },
    trueAge: () => serverNow() - Math.max(heartbeat, ...points.map((p) => p.received)),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  elapsed = 0;
});
afterEach(() => vi.useRealTimers());

describe('proof that the server heard from the driver', () => {
  const never = () => Promise.reject(new Error('503'));
  const iso = (ago: number, ahead = 0) => new Date(serverNow() - ago + ahead).toISOString();

  it('one change is not proof: it can be the last point giving way to the heartbeat', async () => {
    const age = createPositionAge(never, serverNow);
    age.answered('point', momentAgo());
    await pass(SECOND);
    age.answered('heartbeat', momentAgo());
    expect(age.ageMs()).toBeNull();
  });

  it('two changes are: something arrived after the poll before the first one', async () => {
    const age = createPositionAge(never, serverNow);
    age.answered('a', momentAgo());
    await pass(SECOND);
    age.answered('b', momentAgo());
    await pass(SECOND);
    age.answered('c', momentAgo());
    expect(age.ageMs()).toBe(2 * SECOND);
  });

  it('the first answers say nothing of when they arrived, even far apart', async () => {
    const age = createPositionAge(never, serverNow);
    age.answered('a', momentAgo());
    await pass(10 * MINUTE);
    age.answered('b', momentAgo());
    await pass(SECOND);
    age.answered('c', momentAgo());
    expect(age.ageMs()).toBeGreaterThanOrEqual(10 * MINUTE);
  });

  it('the server is asked again, waiting longer each time, until it answers', async () => {
    const asked: number[] = [];
    let up = false;
    const age = createPositionAge(async () => {
      asked.push(elapsed / SECOND);
      if (!up) throw new Error('503');
      return old;
    }, serverNow);
    const old = { recorded_at: iso(120 * SECOND, HOUR), received_at: iso(120 * SECOND) };
    age.answered(old.recorded_at, momentAgo());
    for (let i = 0; i < 60; i++) {
      void age.ask();
      await pass(SECOND);
    }
    expect(asked).toEqual([0, 1, 3, 7, 15, 30, 45]);
    expect(age.ageMs()).toBeNull();
    up = true;
    for (let i = 0; i < 20; i++) {
      void age.ask();
      await pass(SECOND);
    }
    expect(asked).toHaveLength(8);
    expect(age.ageMs()).toBeGreaterThanOrEqual(120 * SECOND);
  });

  it('a question with no answer is given up after 3 seconds', async () => {
    const age = createPositionAge(() => new Promise(() => {}), serverNow);
    age.answered('a', momentAgo());
    void age.ask();
    await pass(2_900);
    expect(age.hasAnswer()).toBe(false);
    await pass(200);
    expect(age.hasAnswer()).toBe(true);
    expect(age.ageMs()).toBeNull();
  });

  it("the time grows when the phone's clock is set back, and when its steady clock slept", async () => {
    const now = { recorded_at: iso(0), received_at: iso(0) };
    const age = createPositionAge(async () => now, serverNow);
    age.answered(now.recorded_at, momentAgo());
    await age.ask();
    await pass(90 * SECOND);
    vi.setSystemTime(START - HOUR);
    expect(age.ageMs()).toBe(90 * SECOND);

    const steady = performance.now();
    const later = { recorded_at: iso(0), received_at: iso(0) };
    const slept = createPositionAge(async () => later, serverNow);
    slept.answered(later.recorded_at, momentAgo());
    await slept.ask();
    const clock = vi.spyOn(performance, 'now').mockReturnValue(steady);
    vi.setSystemTime(START - HOUR + 10 * MINUTE);
    expect(slept.ageMs()).toBe(10 * MINUTE);
    clock.mockRestore();
  });
});

describe("the server's word", () => {
  const ageOf = async (sample: string, point: RidePoint | null) => {
    const age = createPositionAge(async () => point, serverNow);
    age.answered(sample, momentAgo());
    await age.ask();
    return age.ageMs();
  };
  const at = (ago: number, ahead = 0) => new Date(serverNow() - ago + ahead).toISOString();

  it("a point of the ride: when the server got it, whatever the driver's clock says", async () => {
    for (const ahead of [0, HOUR, -50 * SECOND]) {
      expect(await ageOf(at(120 * SECOND, ahead), { recorded_at: at(120 * SECOND, ahead), received_at: at(120 * SECOND) })).toBe(120 * SECOND);
    }
  });

  it('not a point, in a ride that has them: the heartbeat, dated by the server', async () => {
    expect(await ageOf(at(20 * SECOND), { recorded_at: at(150 * SECOND), received_at: at(150 * SECOND) })).toBe(20 * SECOND);
  });

  it("not a point, in a ride without any: it can be the previous ride's, so its date proves nothing", async () => {
    expect(await ageOf(at(20 * SECOND), null)).toBeNull();
  });

  it('a point from before received_at existed proves nothing', async () => {
    expect(await ageOf(at(5 * SECOND), { recorded_at: at(5 * SECOND), received_at: null })).toBeNull();
  });
});

describe('random rides', () => {
  const clocks = [0, HOUR, -HOUR, 5 * MINUTE, 40 * SECOND, -40 * SECOND, -55 * SECOND];
  const words = ['always', 'fails once', 'fails five times', 'one in three', 'never'] as const;

  it.each(words.flatMap((word) => clocks.map((ahead) => [word, ahead / SECOND, ahead] as const)))(
    'received_at %s, the driver %s s ahead: an age under a minute is always true',
    async (word, _label, ahead) => {
      let proven = 0;
      for (let seed = 1; seed <= 6; seed++) {
        const rnd = random(seed * 1_000 + ahead / SECOND + words.indexOf(word));
        const server = createServer(ahead);
        let asks = 0;
        const answers = () =>
          word === 'always' || (word === 'fails once' && asks > 1) || (word === 'fails five times' && asks > 5) ||
          (word === 'one in three' && rnd() < 1 / 3);
        const age = createPositionAge(async (sample) => {
          asks += 1;
          await new Promise((r) => setTimeout(r, rnd() * 800));
          if (!answers()) throw new Error('503');
          return server.pointFor(sample);
        }, serverNow);

        // The ride opens on an old point, of this ride or of the driver's previous one.
        server.point({ ago: rnd() * 6 * MINUTE, thisRide: rnd() < 0.5 });
        let sends = rnd() < 0.5;
        let online = true;
        for (let s = 0; s < 400; s++) {
          if (rnd() < 0.015) sends = !sends;
          if (rnd() < 0.02) online = !online;
          if (sends && rnd() < 0.5) server.point();
          if (sends && rnd() < 0.02) server.beat();
          // The rider's clock set by hand, or the phone asleep for a while.
          if (rnd() < 0.003) vi.setSystemTime(Date.now() + (rnd() < 0.5 ? HOUR : -HOUR));
          if (rnd() < 0.003) await pass(rnd() * 5 * MINUTE);

          const sentAt = momentAgo();
          void age.ask();
          const answer = online ? server.position() : null;
          await pass(rnd() * 400);
          if (answer) age.answered(answer, sentAt);
          await pass(600);

          const known = age.ageMs();
          if (known != null && known <= MINUTE) {
            proven += 1;
            expect(server.trueAge(), `seed ${seed}, second ${s}`).toBeLessThanOrEqual(known + 5);
          }
        }
      }
      // And it does say so when it is: not a rule that always answers "unknown".
      expect(proven).toBeGreaterThan(200);
    },
  );
});
