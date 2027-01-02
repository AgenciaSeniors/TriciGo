import { beforeEach, expect, it } from 'vitest';
import { flush, renderScreen } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import ProfileScreen from '../../../app/(tabs)/profile';
import EditProfileScreen from '../../../app/profile/edit';
import EditVehicleScreen from '../../../app/profile/edit-vehicle';

const DRIVER_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', () => json([]));
  useAuthStore.setState({
    user: { id: USER_ID, role: 'driver', full_name: 'Mara Perez' } as never,
    isAuthenticated: true,
    isLoading: false,
  });
  useDriverStore.setState({ profile: null });
});

it('uses two orange-backed initials in the driver profile', async () => {
  const { container } = await renderScreen(ProfileScreen);
  const initials = [...container.querySelectorAll('[dir="auto"]')]
    .find((el) => el.textContent === 'MP');
  expect(initials?.parentElement?.style.backgroundColor).toBe('rgb(255, 77, 0)');
});

it('uses the onboarding make example in Edit Vehicle', async () => {
  useDriverStore.setState({ profile: { id: DRIVER_ID } as never });
  const { container } = await renderScreen(EditVehicleScreen);
  await flush();
  const placeholders = [...container.querySelectorAll<HTMLInputElement>('input[placeholder]')]
    .map((input) => input.placeholder);
  expect(placeholders).toContain(tr('onboarding.vehicle_make_placeholder', { ns: 'driver' }));
  expect(placeholders).not.toContain('Custom');
});

it('uses the shared off switch for deliveries in Edit Profile', async () => {
  const { container } = await renderScreen(EditProfileScreen);
  const label = tr('onboarding.accepts_deliveries', { ns: 'driver' });
  const input = container.querySelector<HTMLInputElement>(`input[role="switch"][aria-label="${label}"]`);
  expect(input?.checked).toBe(false);
  expect((input?.previousElementSibling as HTMLElement).style.backgroundColor).toBe('rgb(82, 82, 82)');
});
