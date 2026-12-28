// TG-476: the card of the passenger was one button with the button to call inside, and on an iPhone
// VoiceOver never reaches what is inside another button. A tap anywhere on it still opens the chat.
import { expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { router } from 'expo-router';
import { RiderInfoCard } from '@/components/trip/RiderInfoCard';

it('calling and the chat are two buttons of their own', async () => {
  const onCall = vi.fn();
  await renderScreen(RiderInfoCard, { riderName: 'Pasajera Prueba', riderAvatarUrl: null, riderRating: 5, rideId: 'viaje', riderPhone: '+5350000001', onCall });
  const call = getButton('Llamar al pasajero');
  const chat = getButton('Chat con pasajero');
  for (const one of [call, chat]) expect((one as HTMLElement).parentElement!.closest('[role="button"]')).toBeNull();
  await press(call);
  expect(onCall).toHaveBeenCalledTimes(1);
  expect(router.push).not.toHaveBeenCalled();
  await press(chat);
  expect(router.push).toHaveBeenCalledTimes(1);
  expect(router.push).toHaveBeenCalledWith('/chat/viaje');
  expect(screenText()).toContain('Pasajera Prueba');
});
