// ============================================================
// A referral code saved from a link is applied after login, with a toast. The
// toast said "Tu bono ha sido acreditado.", and the bonus is not credited then:
// apply_referral_code only records the referral as pending, and the bonus is
// paid by a trigger when the referred person completes a ride (money review of
// the screen-texts branch). It now says what the code's own screen says.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { i18n } from '@tricigo/i18n';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { useAuthStore } from '@/stores/auth.store';

const calls = vi.hoisted(() => ({ toasts: [] as Array<Record<string, unknown>>, applied: [] as string[] }));

vi.mock('react-native-toast-message', () => ({
  default: { show: (args: Record<string, unknown>) => calls.toasts.push(args), hide: () => undefined },
}));
vi.mock('expo-linking', () => ({
  addEventListener: () => ({ remove: () => undefined }),
  getInitialURL: async () => null,
  parse: () => ({ path: '', queryParams: {} }),
}));
vi.mock('@/lib/authLink', () => ({ handleAuthLink: async () => false }));
vi.mock('@tricigo/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tricigo/api')>()),
  referralService: {
    applyInviteCode: async (_userId: string, code: string) => {
      calls.applied.push(code);
      return { kind: 'referral' };
    },
  },
}));

import { useDeepLinkHandler } from '@/hooks/useDeepLinkHandler';

const RIDER = { id: '11111111-1111-4111-8111-111111111113', phone: '+5350000003', full_name: 'Pasajera Prueba', role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null } as const;

function App() {
  useDeepLinkHandler();
  return null;
}

beforeEach(async () => {
  calls.toasts.length = 0;
  calls.applied.length = 0;
  await AsyncStorage.setItem('pending_referral_code', 'AMIGO123');
  useAuthStore.getState().setUser(RIDER as never);
});

describe.each(['es', 'en', 'pt'])('the referral toast in %s', (lng) => {
  it('says the bonus comes later, not that it was credited', async () => {
    await i18n.changeLanguage(lng);
    await renderScreen(App);
    await waitFor(() => expect(calls.toasts).toHaveLength(1), 5000);
    expect(calls.applied).toEqual(['AMIGO123']);
    const [toast] = calls.toasts;
    expect(toast?.text1).toBe(i18n.t('rider:deeplink.referral_applied_title'));
    expect(toast?.text2).toBe(i18n.t('common:profile.referral_success_message'));
    expect(String(toast?.text2)).not.toMatch(/acreditado|credited|creditado/i);
  });
});
