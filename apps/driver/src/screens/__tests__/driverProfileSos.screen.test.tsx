import { act } from 'react';
import { Alert, Linking } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Ride, User } from '@tricigo/types';
import { flush, getButton, isDisabled, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverRideStore } from '@/stores/ride.store';
import { useLocationStore } from '@/stores/location.store';
import DriverSafetyCenterScreen from '../../../app/profile/safety';

const USER = '00000000-0000-4000-8000-000000000001';
const RIDE = '00000000-0000-4000-8000-000000000002';
const REPORTS = '/rest/v1/incident_reports';
const BROADCAST = '/functions/v1/broadcast-emergency';
let backend: FakeSupabase;

function writes(path: string) {
  return backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith(path));
}

function unavailable() {
  return json({ message: 'Unavailable' }, { status: 503 });
}

beforeEach(() => {
  vi.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  backend = installFakeSupabase();
  backend.onPath(REPORTS, (req) => req.method === 'GET' ? json([]) : unavailable());
  backend.onFunction('broadcast-emergency', unavailable);
  useAuthStore.setState({ user: { id: USER } as User });
  useDriverRideStore.setState({ activeTrip: null });
  useLocationStore.setState({ latitude: null, longitude: null });
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function openDialog() {
  await press(getButton(tr('safety.sos_title')));
  const [title, body, buttons] = vi.mocked(Alert.alert).mock.calls.at(-1)!;
  expect(title).toBe(tr('safety.sos_title'));
  expect(body).toBe(tr('safety.sos_body'));
  const cancel = buttons?.find((button) => button.style === 'cancel');
  const call = buttons?.find((button) => button.style === 'destructive');
  expect(cancel?.text).toBe(tr('safety.sos_cancel'));
  expect(call?.text).toBe(tr('safety.sos_call_emergency'));
  expect(call?.onPress).toBeTypeOf('function');
  return {
    cancel: () => act(async () => { cancel?.onPress?.(); }),
    confirm: () => act(async () => { call!.onPress!(); }),
  };
}

it('does not send a profile SOS or dial before confirmation or on cancel', async () => {
  useDriverRideStore.setState({ activeTrip: { id: RIDE } as Ride });
  await renderScreen(DriverSafetyCenterScreen);
  const dialog = await openDialog();
  await dialog.cancel();
  await flush();
  expect(writes(REPORTS)).toHaveLength(0);
  expect(writes(BROADCAST)).toHaveLength(0);
  expect(Linking.openURL).not.toHaveBeenCalled();
});

it('dials once without a ride or GPS, blocks repeats while waiting and recovers on failure', async () => {
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => { finish = resolve; });
  backend.onFunction('broadcast-emergency', () => pending);
  await renderScreen(DriverSafetyCenterScreen);
  await (await openDialog()).confirm();
  await waitFor(() => expect(writes(BROADCAST)).toHaveLength(1));
  expect(writes(BROADCAST)[0]!.body).toMatchObject({ latitude: null, longitude: null });
  expect(writes(BROADCAST)[0]!.body).not.toHaveProperty('ride_id');
  expect(writes(REPORTS)).toHaveLength(0);
  expect(Linking.openURL).toHaveBeenCalledExactlyOnceWith('tel:106');

  const busy = getButton(tr('safety.sos_processing'));
  expect(isDisabled(busy)).toBe(true);
  await press(busy);
  expect(Alert.alert).toHaveBeenCalledTimes(1);
  await act(async () => { finish(unavailable()); });
  await waitFor(() => expect(isDisabled(getButton(tr('safety.sos_title')))).toBe(false));
  await (await openDialog()).cancel();
  expect(Alert.alert).toHaveBeenCalledTimes(2);
  expect(writes(BROADCAST)).toHaveLength(1);
  expect(writes(REPORTS)).toHaveLength(0);
  expect(Linking.openURL).toHaveBeenCalledTimes(1);
});

it('keeps the ride context and dials 106 even if both writes fail', async () => {
  useDriverRideStore.setState({ activeTrip: { id: RIDE } as Ride });
  useLocationStore.setState({ latitude: 22, longitude: -80 });
  await renderScreen(DriverSafetyCenterScreen);
  await (await openDialog()).confirm();
  await waitFor(() => {
    expect(writes(REPORTS)).toHaveLength(1);
    expect(writes(BROADCAST)).toHaveLength(1);
    expect(isDisabled(getButton(tr('safety.sos_title')))).toBe(false);
  });
  expect(writes(REPORTS)[0]!.body).toMatchObject({
    ride_id: RIDE, reported_by: USER, against_user_id: null, type: 'sos', severity: 'critical',
  });
  expect(writes(BROADCAST)[0]!.body).toMatchObject({ ride_id: RIDE, latitude: 22, longitude: -80 });
  expect(Linking.openURL).toHaveBeenCalledExactlyOnceWith('tel:106');
});
