import AsyncStorage from '@react-native-async-storage/async-storage';
import { createChatQueue } from '@tricigo/api';

// BUG-243: outgoing chat messages kept on the phone until the server has them.
// The rules (one entry per message, one send at a time, only the signed-in
// account's messages) live in createChatQueue, shared with the other app and the
// web. hooks/useChatOutbox keeps it going on every screen; the chat watches it.
export const chatQueue = createChatQueue('@tricigo/chat_outgoing_queue', {
  keys: () => AsyncStorage.getAllKeys(),
  getItem: (key) => AsyncStorage.getItem(key),
  setItem: (key, value) => AsyncStorage.setItem(key, value),
  removeItem: (key) => AsyncStorage.removeItem(key),
});
