import AsyncStorage from '@react-native-async-storage/async-storage';
import { createChatQueue, driverService } from '@tricigo/api';

// BUG-243: outgoing chat messages kept on the phone until the server has them.
// The rules (one entry per message, one send at a time, only the signed-in
// account's messages) live in createChatQueue, shared with the other app and the
// web. hooks/useChatOutbox keeps it going on every screen; the chat watches it.
export const chatQueue = createChatQueue('@tricigo/chat_outgoing_queue', {
  keys: () => AsyncStorage.getAllKeys(),
  getItem: (key) => AsyncStorage.getItem(key),
  setItem: (key, value) => AsyncStorage.setItem(key, value),
  removeItem: (key) => AsyncStorage.removeItem(key),
}, async (item) => {
  // After 12 minutes without data the server releases the ride, and his next
  // heartbeat gives it back if nobody took it (00686). The message can arrive
  // first. The driver is read from the server: this also runs while the app is
  // opening, before it knows its profile or its trip. Without a session for a
  // moment that read comes back empty, so an empty one is not an answer either.
  const driver = await driverService.getProfile(item.senderId);
  if (!driver) throw new Error('driver not read');
  const beat = await driverService.sendHeartbeat(driver.id);
  if (beat !== 'sent') throw new Error(`heartbeat: ${beat}`);
});
