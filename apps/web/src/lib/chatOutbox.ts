import { createChatQueue } from '@tricigo/api';

// Outgoing chat messages kept in this browser until the server has them. The
// rules (one entry per message, one send at a time, only the signed-in
// account's messages) live in createChatQueue, shared with the two apps.
// components/ChatOutbox keeps it going on every page; the chat watches it.
export const chatQueue = createChatQueue('tricigo_chat_outgoing_queue', {
  keys: () => Object.keys(window.localStorage),
  getItem: (key) => window.localStorage.getItem(key),
  setItem: (key, value) => window.localStorage.setItem(key, value),
  removeItem: (key) => window.localStorage.removeItem(key),
});
