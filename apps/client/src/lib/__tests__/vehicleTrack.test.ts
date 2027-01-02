// ============================================================
// Where the driver's vehicle is drawn, sample by sample (TG-8).
// ============================================================

import { describe, expect, it } from 'vitest';
import { haversineDistance, type GeoPoint } from '@tricigo/utils';
import { DOUBT_MS, glideTo, headingAt, pointAt, routePath, trackVehicle, type VehicleTrack } from '../vehicleTrack';

// A trip in Centro Habana with a corner: north along Galiano, then west along Neptuno.
const START: GeoPoint = { latitude: 23.1330, longitude: -82.3640 };
const CORNER: GeoPoint = { latitude: 23.1385, longitude: -82.3640 };
const END: GeoPoint = { latitude: 23.1385, longitude: -82.3760 };
const PATH = routePath([START, CORNER, END])!;
const TO_CORNER = haversineDistance(START, CORNER);

/** Metres to degrees, close enough in a city. */
const north = (p: GeoPoint, m: number): GeoPoint => ({ ...p, latitude: p.latitude + m / 111_320 });
const east = (p: GeoPoint, m: number): GeoPoint => ({ ...p, longitude: p.longitude + m / (111_320 * Math.cos((p.latitude * Math.PI) / 180)) });

/** Runs samples three seconds apart. */
function drive(samples: Array<{ position: GeoPoint; heading?: number | null }>, path = PATH as typeof PATH | null, from: VehicleTrack | null = null) {
  let track = from;
  let at = from?.at ?? 0;
  for (const s of samples) {
    at += 3_000;
    track = trackVehicle(track, { position: s.position, heading: s.heading ?? null, at }, path);
  }
  return track!;
}

describe('on the line', () => {
  it('the vehicle is drawn on the street the phone is a few metres away from', () => {
    const track = drive([{ position: east(pointAt(PATH, 200), 12) }]);
    expect(haversineDistance(track.position, pointAt(PATH, 200))).toBeLessThan(1);
    expect(track.heading).toBeCloseTo(0, 0);
  });

  it('what is behind ends under the vehicle, on every metre of the way and through the corner', () => {
    let track: VehicleTrack | null = null;
    for (let m = 0, at = 0; m <= PATH.lengthM; m += 7, at += 1_000) {
      // The phone wanders up to 15 m around the street.
      const noise = 15 * Math.sin(m * 1.7);
      track = trackVehicle(track, { position: east(north(pointAt(PATH, m), noise / 2), noise), heading: 0, at }, PATH);
      expect(track!.alongM).toBe(track!.behindM);
      expect(haversineDistance(track!.position, pointAt(PATH, track!.behindM))).toBeLessThan(0.01);
    }
    expect(track!.behindM).toBeGreaterThan(PATH.lengthM - 30);
  });

  it('turns through the corner instead of flipping at the vertex', () => {
    expect(headingAt(PATH, TO_CORNER - 10)).toBeCloseTo(0, 0);
    const middle = headingAt(PATH, TO_CORNER);
    expect(middle).toBeGreaterThan(300);
    expect(middle).toBeLessThan(330);
    expect(headingAt(PATH, TO_CORNER + 10)).toBeCloseTo(270, 0);
    expect(headingAt(PATH, 0)).toBeCloseTo(0, 0);
    expect(headingAt(PATH, PATH.lengthM)).toBeCloseTo(270, 0);
  });

  it('does not go back with GPS noise: nothing already driven is drawn again', () => {
    const there = drive([{ position: pointAt(PATH, 300) }]);
    const noisy = drive([{ position: pointAt(PATH, 270) }], PATH, there);
    expect(noisy.behindM).toBeCloseTo(there.behindM, 3);
  });

  it('on a street driven out and back, the trip bar says which pass this is', () => {
    const TURN = north(START, 600);
    const outAndBack = routePath([START, TURN, START, east(START, 400)])!;
    const here = north(START, 200);
    const out = trackVehicle(null, { position: here, heading: null, at: 0 }, outAndBack, 180 / outAndBack.lengthM)!;
    expect(out.behindM).toBeCloseTo(200, -1);
    expect(out.heading).toBeCloseTo(0, 0);
    const back = trackVehicle(null, { position: here, heading: null, at: 0 }, outAndBack, 980 / outAndBack.lengthM)!;
    expect(back.behindM).toBeCloseTo(1_000, -1);
    expect(back.heading).toBeCloseTo(180, 0);
  });

  it('the pass that the trip bar says one moment after the line is the good one', () => {
    // The bar measures a new line after it is drawn: the first look at it is a guess.
    const TURN = north(START, 600);
    const outAndBack = routePath([START, TURN, START, east(START, 400)])!;
    const here = { position: north(START, 200), heading: null };
    const guess = trackVehicle(null, { ...here, at: 0 }, outAndBack, null)!;
    const told = trackVehicle(guess, { ...here, at: 100 }, outAndBack, 1_000 / outAndBack.lengthM)!;
    expect(told.behindM).toBeCloseTo(1_000, -1);
    expect(told.heading).toBeCloseTo(180, 0);
    // From there on the vehicle counts by itself: the bar rounds, and goes one position behind.
    const later = trackVehicle(told, { position: north(START, 150), heading: null, at: 3_000 }, outAndBack, 1_000 / outAndBack.lengthM)!;
    expect(later.behindM).toBeCloseTo(1_050, -1);
  });

  // The step between two positions, and how far down the street of the stop the last one before turning came.
  it.each([[10, 1_000, 600], [30, 3_000, 600], [30, 3_000, 560], [60, 5_000, 560], [110, 10_000, 560], [150, 12_000, 560]])(
    'coming back from a stop by the same street, a position every %i m: the street already driven is not drawn again', (step, ms, last) => {
      const outAndBack = routePath([START, north(START, 600), START, east(START, 400)])!;
      const drives = [];
      for (let m = 0; m < last; m += step) drives.push(m);
      for (let m = 1_200 - last; m <= 1_250; m += step) drives.push(m);
      let track: VehicleTrack | null = null;
      let furthest = 0;
      let bar = 0;
      drives.forEach((m, i) => {
        const at = i * ms;
        const position = pointAt(outAndBack, m);
        // The bar measures a position one render after the map gets it.
        for (const hint of [bar, m / outAndBack.lengthM]) track = trackVehicle(track, { position, heading: null, at }, outAndBack, hint);
        bar = m / outAndBack.lengthM;
        // The phone's noise at a light, not a street of 600 metres.
        expect(track!.behindM).toBeGreaterThanOrEqual(furthest - 5);
        furthest = Math.max(furthest, track!.behindM);
        if (m > 800) {
          expect(track!.behindM).toBeCloseTo(m, -1);
          if (m > 810 && m < 1_190) expect(track!.heading).toBeCloseTo(180, 0);
        }
      });
    },
  );

  it('one position beside a U-turn, which moves the bar to the other side of the avenue, does not turn the vehicle around', () => {
    // Out by one side and back by the other, 20 m apart; the phone is 12 m to the side 60 m before the turn.
    const TURN = north(START, 600);
    const avenue = routePath([START, TURN, east(TURN, 20), east(START, 20)])!;
    let track: VehicleTrack | null = null;
    [480, 500, 520, 540, 560, 580].forEach((m, i) => {
      const beside = m === 540;
      const position = beside ? east(north(START, m), 12) : north(START, m);
      const bar = beside ? 680 : m;
      for (const hint of [m - 20, bar]) track = trackVehicle(track, { position, heading: null, at: i * 3_000 }, avenue, hint / avenue.lengthM);
      expect(track!.behindM).toBeCloseTo(m, -1);
      expect(track!.heading).toBeCloseTo(0, 0);
    });
  });

  it('the bar does not move the vehicle to a stretch where the phone is not', () => {
    const there = drive([{ position: pointAt(PATH, 300) }]);
    const next = trackVehicle(there, { position: pointAt(PATH, 330), heading: 0, at: there.at + 3_000 }, PATH, 0.9)!;
    expect(next.behindM).toBeCloseTo(330, -1);
  });

  it('a new line for the same place starts at the vehicle', () => {
    const before = drive([{ position: pointAt(PATH, 300) }]);
    const live = routePath([pointAt(PATH, 290), CORNER, END])!;
    const after = trackVehicle(before, { position: pointAt(PATH, 300), heading: null, at: before.at }, live)!;
    expect(after.behindM).toBeCloseTo(10, 0);
    expect(haversineDistance(after.position, before.position)).toBeLessThan(1);
    // Also when the line changes and there is no new sample.
    const same = trackVehicle(before, null, live)!;
    expect(same.behindM).toBeCloseTo(10, 0);
  });
});

// Cross-review of #2074 (rider-map-v4, B1): going back up to 100 metres was always taken for GPS noise, so a
// driver who turned around left the vehicle standing where it was, looking the other way.
describe('going back along the street', () => {
  /** One position a second at these metres of the line, from a vehicle that came driving to the first of them. */
  function ride(metres: number[], { heading = null as number | null, side = 0, from = null as VehicleTrack | null } = {}) {
    const seen: VehicleTrack[] = [];
    let track = from ?? drive([{ position: pointAt(PATH, metres[0]! - 30) }, { position: pointAt(PATH, metres[0]!) }]);
    let at = track.at;
    for (const m of metres.slice(from ? 0 : 1)) {
      at += 1_000;
      track = trackVehicle(track, { position: east(pointAt(PATH, m), side), heading, at, now: at }, PATH)!;
      seen.push(track);
    }
    return seen;
  }
  const every = (from: number, to: number, step: number) =>
    Array.from({ length: Math.floor(Math.abs(to - from) / step) + 1 }, (_, i) => from + Math.sign(to - from) * i * step);
  const stay = (m: number, seconds: number) => Array.from({ length: seconds }, () => m);
  // 500 metres is on the first street, that goes north.
  const STEPS = [4, 10, 15, 25];

  it.each(STEPS)('90 metres back in steps of %i: the vehicle goes back with the driver and looks where it goes', (step) => {
    const back = every(500, 410, step);
    const end = back.at(-1)!;
    const seen = ride([...back, ...stay(end, 60)]);
    // It is not a second late more than it takes to know it is not a jump.
    back.slice(1).forEach((m, i) => expect(seen[i]!.alongM! - m).toBeLessThanOrEqual(30 + 2 * step + 0.5));
    const last = seen.at(-1)!;
    expect(last.behindM).toBeCloseTo(end, 0);
    expect(haversineDistance(last.position, pointAt(PATH, end))).toBeLessThan(1);
    expect(last.heading).toBeCloseTo(180, 0);
  });

  it.each(STEPS)('when the phone says it looks the other way, it goes back sooner (steps of %i)', (step) => {
    const back = every(500, 410, step);
    const seen = ride(back, { heading: 180 });
    back.slice(1).forEach((m, i) => expect(seen[i]!.alongM! - m).toBeLessThanOrEqual(8 + 2 * step + 0.5));
    expect(seen.at(-1)!.behindM).toBeCloseTo(back.at(-1)!, 0);
    expect(seen.at(-1)!.heading).toBeCloseTo(180, 0);
  });

  it.each(STEPS)('and once it goes on again, it follows and looks ahead again (steps of %i)', (step) => {
    const back = ride([...every(500, 410, step)]).at(-1)!;
    const on = ride([...every(back.behindM + step, 560, step), ...stay(560, 3)], { from: back }).at(-1)!;
    expect(on.behindM).toBeCloseTo(560, 0);
    expect(on.heading).toBeCloseTo(0, 0);
  });

  it.each([40, 70, 99, 120])('one position %i metres back, taken back by the next one, is a jump of the GPS', (jump) => {
    for (const heading of [null, 0, 180]) {
      const [there, after] = ride([500, 500 - jump, 506], { heading });
      expect(there!.behindM).toBeCloseTo(500, 0);
      expect(there!.heading).toBeCloseTo(0, 0);
      expect(after!.behindM).toBeCloseTo(506, 0);
      expect(after!.heading).toBeCloseTo(0, 0);
    }
  });

  it('nor do two of them, with a good one in between', () => {
    const seen = ride([500, 430, 505, 440, 510, 450, 515]);
    for (const track of seen) expect(track.behindM).toBeGreaterThanOrEqual(499.5);
    expect(seen.at(-1)!.behindM).toBeCloseTo(515, 0);
  });

  it('one position back and nothing else for a while: that is where the driver is', () => {
    const [one] = ride([500, 430]);
    const position = pointAt(PATH, 430);
    // The map looks at it again by itself, because the same position is not sent twice.
    const held = trackVehicle(one!, { position: one!.fix, heading: null, at: one!.at, now: one!.at + 1_000 }, PATH)!;
    expect(held.behindM).toBeCloseTo(500, 0);
    const later = trackVehicle(held, { position: one!.fix, heading: null, at: one!.at, now: one!.at + DOUBT_MS }, PATH)!;
    expect(haversineDistance(later.position, position)).toBeLessThan(1);
    // One position does not say that it turned around.
    expect(later.heading).toBeCloseTo(0, 0);
  });

  it('looking at the same position again is not another position', () => {
    let [track] = ride([500, 450]);
    for (let i = 1; i <= 6; i++) track = trackVehicle(track!, { position: track!.fix, heading: null, at: track!.at, now: track!.at + i * 100 }, PATH)!;
    expect(track!.behindM).toBeCloseTo(500, 0);
  });

  it('a few metres back that last are followed too, without turning the vehicle around', () => {
    const last = ride([...every(500, 480, 4), ...stay(480, 30)]).at(-1)!;
    // Nearer than what counts as a movement.
    expect(Math.abs(last.behindM - 480)).toBeLessThan(8.5);
    expect(last.heading).toBeCloseTo(0, 0);
  });

  it('while it waits at a light the phone wanders 15 metres up and down, and the vehicle stands still', () => {
    // Two minutes, slow and quick at once, as a phone does between buildings.
    const wander = Array.from({ length: 120 }, (_, i) => 500 + 9 * Math.sin(i / 9) + 6 * Math.sin(i * 1.9));
    const seen = ride([500, ...wander], { side: 10 });
    for (const track of seen) {
      expect(Math.abs(track.behindM - 500)).toBeLessThan(16);
      expect(track.heading).toBeCloseTo(0, 0);
    }
    const moves = seen.filter((track, i) => i > 0 && Math.abs(track.behindM - seen[i - 1]!.behindM) > 1).length;
    expect(moves).toBeLessThanOrEqual(12);
  });

  it('the way back is driven along the street, looking back', () => {
    const [before, after] = ride(every(500, 410, 15)).slice(-2);
    const glide = glideTo(before!, after!)!;
    expect(glide(0.5).behindM).toBeCloseTo((before!.behindM + after!.behindM) / 2, 0);
    expect(glide(0.5).heading).toBeCloseTo(180, 0);
  });
});

describe('the position kept on the phone', () => {
  it('gives way at once to the first one that arrives, however far it is', () => {
    const kept = trackVehicle(null, { position: START, heading: null, at: 0, cached: true }, null)!;
    const live = trackVehicle(kept, { position: north(START, 2_500), heading: null, at: 1_000 }, null)!;
    expect(haversineDistance(live.position, START)).toBeGreaterThan(2_400);
    expect(live.doubt).toBeNull();
  });

  it('and one that says the same place counts as live from then on', () => {
    const kept = trackVehicle(null, { position: START, heading: null, at: 0, cached: true }, null)!;
    const live = trackVehicle(kept, { position: START, heading: null, at: 1_000 }, null)!;
    const jump = trackVehicle(live, { position: north(START, 2_500), heading: null, at: 2_000 }, null)!;
    expect(haversineDistance(jump.position, START)).toBeLessThan(1);
    expect(jump.doubt).not.toBeNull();
  });
});

describe('off the line', () => {
  it('a detour is drawn where the phone is, and the line does not come back', () => {
    const on = drive([{ position: pointAt(PATH, 300) }]);
    const off = drive([{ position: east(pointAt(PATH, 320), 90), heading: 80 }], PATH, on);
    expect(off.alongM).toBeNull();
    expect(off.behindM).toBeCloseTo(300, 0);
    expect(haversineDistance(off.position, east(pointAt(PATH, 320), 90))).toBeLessThan(1);
  });

  it('a line the vehicle never touched is cut where the trip bar says, not drawn whole', () => {
    const track = trackVehicle(null, { position: east(pointAt(PATH, 400), 120), heading: 10, at: 0 }, PATH, 0.4)!;
    expect(track.alongM).toBeNull();
    expect(track.behindM).toBeCloseTo(0.4 * PATH.lengthM, 3);
  });
});

describe('where the vehicle looks', () => {
  it('keeps looking east when it stops and the server says 0', () => {
    const moving = drive([{ position: START, heading: 90 }, { position: east(START, 40), heading: 92 }], null);
    expect(moving.heading).toBeCloseTo(91, 0);
    for (const heading of [0, -1, null, Number.NaN]) {
      const stopped = drive([{ position: east(START, 42), heading }], null, moving);
      expect(stopped.heading).toBe(moving.heading);
    }
  });

  it('without a heading, it looks where it went', () => {
    const track = drive([{ position: START, heading: 90 }, { position: north(START, -60), heading: 0 }], null);
    expect(track.heading).toBeCloseTo(180, 0);
  });

  it('north is still north: the movement says it', () => {
    const track = drive([{ position: START, heading: 90 }, { position: north(START, 60), heading: 0 }], null);
    expect(track.heading).toBeCloseTo(0, 0);
  });

  it('nothing said it yet: no invented heading', () => {
    expect(drive([{ position: START, heading: 0 }], null).heading).toBeNull();
  });
});

describe('a sample that cannot be true', () => {
  it('one jump of 600 m is not drawn and does not eat the route', () => {
    const on = drive([{ position: pointAt(PATH, 200) }]);
    const jumped = trackVehicle(on, { position: pointAt(PATH, 900), heading: null, at: on.at + 1_000 }, PATH)!;
    expect(jumped.behindM).toBeCloseTo(200, 0);
    expect(jumped.doubt).not.toBeNull();
    const back = trackVehicle(jumped, { position: pointAt(PATH, 215), heading: null, at: on.at + 4_000 }, PATH)!;
    expect(back.behindM).toBeCloseTo(215, 0);
    expect(back.doubt).toBeNull();
  });

  it('the second sample from there is believed', () => {
    const on = drive([{ position: pointAt(PATH, 200) }]);
    const jumped = trackVehicle(on, { position: pointAt(PATH, 900), heading: null, at: on.at + 1_000 }, PATH)!;
    const again = trackVehicle(jumped, { position: pointAt(PATH, 912), heading: null, at: on.at + 4_000 }, PATH)!;
    expect(again.behindM).toBeCloseTo(912, 0);
  });

  it('and so is the first one when nothing else comes', () => {
    const on = drive([{ position: pointAt(PATH, 200) }]);
    const position = pointAt(PATH, 900);
    const jumped = trackVehicle(on, { position, heading: null, at: on.at + 1_000 }, PATH)!;
    const later = trackVehicle(jumped, { position, heading: null, at: on.at + 1_000 + DOUBT_MS }, PATH)!;
    expect(later.behindM).toBeCloseTo(900, 0);
  });

  it('a long time without samples is not a jump', () => {
    const on = drive([{ position: pointAt(PATH, 100) }]);
    const later = trackVehicle(on, { position: pointAt(PATH, 1_100), heading: null, at: on.at + 60_000 }, PATH)!;
    expect(later.behindM).toBeCloseTo(1_100, 0);
  });

  it('a position that is not a number changes nothing', () => {
    const on = drive([{ position: pointAt(PATH, 100) }]);
    expect(trackVehicle(on, { position: { latitude: Number.NaN, longitude: 0 }, heading: 0, at: 99_999 }, PATH)).toBe(on);
    expect(trackVehicle(null, null, PATH)).toBeNull();
  });
});

// Out along one street and back along the next one, 102 metres apart: 4,550 metres of line (cross-review of #2074, B2).
describe('a line that comes back along the next street', () => {
  const U = routePath([
    { latitude: 23, longitude: -82 }, { latitude: 23.02, longitude: -82 }, { latitude: 23.02, longitude: -81.999 }, { latitude: 23, longitude: -81.999 },
  ])!;
  const here = U.points[0]!;
  const across = U.points[3]!;
  const at = (position: GeoPoint, ms: number, prev: VehicleTrack | null) => trackVehicle(prev, { position, heading: null, at: ms }, U)!;

  /** Every place the vehicle goes through on its way from one track to the next. */
  const way = (from: VehicleTrack, to: VehicleTrack) => {
    const glide = glideTo(from, to);
    return glide ? Array.from({ length: 41 }, (_, i) => glide(i / 40)) : [];
  };
  const furthest = (from: VehicleTrack, to: VehicleTrack) =>
    Math.max(0, ...way(from, to).map((shown) => Math.max(haversineDistance(shown.position, here), haversineDistance(shown.position, across))));

  it('one position on the other street is drawn there, and the way in between is not taken for driven', () => {
    const before = at(here, 0, null);
    const one = at(across, 1_000, before);
    expect(haversineDistance(one.position, across)).toBeLessThan(1);
    expect(one.behindM).toBeCloseTo(0, 0);
    expect(furthest(before, one)).toBeLessThan(110);
    // The phone takes it back: nothing was lost.
    const back = at(north(here, 12), 2_000, one);
    expect(back.behindM).toBeCloseTo(12, 0);
    expect(back.doubt).toBeNull();
  });

  it('also when the phone is some metres off that street', () => {
    const one = at(east(across, 36), 1_000, at(here, 0, null));
    expect(one.behindM).toBeCloseTo(0, 0);
  });

  it('the second one says it is there, and the vehicle does not drive the 4,550 metres to get there', () => {
    const before = at(here, 0, null);
    const one = at(across, 1_000, before);
    const two = at(north(across, 12), 2_000, one);
    expect(two.behindM).toBeCloseTo(U.lengthM - 12, 0);
    expect(furthest(one, two)).toBeLessThan(110);
    // Also if the screen missed the one in the middle.
    expect(furthest(before, two)).toBeLessThan(110);
  });

  it('and so does the first one, when the driver stops there and no other comes', () => {
    const one = at(across, 1_000, at(here, 0, null));
    const later = trackVehicle(one, { position: across, heading: null, at: 1_000, now: 1_000 + DOUBT_MS }, U)!;
    expect(later.behindM).toBeCloseTo(U.lengthM, 0);
  });

  it('after minutes without a position it is on the other street at once, without flying there', () => {
    const before = at(here, 0, null);
    const after = at(across, 180_000, before);
    expect(haversineDistance(after.position, across)).toBeLessThan(1);
    expect(furthest(before, after)).toBeLessThan(110);
  });

  it('two parts of the line that nobody compared are not joined either', () => {
    const [a, b] = [at(here, 0, null), at(across, 4_000, null)];
    expect(b.behindM).toBeCloseTo(U.lengthM, 0);
    expect(furthest(a, b)).toBeLessThan(110);
  });
});

describe('the way between two positions', () => {
  it('goes along the street and through the corner when there was time for it', () => {
    const before = drive([{ position: pointAt(PATH, TO_CORNER - 40) }]);
    const after = trackVehicle(before, { position: pointAt(PATH, TO_CORNER + 40), heading: null, at: before.at + 6_000 }, PATH)!;
    const glide = glideTo(before, after)!;
    expect(haversineDistance(glide(0.5).position, CORNER)).toBeLessThan(2);
    expect(glide(0.5).behindM).toBeCloseTo(TO_CORNER, 0);
    expect(glide(0.5).at).toBeCloseTo((before.at + after.at) / 2, 0);
  });

  it('is not driven when there was no time for it: the vehicle appears in its place', () => {
    const on = drive([{ position: pointAt(PATH, 200) }]);
    const jumped = trackVehicle(on, { position: pointAt(PATH, 900), heading: null, at: on.at + 1_000 }, PATH)!;
    const again = trackVehicle(jumped, { position: pointAt(PATH, 912), heading: null, at: on.at + 2_000 }, PATH)!;
    expect(again.behindM).toBeCloseTo(912, 0);
    expect(glideTo(on, again)).toBeNull();
  });

  it('the other pass of a street driven out and back is the same place: the vehicle does not drive to the end and back', () => {
    const TURN = north(START, 600);
    const outAndBack = routePath([START, TURN, START, east(START, 400)])!;
    const here = { position: north(START, 200), heading: null };
    const guess = trackVehicle(null, { ...here, at: 0 }, outAndBack, null)!;
    const told = trackVehicle(guess, { ...here, at: 60_000 }, outAndBack, 1_000 / outAndBack.lengthM)!;
    expect(told.behindM).toBeCloseTo(1_000, -1);
    const glide = glideTo(guess, told);
    for (const t of [0.25, 0.5, 0.75]) expect(haversineDistance((glide?.(t) ?? told).position, here.position)).toBeLessThan(2);
  });

  it('back on the line further on: the vehicle is not held, and the line does not run after it', () => {
    const on = drive([{ position: pointAt(PATH, 100) }]);
    // A parallel street for a minute, and back one kilometre later.
    let track = on;
    for (let m = 200; m <= 1_100; m += 150) track = trackVehicle(track, { position: north(pointAt(PATH, m), -90 * (m > TO_CORNER ? 1 : 0)), heading: null, at: track.at + 10_000 }, PATH)!;
    const off = { ...track, alongM: null, behindM: 100, position: north(pointAt(PATH, 1_100), -90) } as VehicleTrack;
    const back = trackVehicle(off, { position: pointAt(PATH, 1_150), heading: null, at: off.at + 3_000 }, PATH)!;
    expect(haversineDistance(back.position, pointAt(PATH, 1_150))).toBeLessThan(1);
    const sure = trackVehicle(back, { position: pointAt(PATH, 1_180), heading: null, at: back.at + 3_000 }, PATH)!;
    expect(sure.behindM).toBeCloseTo(1_180, 0);
    const glide = glideTo(back, sure)!;
    // The line that is left starts where the vehicle joins it, not somewhere in the kilometre it did not drive.
    for (const t of [0.1, 0.5]) expect(glide(t).behindM).toBeGreaterThan(1_140);
  });
});
