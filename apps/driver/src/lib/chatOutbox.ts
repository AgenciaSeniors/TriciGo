import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppError, createChatQueue, driverService } from '@tricigo/api';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverStore } from '@/stores/driver.store';

// BUG-243: outgoing chat messages kept on the phone until the server has them.
// The rules (one entry per message, one send at a time, only the signed-in
// account's messages) live in createChatQueue, shared with the other app and the
// web. hooks/useChatOutbox keeps it going on every screen; the chat watches it.
export const chatQueue = createChatQueue('@tricigo/chat_outgoing_queue', {
  keys: () => AsyncStorage.getAllKeys(),
  getItem: (key) => AsyncStorage.getItem(key),
  setItem: (key, value) => AsyncStorage.setItem(key, value),
  removeItem: (key) => AsyncStorage.removeItem(key),
}, async (item, reason) => {
  // After 12 minutes without data the server releases the ride, its chat answers
  // "closed", and the next heartbeat gives the ride back (00686). The message
  // can arrive before that heartbeat: send it now and try once more.
  const driverId = useDriverStore.getState().profile?.id;
  const closed = reason instanceof AppError && reason.code === 'CHAT_CLOSED';
  if (!closed || !driverId || useDriverRideStore.getState().activeTrip?.id !== item.rideId) return false;
  await driverService.sendHeartbeat(driverId);
  return true;
});
