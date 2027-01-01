import { describe, it, expect, beforeEach, vi } from 'vitest';

// Every native/module dependency is mocked with a factory so the real React
// Native runtime is never loaded — mirrors apps/driver/src/hooks/__tests__.

// `t` returns the key so assertions read as "which message did the rider get".
vi.mock('i18next', () => ({
  default: { t: (key: string) => key },
}));

const scheduleNotificationAsync = vi.fn(async () => 'reminder-id');
vi.mock('expo-notifications', () => ({
  scheduleNotificationAsync: (...a: unknown[]) => scheduleNotificationAsync(...(a as [])),
  SchedulableTriggerInputTypes: { TIME_INTERVAL: 'timeInterval' },
}));

const toastShow = vi.fn();
vi.mock('react-native-toast-message', () => ({
  default: { show: (...a: unknown[]) => toastShow(...(a as [])) },
}));

const getRideWithDriver = vi.fn(async () => null);
vi.mock('@tricigo/api', () => ({
  rideService: {
    getRideWithDriver: (...a: unknown[]) => getRideWithDriver(...(a as [])),
  },
  serverNowMs: () => Date.now(),
}));

const triggerHaptic = vi.fn();
const trackEvent = vi.fn();
const playSound = vi.fn();
vi.mock('@tricigo/utils', async (original) => ({
  ...await original<typeof import('@tricigo/utils')>(),
  triggerHaptic: (...a: unknown[]) => triggerHaptic(...(a as [])),
  trackEvent: (...a: unknown[]) => trackEvent(...(a as [])),
  playSound: (...a: unknown[]) => playSound(...(a as [])),
}));

const invalidatePredictionCache = vi.fn(async () => undefined);
vi.mock('@/services/predictionCache', () => ({
  invalidatePredictionCache: () => invalidatePredictionCache(),
}));

const scheduleLocalNotification = vi.fn();
vi.mock('@/services/push.service', () => ({
  scheduleLocalNotification: (...a: unknown[]) => scheduleLocalNotification(...(a as [])),
}));

const setRideWithDriver = vi.fn();
const setRatingReminderId = vi.fn();
/** The two-ride flags the effects read: the switch, and a guest ride already followed. */
const storeFlags = { guestRidesEnabled: false, trackingRideSlots: false };
vi.mock('@/stores/ride.store', () => ({
  useRideStore: {
    getState: () => ({ setRideWithDriver, setRatingReminderId, ...storeFlags }),
  },
}));

import { fireRideStatusEffects, muteCancelAnnouncementFor } from '../rideStatusEffects';
import type { Ride } from '@tricigo/types';

function makeRide(over: Partial<Ride> = {}): Ride {
  return {
    id: 'ride-1',
    status: 'searching',
    driver_id: null,
    cancellation_reason: null,
    service_type: 'triciclo_basico',
    payment_method: 'cash',
    final_fare_cup: null,
    final_fare_trc: null,
    ...over,
  } as unknown as Ride;
}

/** Text of the toast the rider actually saw. */
function lastToast(): { type?: string; text1?: string; text2?: string } | undefined {
  const call = toastShow.mock.calls.at(-1);
  return call?.[0] as { type?: string; text1?: string; text2?: string } | undefined;
}

beforeEach(() => {
  vi.clearAllMocks();
  // Clear the "rider is cancelling right now" mute between tests. Passing 0
  // sets the deadline to now, and `now < now` is false.
  muteCancelAnnouncementFor(0);
  storeFlags.guestRidesEnabled = false;
  storeFlags.trackingRideSlots = false;
});

describe('fireRideStatusEffects with a guest ride (TG-10)', () => {
  // B2: turning the switch off stops new guest bookings only. A pair already followed keeps each
  // notification tied to its ride, so a tap opens the ride it is about.
  it('ties the notification to its ride while two rides are followed, with the switch off', () => {
    storeFlags.trackingRideSlots = true;
    fireRideStatusEffects('searching', makeRide({ status: 'accepted', driver_id: 'drv-1' }));
    expect(scheduleLocalNotification).toHaveBeenCalledWith(expect.any(String), expect.any(String), 'ride-1');
  });

  it('keeps the single-ride notification when only one ride is followed', () => {
    fireRideStatusEffects('searching', makeRide({ status: 'accepted', driver_id: 'drv-1' }));
    expect(scheduleLocalNotification.mock.calls.at(-1)).toHaveLength(2);
  });
});

describe('fireRideStatusEffects — driver assigned', () => {
  // This is the feedback that was dead for months: both copies of it lived in
  // code that could never execute, so the rider only ever got the server push.
  it('plays the accept sound, toasts, and notifies', () => {
    fireRideStatusEffects('searching', makeRide({ status: 'accepted', driver_id: 'drv-1' }));

    expect(playSound).toHaveBeenCalledWith('ride_accepted');
    expect(triggerHaptic).toHaveBeenCalledWith('success');
    expect(lastToast()?.text1).toBe('ride.driver_assigned');
    expect(scheduleLocalNotification).toHaveBeenCalled();
  });

  // Without this the active-trip card renders an empty shell: no name, no
  // photo, no plate. The old dead polling did this fetch; nothing replaced it.
  it('loads the driver details so the trip card can render them', () => {
    fireRideStatusEffects('searching', makeRide({ status: 'accepted', driver_id: 'drv-1' }));
    expect(getRideWithDriver).toHaveBeenCalledWith('ride-1');
  });
});

describe('fireRideStatusEffects — cancellation wording', () => {
  // THE reported bug. The search reaper (cleanup_orphan_searching_rides) kills
  // any ride nobody accepted after searching_abandon_seconds. That used to
  // clear the screen in silence, so the rider believed the app ate their trip
  // and their next tap on "Cancelar" hit `ride_already_closed`.
  it('explains a search that timed out, and does not blame a driver', () => {
    fireRideStatusEffects(
      'searching',
      makeRide({ status: 'canceled', cancellation_reason: 'searching_abandoned' }),
    );

    const toast = lastToast();
    expect(toast?.type).toBe('info');
    // TG-80: the real reason (the app stopped reporting the search), not "no driver took it".
    expect(toast?.text1).toBe('rider:ride.search_abandoned_title');
    expect(toast?.text2).toBe('rider:ride.search_abandoned_msg');
    expect(toast?.text2).not.toBe('rider:ride.driver_canceled_msg');
    // The rider should also find out if the phone was in their pocket.
    expect(scheduleLocalNotification).toHaveBeenCalled();
  });

  // The server reaps a scheduled ride 10 min after its time whatever the app
  // reports (00407): there nobody took it, and "saliste de la app" is not true.
  it('a scheduled ride nobody took keeps "No encontramos conductor"', () => {
    fireRideStatusEffects(
      'searching',
      makeRide({ status: 'canceled', cancellation_reason: 'searching_abandoned', is_scheduled: true }),
    );

    const toast = lastToast();
    expect(toast?.text1).toBe('rider:ride.search_expired_title');
    expect(toast?.text2).toBe('rider:ride.search_expired_msg');
  });

  // An admin/dispatcher cancel has no driver to blame. Saying "the driver
  // cancelled" would be a plain lie, and these toasts now actually reach users.
  it('stays neutral when no driver was ever assigned', () => {
    fireRideStatusEffects('searching', makeRide({ status: 'canceled', driver_id: null }));

    expect(lastToast()?.text2).toBe('rider:ride.canceled_generic_msg');
    expect(lastToast()?.text2).not.toBe('rider:ride.driver_canceled_msg');
  });

  // TG-492: the person left the company that paid the ride, or it was suspended.
  // The app may still hold the driver who left the ride before: it was not them either.
  it.each(['searching', 'accepted'] as const)('says the company stopped paying it, and that they can request it again (from %s)', (prev) => {
    fireRideStatusEffects(prev, makeRide({ status: 'canceled', cancellation_reason: 'company_no_longer_pays', driver_id: prev === 'accepted' ? 'drv-1' : null }));

    expect(lastToast()?.text1).toBe('rider:ride.driver_canceled_title');
    expect(lastToast()?.text2).toBe('rider:ride.company_stopped_paying_msg');
    expect(scheduleLocalNotification).toHaveBeenCalledWith(lastToast()?.text1, lastToast()?.text2);
  });

  it('blames the driver only when there actually was one', () => {
    fireRideStatusEffects('accepted', makeRide({ status: 'canceled', driver_id: 'drv-1' }));
    expect(lastToast()?.text2).toBe('rider:ride.driver_canceled_msg');
  });

  it('uses the mid-trip wording when the ride was already under way', () => {
    fireRideStatusEffects('in_progress', makeRide({ status: 'canceled', driver_id: 'drv-1' }));
    expect(lastToast()?.text1).toBe('rider:ride.trip_interrupted_title');
  });

  // R2-05 (QA round 2026-11-17): the toast was right in every case, but the
  // phone notification right after it always said "Tu conductor canceló el
  // viaje" — also when support canceled a ride that never had a driver.
  it.each([
    ['searching', { driver_id: null }],
    ['accepted', { driver_id: 'drv-1' }],
    ['in_progress', { driver_id: 'drv-1' }],
  ] as const)('notifies the phone with the same words as the notice (from %s)', (prev, over) => {
    fireRideStatusEffects(prev, makeRide({ status: 'canceled', ...over }));

    const toast = lastToast();
    expect(scheduleLocalNotification).toHaveBeenCalledWith(toast?.text1, toast?.text2);
  });

  it.each(['accepted', 'in_progress'] as const)('says it plainly when the rider was the one who canceled (from %s)', (prev) => {
    fireRideStatusEffects(prev, makeRide({ status: 'canceled', driver_id: 'drv-1', customer_id: 'rider-1', canceled_by: 'rider-1' }));
    expect(lastToast()).toMatchObject({ type: 'info', text1: 'rider:ride.rider_canceled_title', text2: 'rider:ride.rider_canceled_msg' });
  });

  it('never tells a rider whose ride had no driver that the driver canceled', () => {
    fireRideStatusEffects('searching', makeRide({ status: 'canceled', driver_id: null }));
    const texts = scheduleLocalNotification.mock.calls.flat() as unknown[];
    expect(texts).not.toContain('ride.driver_canceled_notif');
    expect(texts).not.toContain('rider:ride.driver_canceled_msg');
  });

  // The watcher polls every 3s and would otherwise race the rider's own
  // cancel, announcing "your trip was cancelled" for something they just did.
  it('says nothing while the rider is cancelling the trip themselves', () => {
    muteCancelAnnouncementFor(15_000);

    fireRideStatusEffects(
      'searching',
      makeRide({ status: 'canceled', cancellation_reason: 'searching_abandoned' }),
    );

    expect(toastShow).not.toHaveBeenCalled();
    expect(triggerHaptic).not.toHaveBeenCalled();
  });
});

describe('fireRideStatusEffects — an old cancellation (TG-80)', () => {
  // The rider asked for a ride, put the app away, and the server reaped the
  // search 10 minutes later. An hour after that, with another trip completed
  // in between, they opened the app and the first thing it said was
  // "No encontramos conductor".
  it('says nothing about a search reaped an hour ago', () => {
    const anHourAgo = new Date(Date.now() - 60 * 60_000).toISOString();
    fireRideStatusEffects(
      'searching',
      makeRide({ status: 'canceled', cancellation_reason: 'searching_abandoned', canceled_at: anHourAgo }),
    );

    expect(toastShow).not.toHaveBeenCalled();
    expect(scheduleLocalNotification).not.toHaveBeenCalled();
    expect(triggerHaptic).not.toHaveBeenCalled();
  });

  it('nor about a driver cancellation from long ago', () => {
    const anHourAgo = new Date(Date.now() - 60 * 60_000).toISOString();
    fireRideStatusEffects('accepted', makeRide({ status: 'canceled', driver_id: 'drv-1', canceled_at: anHourAgo }));
    expect(toastShow).not.toHaveBeenCalled();
  });

  it('still explains a search reaped a few minutes ago', () => {
    const twoMinutesAgo = new Date(Date.now() - 2 * 60_000).toISOString();
    fireRideStatusEffects(
      'searching',
      makeRide({ status: 'canceled', cancellation_reason: 'searching_abandoned', canceled_at: twoMinutesAgo }),
    );
    expect(lastToast()?.text1).toBe('rider:ride.search_abandoned_title');
    expect(scheduleLocalNotification).toHaveBeenCalled();
  });
});

describe('fireRideStatusEffects — completed', () => {
  it('celebrates, records the event and schedules the rating reminder', () => {
    fireRideStatusEffects('in_progress', makeRide({ status: 'completed', final_fare_cup: 2200 }));

    expect(playSound).toHaveBeenCalledWith('trip_completed');
    expect(trackEvent).toHaveBeenCalledWith(
      'ride_completed',
      expect.objectContaining({ ride_id: 'ride-1' }),
    );
    expect(scheduleNotificationAsync).toHaveBeenCalled();
    expect(invalidatePredictionCache).toHaveBeenCalled();
  });

  it('shows what was charged when there is a final fare', () => {
    fireRideStatusEffects('in_progress', makeRide({ status: 'completed', final_fare_cup: 2200 }));
    expect(lastToast()?.text1).toBe('ride.payment_confirmed_title');
  });

  // R1-01 (Codex, third round on #1474): of a company's shipment only its price is known. A business of
  // the pilot is charged what was reserved and the rest waits for its answer (00849).
  it("shows no payment toast for a company's shipment, and does for its passengers", () => {
    const paid = { status: 'completed', payment_method: 'corporate', final_fare_cup: 1485 } as const;
    fireRideStatusEffects('in_progress', makeRide({ ...paid, ride_mode: 'cargo' }));
    expect(toastShow).not.toHaveBeenCalled();
    fireRideStatusEffects('in_progress', makeRide({ ...paid, ride_mode: 'passenger' }));
    expect(lastToast()?.text1).toBe('ride.payment_confirmed_title');
  });

  // A zero/absent fare means nothing was charged — inventing a receipt toast
  // for it would confuse the rider.
  it('shows no payment toast when there is no fare', () => {
    fireRideStatusEffects('in_progress', makeRide({ status: 'completed', final_fare_cup: 0 }));
    expect(toastShow).not.toHaveBeenCalled();
  });
});

// QA R9-05: on a delivery the sender got "Viaje iniciado · ¡Disfruta el trayecto!",
// "Llegaste a tu destino" and "Viaje completado", as if they were riding.
describe('fireRideStatusEffects — delivery copy', () => {
  it('tells the sender the package is on its way when the trip starts', () => {
    fireRideStatusEffects('arrived_at_pickup', makeRide({ status: 'in_progress', ride_mode: 'cargo' }));
    expect(scheduleLocalNotification).toHaveBeenCalledWith(
      'delivery_trip.trip_started_notif',
      'delivery_trip.trip_started_body',
    );
  });

  it('tells the sender the package reached the destination', () => {
    fireRideStatusEffects('in_progress', makeRide({ status: 'arrived_at_destination', ride_mode: 'cargo' }));
    expect(scheduleLocalNotification).toHaveBeenCalledWith(
      'delivery_trip.arrived_at_destination_title',
      'delivery_trip.arrived_at_destination_body',
    );
  });

  it('says the package was delivered and asks to rate the delivery', () => {
    fireRideStatusEffects('arrived_at_destination', makeRide({ status: 'completed', ride_mode: 'cargo' }));
    expect(scheduleLocalNotification).toHaveBeenCalledWith('delivery_trip.trip_completed_notif', '');
    const reminder = (scheduleNotificationAsync.mock.calls.at(-1) as unknown[] | undefined)?.[0] as
      | { content?: { title?: string; body?: string } }
      | undefined;
    expect(reminder?.content?.title).toBe('delivery_trip.rate_reminder_title');
    expect(reminder?.content?.body).toBe('delivery_trip.rate_reminder_body');
  });

  it('keeps the ride copy on a passenger ride', () => {
    fireRideStatusEffects('arrived_at_pickup', makeRide({ status: 'in_progress', ride_mode: 'passenger' }));
    expect(scheduleLocalNotification).toHaveBeenCalledWith('ride.trip_started_notif', 'ride.trip_started_body');
  });
});


describe('TG-65 searching feedback', () => {
  it('uses one in-app toast and leaves push delivery to the server', () => {
    fireRideStatusEffects('accepted', { ...makeRide(), driver_redispatch_at: '2026-12-12T18:30:00Z' } as Ride);
    expect(lastToast()).toMatchObject({ type: 'info', text1: 'ride.driver_redispatch_notice' });
    expect(scheduleLocalNotification).not.toHaveBeenCalled();
  });
  it('does not label a support release as a driver cancellation', () => {
    fireRideStatusEffects('accepted', makeRide());
    expect(toastShow).not.toHaveBeenCalled();
  });
});
