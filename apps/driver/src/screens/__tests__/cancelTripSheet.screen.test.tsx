// ============================================================
// The driver's "Cancelar viaje" sheet (00726, TG-64): the reasons, what cancelling does (from
// preview_driver_cancellation), the text required for "Otro motivo", and what it sends.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  advance, getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import {
  CancelTripSheet, PREVIEW_MAX_STALE, PREVIEW_RECHECK_MS, PREVIEW_TIMEOUT_MS,
} from '@/components/trip/CancelTripSheet';
import type { CancellationReasonCode } from '@tricigo/types';

const D = { ns: 'driver' };
let backend: FakeSupabase;
const onConfirm = vi.fn();
const onClose = vi.fn();

function previewBody(req: { body: unknown }): Record<string, unknown> {
  const reason = (req.body as { p_reason?: string }).p_reason;
  if (reason === 'breakdown') {
    return { kind: 'exempt_reason', counted: false, strike: null, pause_minutes: 0, grace_seconds: 120, window_days: 7 };
  }
  return { kind: 'counted', counted: true, strike: 1, pause_minutes: 15, pause_until: '2026-12-05T16:15:00Z',
           grace_seconds: 120, window_days: 7 };
}

const graceUntil = (at: number) => ({
  kind: 'grace', counted: false, strike: null, pause_minutes: 0, grace_seconds: 120, window_days: 7,
  changes_at: new Date(at).toISOString(),
});

const COUNTED = { kind: 'counted', counted: true, strike: 1, pause_minutes: 15, pause_until: '2026-12-05T16:15:00Z',
                 grace_seconds: 120, window_days: 7, changes_at: null };

/** A preview answer the test hands out when it wants. */
function held() {
  let give: (r: Response) => void = () => {};
  const answer = new Promise<Response>((resolve) => { give = resolve; });
  return { answer, give: (body: unknown) => give(json(body)) };
}

async function open(initialReason: CancellationReasonCode | null = null) {
  await renderScreen(CancelTripSheet, { visible: true, rideId: 'ride-1', initialReason, onClose, onConfirm });
}

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/rpc/preview_driver_cancellation', (req) => json(previewBody(req)));
  onConfirm.mockReset();
  onClose.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('driver cancel sheet', () => {
  it('lists the reasons, without "El pasajero no apareció"', async () => {
    await open();
    for (const key of ['too_far', 'accepted_by_mistake', 'rider_asked', 'cant_find_rider', 'breakdown',
      'safety', 'emergency', 'changed_plans', 'other']) {
      expect(getButton(tr(`trip.cancel_reason_${key}`, D))).toBeTruthy();
    }
    expect(queryAllButtons(tr('trip.cancel_reason_no_show', D))).toHaveLength(0);
  });

  it('shows the pause before confirming and sends the reason with the text', async () => {
    await open();
    await press(getButton(tr('trip.cancel_reason_too_far', D)));

    await waitFor(() => expect(screenText()).toContain('no recibirás ofertas durante 15 minutos'));
    const req = backend.requests.find((r) => r.path.endsWith('/rpc/preview_driver_cancellation'));
    expect(req?.body).toEqual({ p_ride_id: 'ride-1', p_reason: 'too_far' });

    await typeInto(getField(tr('trip.cancel_note_label', D)), '  Estaba a 20 km  ');
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).toHaveBeenCalledWith('too_far', 'Estaba a 20 km');
  });

  it('"Otro motivo" needs the text before it can send', async () => {
    await open();
    await press(getButton(tr('trip.cancel_reason_other', D)));
    const submit = getButton(tr('trip.cancel_submit', D));
    expect(isDisabled(submit)).toBe(true);
    expect(screenText()).toContain(tr('trip.cancel_note_required', D));
    await press(submit);
    expect(onConfirm).not.toHaveBeenCalled();

    await typeInto(getField(tr('trip.cancel_note_label', D)), 'Se me pinchó la goma');
    expect(isDisabled(getButton(tr('trip.cancel_submit', D)))).toBe(false);
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).toHaveBeenCalledWith('other', 'Se me pinchó la goma');
  });

  it('an exempt reason says it does not stop offers, and sends without text', async () => {
    await open();
    await press(getButton(tr('trip.cancel_reason_breakdown', D)));
    await waitFor(() => expect(screenText()).toContain(tr('trip.cancel_effect_exempt', D)));
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).toHaveBeenCalledWith('breakdown', null);
  });

  it('when the preview cannot be read, says nothing about it and still lets the driver cancel', async () => {
    backend.onPath('/rest/v1/rpc/preview_driver_cancellation', () => json({ error: 'ride_not_active' }));
    await open();
    await press(getButton(tr('trip.cancel_reason_changed_plans', D)));
    await waitFor(() => expect(screenText()).not.toContain(tr('trip.cancel_effect_loading', D)));
    expect(screenText()).not.toContain('no recibirás ofertas');
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).toHaveBeenCalledWith('changed_plans', null);
  });

  it('the no-show button opens on that reason, with what the server will do', async () => {
    await open('no_show');
    await waitFor(() => expect(screenText()).toContain('no recibirás ofertas durante 15 minutos'));
    expect(screenText()).toContain(tr('trip.cancel_reason_no_show', D));
    expect(queryAllButtons(tr('trip.cancel_reason_too_far', D))).toHaveLength(0);
    const req = backend.requests.find((r) => r.path.endsWith('/rpc/preview_driver_cancellation'));
    expect(req?.body).toEqual({ p_ride_id: 'ride-1', p_reason: 'no_show' });
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).toHaveBeenCalledWith('no_show', null);
  });

  it('asks again when the verdict changes by itself (the grace runs out)', async () => {
    let calls = 0;
    backend.onPath('/rest/v1/rpc/preview_driver_cancellation', () => {
      calls += 1;
      return calls === 1
        ? json({ kind: 'grace', counted: false, strike: null, pause_minutes: 0, grace_seconds: 120, window_days: 7,
                 changes_at: new Date(Date.now() + 200).toISOString() })
        : json({ kind: 'counted', counted: true, strike: 1, pause_minutes: 15, pause_until: '2026-12-05T16:15:00Z',
                 grace_seconds: 120, window_days: 7, changes_at: null });
    });
    await open();
    await press(getButton(tr('trip.cancel_reason_too_far', D)));
    await waitFor(() => expect(screenText()).toContain(tr('trip.cancel_effect_grace', D)));
    await waitFor(() => expect(screenText()).toContain('no recibirás ofertas durante 15 minutos'), 5000);
    expect(screenText()).not.toContain(tr('trip.cancel_effect_grace', D));
    expect(calls).toBe(2);
  });

  it('cannot confirm while the verdict of the reason is still loading', async () => {
    const preview = held();
    backend.onPath('/rest/v1/rpc/preview_driver_cancellation', () => preview.answer);
    await open();
    await press(getButton(tr('trip.cancel_reason_too_far', D)));
    expect(screenText()).toContain(tr('trip.cancel_effect_loading', D));
    expect(isDisabled(getButton(tr('trip.cancel_submit', D)))).toBe(true);
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).not.toHaveBeenCalled();

    preview.give(COUNTED);
    await waitFor(() => expect(screenText()).toContain('no recibirás ofertas durante 15 minutos'));
    expect(isDisabled(getButton(tr('trip.cancel_submit', D)))).toBe(false);
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).toHaveBeenCalledWith('too_far', null);
  });

  it('drops the grace when it runs out and cannot confirm until the new verdict comes', async () => {
    const second = held();
    let calls = 0;
    backend.onPath('/rest/v1/rpc/preview_driver_cancellation', () => {
      calls += 1;
      return calls === 1
        ? json({ kind: 'grace', counted: false, strike: null, pause_minutes: 0, grace_seconds: 120, window_days: 7,
                 changes_at: new Date(Date.now() + 300).toISOString() })
        : second.answer;
    });
    await open();
    await press(getButton(tr('trip.cancel_reason_too_far', D)));
    await waitFor(() => expect(screenText()).toContain(tr('trip.cancel_effect_grace', D)));
    expect(isDisabled(getButton(tr('trip.cancel_submit', D)))).toBe(false);

    await waitFor(() => expect(calls).toBe(2), 3000);
    expect(screenText()).not.toContain(tr('trip.cancel_effect_grace', D));
    expect(screenText()).toContain(tr('trip.cancel_effect_loading', D));
    expect(isDisabled(getButton(tr('trip.cancel_submit', D)))).toBe(true);
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).not.toHaveBeenCalled();

    second.give(COUNTED);
    await waitFor(() => expect(screenText()).toContain('no recibirás ofertas durante 15 minutos'));
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).toHaveBeenCalledWith('too_far', null);
  });

  it('a verdict that never comes counts as unknown after the timeout, and the driver can cancel', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-05T16:00:00Z') });
    backend.onPath('/rest/v1/rpc/preview_driver_cancellation', () => new Promise<Response>(() => {}));
    await open();
    await press(getButton(tr('trip.cancel_reason_changed_plans', D)));
    expect(isDisabled(getButton(tr('trip.cancel_submit', D)))).toBe(true);

    await advance(PREVIEW_TIMEOUT_MS - 100);
    expect(isDisabled(getButton(tr('trip.cancel_submit', D)))).toBe(true);
    await advance(200);
    expect(screenText()).not.toContain(tr('trip.cancel_effect_loading', D));
    expect(screenText()).not.toContain('no recibirás ofertas');
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).toHaveBeenCalledWith('changed_plans', null);
  });

  it('an answer that arrives already expired is not shown, and the sheet asks again', async () => {
    const second = held();
    let calls = 0;
    backend.onPath('/rest/v1/rpc/preview_driver_cancellation', () => {
      calls += 1;
      return calls === 1 ? json(graceUntil(Date.now() - 1000)) : second.answer;
    });
    await open();
    await press(getButton(tr('trip.cancel_reason_too_far', D)));
    await waitFor(() => expect(calls).toBe(1));
    expect(screenText()).not.toContain(tr('trip.cancel_effect_grace', D));
    expect(screenText()).toContain(tr('trip.cancel_effect_loading', D));
    expect(isDisabled(getButton(tr('trip.cancel_submit', D)))).toBe(true);
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).not.toHaveBeenCalled();

    await waitFor(() => expect(calls).toBe(2), 3000);
    expect(screenText()).not.toContain(tr('trip.cancel_effect_grace', D));
    expect(isDisabled(getButton(tr('trip.cancel_submit', D)))).toBe(true);
    second.give(COUNTED);
    await waitFor(() => expect(screenText()).toContain('no recibirás ofertas durante 15 minutos'));
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).toHaveBeenCalledWith('too_far', null);
  });

  it('answers that keep arriving expired count as unknown, and the driver can cancel', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-05T16:00:00Z') });
    let calls = 0;
    backend.onPath('/rest/v1/rpc/preview_driver_cancellation', () => {
      calls += 1;
      return json(graceUntil(Date.now() - 1000));
    });
    await open();
    await press(getButton(tr('trip.cancel_reason_too_far', D)));
    for (let i = 1; i < PREVIEW_MAX_STALE; i++) {
      expect(isDisabled(getButton(tr('trip.cancel_submit', D)))).toBe(true);
      await advance(PREVIEW_RECHECK_MS);
    }
    expect(calls).toBe(PREVIEW_MAX_STALE);
    expect(screenText()).not.toContain(tr('trip.cancel_effect_grace', D));
    expect(screenText()).not.toContain(tr('trip.cancel_effect_loading', D));
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).toHaveBeenCalledWith('too_far', null);
  });

  it('a tap after the verdict expired asks again instead of confirming', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-05T16:00:00Z') });
    let calls = 0;
    backend.onPath('/rest/v1/rpc/preview_driver_cancellation', () => {
      calls += 1;
      return calls === 1 ? json(graceUntil(Date.now() + 60_000)) : json(COUNTED);
    });
    await open();
    await press(getButton(tr('trip.cancel_reason_too_far', D)));
    expect(screenText()).toContain(tr('trip.cancel_effect_grace', D));

    // The phone slept: the clock moved past changes_at, the timer has not run yet.
    vi.setSystemTime(new Date('2026-12-05T16:02:00Z'));
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).not.toHaveBeenCalled();
    await advance(0);
    expect(calls).toBe(2);
    expect(screenText()).toContain('no recibirás ofertas durante 15 minutos');
    await press(getButton(tr('trip.cancel_submit', D)));
    expect(onConfirm).toHaveBeenCalledWith('too_far', null);
  });

  it('"Elegir otro motivo" goes back to the list', async () => {
    await open();
    await press(getButton(tr('trip.cancel_reason_rider_asked', D)));
    await press(getButton(tr('trip.cancel_other_reason', D)));
    expect(getButton(tr('trip.cancel_reason_too_far', D))).toBeTruthy();
  });
});
