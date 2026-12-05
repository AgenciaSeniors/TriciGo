// ============================================================
// The driver's "Cancelar viaje" sheet (00726, TG-64): the reasons, what cancelling does (from
// preview_driver_cancellation), the text required for "Otro motivo", and what it sends.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { CancelTripSheet } from '@/components/trip/CancelTripSheet';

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

async function open() {
  await renderScreen(CancelTripSheet, { visible: true, rideId: 'ride-1', onClose, onConfirm });
}

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/rpc/preview_driver_cancellation', (req) => json(previewBody(req)));
  onConfirm.mockReset();
  onClose.mockReset();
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

  it('"Elegir otro motivo" goes back to the list', async () => {
    await open();
    await press(getButton(tr('trip.cancel_reason_rider_asked', D)));
    await press(getButton(tr('trip.cancel_other_reason', D)));
    expect(getButton(tr('trip.cancel_reason_too_far', D))).toBeTruthy();
  });
});
