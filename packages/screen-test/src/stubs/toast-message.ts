// Screen tests — stand-in for react-native-toast-message. Toast.show is a spy:
// a test reads from it what the screen showed in a toast.
import { vi } from 'vitest';

function Toast() {
  return null;
}

Toast.show = vi.fn();
Toast.hide = vi.fn();

export default Toast;
