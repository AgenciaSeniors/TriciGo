import { expect, it, vi } from 'vitest';
import type { PressableProps } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { i18n } from '@tricigo/i18n';
import { getButton, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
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

it.each(['es', 'en', 'pt'])('marks only the chosen delivery category in %s (R9-07)', async language => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', req => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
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
  const t = i18n.getFixedT(language, 'rider');
  const labels = ['documents', 'food', 'small_package', 'large_package', 'fragile']
    .map(key => t('delivery.category_' + key));
  selected.clear();
  await renderScreen(HomeScreen);
  await waitFor(() => getButton(labels[0]!));
  for (const index of [0, 4, 1, 0]) {
    await press(getButton(labels[index]!));
    for (const [i, label] of labels.entries()) {
      expect(getButton(label).getAttribute('aria-label')).toBe(label);
      expect(selected.get(label), label).toBe(i === index);
    }
  }
}, 30_000);
