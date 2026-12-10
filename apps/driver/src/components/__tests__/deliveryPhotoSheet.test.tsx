// ============================================================
// DeliveryPhotoSheet (driver, delivery phase): the recipient's code before the photo.
//
// TG-9, point 7: when validate_delivery_otp answered `no_otp_set`, the sheet marked the
// code as validated and let the driver take the photo. tg_rides_require_delivery_proof
// still wants a validated code, so the ride could not be completed and the driver was
// stuck at the door after uploading the photo.
// TG-9, point 8: a code the server already validated (before the app restarted) was asked
// for again, and each try counts towards the 5-per-10-minutes lock.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import { act, useState } from 'react';
import { getButton, getField, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { DeliveryPhotoSheet } from '../DeliveryPhotoSheet';

const OTP_FIELD = 'OTP de 4 dígitos';
const VALIDATE = () => tr('trip.validate_otp', { ns: 'driver' });
const TAKE_PHOTO = () => tr('trip.take_delivery_photo', { ns: 'driver' });

let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
});

function Sheet(props: { otpValidatedAt?: string | null }) {
  return <DeliveryPhotoSheet rideId="ride-1" phase="delivery" onPhotoUploaded={() => {}} {...props} />;
}

// The trip view reads the delivery details after the sheet can already be on screen.
let setValidatedAt: (v: string | null) => void = () => {};
function LateSheet() {
  const [validatedAt, set] = useState<string | null>(null);
  setValidatedAt = set;
  return <Sheet otpValidatedAt={validatedAt} />;
}

async function enterCode(code: string) {
  await typeInto(getField(OTP_FIELD), code);
  await press(getButton(VALIDATE()));
}

describe('delivery photo sheet', () => {
  it('opens the photo step after the recipient code is validated', async () => {
    backend.onPath('/rest/v1/rpc/validate_delivery_otp', () => json({ success: true }));
    await renderScreen(Sheet);

    await enterCode('1234');

    await waitFor(() => expect(queryAllButtons(TAKE_PHOTO())).toHaveLength(1), 2000);
  });

  it('a delivery without a code says it cannot be completed from the app, and does not open the photo step', async () => {
    backend.onPath('/rest/v1/rpc/validate_delivery_otp', () => json({ success: false, error: 'no_otp_set' }));
    await renderScreen(Sheet);

    await enterCode('1234');

    await waitFor(() => expect(screenText()).toContain(tr('trip.otp_missing', { ns: 'driver' })), 2000);
    expect(queryAllButtons(TAKE_PHOTO())).toHaveLength(0);
  });

  it('a code the server already validated is not asked for again', async () => {
    await renderScreen(Sheet, { otpValidatedAt: '2026-12-04T20:00:00Z' });

    expect(queryAllButtons(TAKE_PHOTO())).toHaveLength(1);
    expect(() => getField(OTP_FIELD)).toThrow();
    expect(backend.requests.filter((r) => r.path.includes('validate_delivery_otp'))).toHaveLength(0);
  });

  it('a validation that arrives after the sheet opened skips the code too', async () => {
    await renderScreen(LateSheet);
    expect(getField(OTP_FIELD)).toBeTruthy();

    await act(async () => setValidatedAt('2026-12-04T20:00:00Z'));

    expect(queryAllButtons(TAKE_PHOTO())).toHaveLength(1);
    expect(() => getField(OTP_FIELD)).toThrow();
  });
});
