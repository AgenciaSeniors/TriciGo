import { describe, it, expect } from 'vitest';
import {
  SEARCH_TYPICAL_WAIT_S,
  SEARCH_LONG_WAIT_S,
  searchWaitStage,
  searchWaitView,
  searchHelpAvailable,
  offerSnapshotLive,
  offerWindowSeconds,
  SEARCH_OFFER_WINDOW_UNKNOWN_S,
  searchingDriverCount,
  searchElapsedSeconds,
  searchMessagePhase,
  rideShortCode,
  supportHelpWhatsAppText,
} from '../searchWait';

describe('searchWaitStage — what to tell a rider who is still waiting', () => {
  it('opens with the expectation-setting stage', () => {
    expect(searchWaitStage(0)).toBe('opening');
    expect(searchWaitStage(14)).toBe('opening');
  });

  it('says nothing extra through the stretch where most rides are accepted', () => {
    // Measured 2026-09-10 over the 29 rides with a real accepted offer:
    // p50 = 29 s, p75 = 72 s. Chatter here would be noise.
    expect(searchWaitStage(15)).toBe('normal');
    expect(searchWaitStage(44)).toBe('normal');
  });

  it('reassures through the long tail instead of declaring failure', () => {
    // The app used to replace this whole stretch with "No encontramos
    // conductor" at 120 s, while dispatch was still running and 6 of those
    // 29 rides (21 %) had not been accepted yet.
    expect(searchWaitStage(45)).toBe('extended');
    expect(searchWaitStage(119)).toBe('extended');
    expect(searchWaitStage(SEARCH_TYPICAL_WAIT_S)).toBe('extended');
    expect(searchWaitStage(179)).toBe('extended');
  });

  it('admits it is taking longer than usual past the 90th percentile', () => {
    // p90 = 145 s; only one real ride was ever accepted after 180 s.
    expect(searchWaitStage(SEARCH_LONG_WAIT_S)).toBe('long');
    expect(searchWaitStage(600)).toBe('long');
    expect(searchWaitStage(99999)).toBe('long');
  });

  it('never breaks on a nonsense clock', () => {
    // A negative or NaN elapsed must not skip the rider to the last stage.
    expect(searchWaitStage(-10)).toBe('opening');
    expect(searchWaitStage(Number.NaN)).toBe('opening');
  });

  it('keeps the long mark beyond the typical wait', () => {
    // If these ever crossed, the "taking longer" copy would appear before
    // the progress bar had even finished its normal run.
    expect(SEARCH_LONG_WAIT_S).toBeGreaterThan(SEARCH_TYPICAL_WAIT_S);
  });
});

describe('searchWaitView — everything the waiting screen decides', () => {
  const view = (elapsedSeconds: number, pendingOfferCount = 0, offerSecondsLeft: number | null = null) =>
    searchWaitView({ elapsedSeconds, pendingOfferCount, offerSecondsLeft });

  it('sets the expectation, then gets out of the way', () => {
    expect(view(0)).toMatchObject({ hint: 'typical', longNotice: false, progress: 'typical' });
    expect(view(20)).toMatchObject({ hint: null, longNotice: false, progress: 'typical' });
  });

  it('reassures through the long tail', () => {
    expect(view(60)).toMatchObject({ hint: 'still_searching', longNotice: false });
    expect(view(150)).toMatchObject({ hint: 'still_searching', longNotice: false });
  });

  it('explains itself once the wait is unusual', () => {
    expect(view(180)).toMatchObject({ stage: 'long', hint: null, longNotice: true });
    expect(view(900)).toMatchObject({ stage: 'long', hint: null, longNotice: true });
  });

  it('says nothing extra while a driver is actually deciding', () => {
    // A live "1 conductor evaluando · 45s" countdown answers the question the
    // hints exist to answer. Stacking "seguimos buscando" or "está tardando"
    // on top of it contradicts the more specific, more useful message.
    expect(view(5, 1, 45)).toMatchObject({ hint: null, longNotice: false });
    expect(view(60, 2, 30)).toMatchObject({ hint: null, longNotice: false });
    expect(view(300, 1, 20)).toMatchObject({ hint: null, longNotice: false });
  });

  it('keeps the bar on the search while an offer is live (TG-107)', () => {
    // The bar sits over "Buscando hace 1:02" under the "Buscando" step. When it
    // switched to the offer window it measured 30 s against a 60 s offer and
    // stayed full for half of it, so it read as a finished search. The offer
    // keeps its own clock in words ("· 49 s para responder").
    expect(view(5, 1, 49).progress).toBe('typical');
    expect(view(600, 1, 12).progress).toBe('sweep');
  });

  it('hands the bar off to an indeterminate sweep past the typical wait', () => {
    // A bar pinned at 100 % over a search that is still running reads as
    // finished. This is the whole reason the sweep exists.
    expect(view(119).progress).toBe('typical');
    expect(view(SEARCH_TYPICAL_WAIT_S).progress).toBe('sweep');
    expect(view(5000).progress).toBe('sweep');
  });

  it('treats an expired countdown as no countdown', () => {
    // offerSecondsLeft ticks to 0 before the poll clears it; 0 is not a live
    // window, and rendering a 0 %-wide bar would look like a frozen screen.
    expect(view(200, 1, 0).progress).toBe('sweep');
    expect(view(30, 1, 0).progress).toBe('typical');
  });

  it('NEVER produces a failure state, at any point in the wait', () => {
    // The regression this whole change exists to prevent. The server keeps
    // dispatching for as long as this screen is open, so there is no elapsed
    // time at which the app may claim the search is over.
    for (const t of [0, 1, 119, 120, 121, 179, 180, 600, 601, 3600, 86400]) {
      const v = view(t);
      expect(['typical', 'sweep']).toContain(v.progress);
      expect(v).not.toHaveProperty('failed');
    }
  });

  it('survives a nonsense clock without escalating', () => {
    expect(view(Number.NaN)).toMatchObject({ stage: 'opening', hint: 'typical', longNotice: false, progress: 'typical' });
    expect(view(-99)).toMatchObject({ stage: 'opening', progress: 'typical' });
  });
});

// Cross-review of #1505 (R1): get_ride_offer_stats gives only the EARLIEST expiry of the live
// offers (00127). Two offers with different ends: when the first ended, the clock gate let
// "Pide ayuda" back while the second was still live. And when the poll fails, the last snapshot
// stays. Every offer live at an answer ends within the longest offer window of that answer.
describe('offerSnapshotLive — whether the last answer still says a driver may be deciding', () => {
  const now = 1_000_000;
  const at = (secondsAgo: number) => now - secondsAgo * 1000;

  it('trusts a recent answer with offers, whatever its earliest expiry says', () => {
    expect(offerSnapshotLive({ pendingCount: 2, snapshotAtMs: at(2), nowMs: now, windowSeconds: 60 })).toBe(true);
  });

  it('holds while the poll fails, until every offer of the last answer must have ended', () => {
    expect(offerSnapshotLive({ pendingCount: 1, snapshotAtMs: at(59), nowMs: now, windowSeconds: 60 })).toBe(true);
    expect(offerSnapshotLive({ pendingCount: 1, snapshotAtMs: at(60), nowMs: now, windowSeconds: 60 })).toBe(false);
  });

  it('says nothing is live without offers or without an answer', () => {
    expect(offerSnapshotLive({ pendingCount: 0, snapshotAtMs: at(1), nowMs: now, windowSeconds: 60 })).toBe(false);
    expect(offerSnapshotLive({ pendingCount: 3, snapshotAtMs: null, nowMs: now, windowSeconds: 60 })).toBe(false);
  });

  it('stays held if the clock it is given reads before the answer (round 2)', () => {
    // The screen passes a monotonic clock (monotonicNowMs), which does not go back when the phone's
    // time is set. Whatever clock comes in, an earlier "now" never releases the button.
    expect(offerSnapshotLive({ pendingCount: 1, snapshotAtMs: now + 3_600_000, nowMs: now, windowSeconds: 60 })).toBe(true);
  });
});

// Cross-review of #1505, round 2: the window has to be the one the server gives the offers.
describe('offerWindowSeconds — the longest an offer lives, as the server sets it', () => {
  it('uses offer_ttl_seconds and support_offer_ttl_s, whichever is longer', () => {
    expect(offerWindowSeconds({ offerTtlSeconds: 60, supportOfferTtlSeconds: 120 })).toBe(120);
    expect(offerWindowSeconds({ offerTtlSeconds: 200, supportOfferTtlSeconds: 120 })).toBe(200);
  });

  it('reads offer_ttl_seconds as dispatch_ride does: missing or under 5 is 30 (00524)', () => {
    expect(offerWindowSeconds({ offerTtlSeconds: 3, supportOfferTtlSeconds: 30 })).toBe(30);
    expect(offerWindowSeconds({ offerTtlSeconds: null, supportOfferTtlSeconds: 30 })).toBe(30);
  });

  it('reads support_offer_ttl_s as admin_offer_ride_to_driver does: at least 30, 120 when missing (00628)', () => {
    expect(offerWindowSeconds({ offerTtlSeconds: 10, supportOfferTtlSeconds: 5 })).toBe(30);
    expect(offerWindowSeconds({ offerTtlSeconds: 10, supportOfferTtlSeconds: null })).toBe(120);
  });

  it('uses the longest default when the settings cannot be read', () => {
    expect(offerWindowSeconds(null)).toBe(SEARCH_OFFER_WINDOW_UNKNOWN_S);
    expect(SEARCH_OFFER_WINDOW_UNKNOWN_S).toBe(120);
  });
});

describe('searchHelpAvailable — when the searching screen offers "Pedir ayuda"', () => {
  it('stays hidden while most rides are still being accepted', () => {
    expect(searchHelpAvailable(0)).toBe(false);
    expect(searchHelpAvailable(44)).toBe(false);
  });

  it('appears from 45 s, the stage where the screen starts reassuring', () => {
    expect(searchHelpAvailable(45)).toBe(true);
    expect(searchHelpAvailable(600)).toBe(true);
  });

  it('stays hidden while a driver holds a live offer (TG-107)', () => {
    // "Pide ayuda" next to "1 conductor revisando tu solicitud" asked the rider
    // to call support while a driver was deciding.
    expect(searchHelpAvailable(600, 1)).toBe(false);
    expect(searchHelpAvailable(600, 0)).toBe(true);
    expect(searchHelpAvailable(600, Number.NaN)).toBe(true);
  });

  it('stays hidden on a nonsense clock', () => {
    expect(searchHelpAvailable(Number.NaN)).toBe(false);
    expect(searchHelpAvailable(-5)).toBe(false);
  });
});

describe('searchingDriverCount — one number for the card and the status line', () => {
  it('counts every driver whose phone has the offer, not only the ones with it open', () => {
    // 2026-11-17, ride c4d2110e: the server held live offers for César and
    // Jasmany, but only César had the offer open on screen. The card said
    // "1 conductor revisando" while the line under it said "2 conductores
    // evaluando".
    expect(searchingDriverCount({ pendingOfferCount: 2, reviewingDriverCount: 1 })).toBe(2);
  });

  it('counts the drivers with the offer open before the first offer poll lands', () => {
    // Presence arrives over realtime; the offer stats poll every 3 s and start at 0.
    expect(searchingDriverCount({ pendingOfferCount: 0, reviewingDriverCount: 1 })).toBe(1);
  });

  it('is zero when no driver has the offer', () => {
    expect(searchingDriverCount({ pendingOfferCount: 0, reviewingDriverCount: 0 })).toBe(0);
  });

  it('never returns a negative or non-integer count', () => {
    expect(searchingDriverCount({ pendingOfferCount: Number.NaN, reviewingDriverCount: 0 })).toBe(0);
    expect(searchingDriverCount({ pendingOfferCount: -3, reviewingDriverCount: 0 })).toBe(0);
    expect(searchingDriverCount({ pendingOfferCount: 2.7, reviewingDriverCount: 1 })).toBe(2);
  });
});

describe('rideShortCode — the code the rider writes to support on WhatsApp', () => {
  it('is the first 8 characters of the id, upper case, as the server makes it (_ride_short_code)', () => {
    expect(rideShortCode('f1a2b3c4-0000-4000-8000-000000000001')).toBe('F1A2B3C4');
  });
});

describe('supportHelpWhatsAppText — what "Pide ayuda" types into WhatsApp', () => {
  // A stand-in for t(): the line key and its variables, so the test reads what reached i18n.
  const translate = (line: string, vars: Record<string, string>) =>
    line === 'text' ? `Viaje: ${vars.code}` : `${line}=${vars.address}`;
  const id = 'f1a2b3c4-0000-4000-8000-000000000001';

  it('puts the pickup and the destination under the ride code, one per line', () => {
    expect(
      supportHelpWhatsAppText(translate, {
        id,
        pickup_address: 'Calle 23 e/ L y M, Vedado',
        dropoff_address: 'Hotel Nacional de Cuba',
      }),
    ).toBe(['Viaje: F1A2B3C4', 'pickup=Calle 23 e/ L y M, Vedado', 'dropoff=Hotel Nacional de Cuba'].join('\n'));
  });

  it('leaves out an address the ride does not have', () => {
    expect(supportHelpWhatsAppText(translate, { id, pickup_address: '  ', dropoff_address: 'Coppelia' })).toBe(
      ['Viaje: F1A2B3C4', 'dropoff=Coppelia'].join('\n'),
    );
    expect(supportHelpWhatsAppText(translate, { id, pickup_address: 'El Capitolio', dropoff_address: null })).toBe(
      ['Viaje: F1A2B3C4', 'pickup=El Capitolio'].join('\n'),
    );
    expect(supportHelpWhatsAppText(translate, { id })).toBe('Viaje: F1A2B3C4');
  });

  it('keeps each address on its own line', () => {
    const broken = [' Calle 23', ' e/ L y M '].join('\n');
    expect(supportHelpWhatsAppText(translate, { id, pickup_address: broken, dropoff_address: 'Coppelia' })).toBe(
      ['Viaje: F1A2B3C4', 'pickup=Calle 23 e/ L y M', 'dropoff=Coppelia'].join('\n'),
    );
  });
});

describe('searchElapsedSeconds — how long the search has run (TG-70)', () => {
  const at = (iso: string) => Date.parse(iso);

  it('counts from the request, not from when a screen mounted', () => {
    expect(searchElapsedSeconds({ created_at: '2026-12-09T10:00:00Z' }, at('2026-12-09T10:05:03Z'))).toBe(303);
  });

  it('counts a scheduled ride from its activation time, the later of the two', () => {
    const ride = { created_at: '2026-12-09T08:00:00Z', scheduled_at: '2026-12-09T10:00:00Z' };
    expect(searchElapsedSeconds(ride, at('2026-12-09T10:01:02Z'))).toBe(62);
    // A scheduled time earlier than the request (a ride activated late) does not add time.
    expect(searchElapsedSeconds({ created_at: '2026-12-09T10:00:00Z', scheduled_at: '2026-12-09T09:00:00Z' }, at('2026-12-09T10:00:30Z'))).toBe(30);
  });

  it('never goes negative when the clock is a little behind the server', () => {
    expect(searchElapsedSeconds({ created_at: '2026-12-09T10:00:10Z' }, at('2026-12-09T10:00:00Z'))).toBe(0);
  });

  it('gives null without a readable request time, so the screen falls back to its mount time', () => {
    expect(searchElapsedSeconds({}, at('2026-12-09T10:00:00Z'))).toBeNull();
    expect(searchElapsedSeconds({ created_at: null }, at('2026-12-09T10:00:00Z'))).toBeNull();
    expect(searchElapsedSeconds({ created_at: 'not a date' }, at('2026-12-09T10:00:00Z'))).toBeNull();
    expect(searchElapsedSeconds({ created_at: '2026-12-09T10:00:00Z' }, Number.NaN)).toBeNull();
  });
});

describe('searchMessagePhase — the rotating line while no offer is live (TG-70)', () => {
  it('moves at 15, 45 and 90 s', () => {
    expect([0, 14, 15, 44, 45, 89, 90, 600].map(searchMessagePhase)).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
  });

  it('falls back to the first line on a nonsense clock', () => {
    expect(searchMessagePhase(Number.NaN)).toBe(0);
    expect(searchMessagePhase(-5)).toBe(0);
  });
});
