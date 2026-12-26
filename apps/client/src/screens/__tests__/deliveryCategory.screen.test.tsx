import { expect, it, vi } from 'vitest';
import type { PressableProps } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { i18n } from '@tricigo/i18n';
import { getButton, getField, press, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));

// React Native Web does not forward accessibilityState.selected to the DOM.
// Observe what the screen sends to each native button while using real presses.
const selected = vi.hoisted(() => new Map<string, boolean | undefined>());
vi.mock('react-native', async original => {
  const rn = await original<typeof import('react-native')>();
  return {
    ...rn,
    Pressable: (props: PressableProps) => {
      if (props.accessibilityLabel) selected.set(props.accessibilityLabel, props.accessibilityState?.selected);
      return <rn.Pressable {...props} />;
    },
  };
});

async function openDelivery(language: string) {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', req => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  // Available vehicles have a plain label, without a disabled reason.
  backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () =>
    json(['moto', 'triciclo', 'auto', 'confort'].map(vehicle_type => ({
      vehicle_type,
      available_count: 1,
      max_weight_kg: 20,
      max_length_cm: 60,
      max_width_cm: 60,
      max_height_cm: 60,
      accepted_categories: ['documentos', 'comida', 'paquete_pequeno', 'paquete_grande', 'fragil'],
    }))),
  );
  const rider = { id: '11111111-1111-4111-8111-111111111111', role: 'customer' };
  await backend.signIn(rider);
  useAuthStore.getState().setUser(rider as never);
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  await i18n.changeLanguage(language);
  const ride = useRideStore.getState();
  ride.resetAll();
  ride.setPickup('A', { latitude: 23.1357, longitude: -82.3666 });
  ride.setDropoff('B', { latitude: 23.1296, longitude: -82.4001 });
  ride.setServiceType('mensajeria');
  ride.setFlowStep('selecting');
  selected.clear();
  await renderScreen(HomeScreen);
}

const categories = ['documents', 'food', 'small_package', 'large_package', 'fragile'];

it.each(['en', 'pt'])('localizes delivery vehicles, categories and the recipient field in %s (R9-06)', async language => {
  await openDelivery(language);
  // Read the requested catalog directly. A fallback to Spanish would mask a missing key.
  const label = (key: string): string => {
    const value = i18n.getResource(language, 'rider', key);
    if (typeof value !== 'string' || !value.trim()) throw new Error('Missing rider translation for ' + key);
    return value;
  };
  const vehicles = ['moto_standard', 'triciclo_basico', 'auto_standard', 'auto_confort'];
  const names = [
    ...vehicles.map(vehicle => label('service_type.' + vehicle)),
    ...categories.map(category => label('delivery.category_' + category)),
  ];
  const placeholder = label('delivery.recipient_name_placeholder');
  const field = await waitFor(() => getField(placeholder));
  expect(field.placeholder).toBe(placeholder);
  for (const name of names) {
    const button = getButton(name);
    expect(button.getAttribute('aria-label')).toBe(name);
    expect(button.textContent).toBe(name);
  }
  await typeInto(field, 'Recipient 06');
  expect(useRideStore.getState().draft.delivery.recipientName).toBe('Recipient 06');
}, 30_000);

it.each(['es', 'en', 'pt'])('marks only the chosen delivery category in %s (R9-07)', async language => {
  await openDelivery(language);
  const t = i18n.getFixedT(language, 'rider');
  const labels = categories.map(key => t('delivery.category_' + key));
  await waitFor(() => getButton(labels[0]!));
  for (const index of [0, 4, 1, 0]) {
    await press(getButton(labels[index]!));
    for (const [i, label] of labels.entries()) {
      expect(getButton(label).getAttribute('aria-label')).toBe(label);
      expect(selected.get(label), label).toBe(i === index);
    }
  }
}, 30_000);
