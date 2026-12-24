import { expect } from 'vitest';
import Toast from 'react-native-toast-message';
import { safetyHistoryCases } from '@tricigo/screen-test/safetyHistory';
import { useAuthStore } from '@/stores/auth.store';
import SafetyScreen from '../../../app/profile/safety';

safetyHistoryCases(SafetyScreen, (id) => {
  useAuthStore.setState({
    user: id ? { id, role: 'customer', full_name: 'QA' } as never : null,
    isAuthenticated: !!id,
    isLoading: false,
  });
}, (message) => {
  if (message) {
    expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', text1: message }));
  } else {
    expect(Toast.show).not.toHaveBeenCalled();
  }
});
