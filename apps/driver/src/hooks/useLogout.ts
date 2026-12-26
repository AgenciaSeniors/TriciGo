import { useCallback } from 'react';
import { removePushTokenBeforeLogout, restorePushRegistrationAfterLogoutFailure } from './useNotifications';
import { authService } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useOnboardingStore } from '@/stores/onboarding.store';

/**
 * BUG-299 — Sign out + reset every auth-adjacent zustand store.
 *
 * Returns a stable async callback safe to use inside `onPress` handlers
 * and dependency arrays. After it resolves, the RootNavigator effect in
 * `apps/driver/app/_layout.tsx` (~line 196) sees `!isAuthenticated` and
 * redirects to `/(auth)/login` automatically — no `router.replace` needed
 * at the call site.
 *
 * First removes this phone's push token within a 3-second best-effort budget,
 * while the session still permits the delete. Notification preferences persist.
 *
 * Resets, in order:
 *   1. Supabase auth session via `authService.signOut()`. If it fails,
 *      retain the session stores and restore push registration so a live
 *      session is never left with notifications paused.
 *   2. `useAuthStore.reset()` — clears `user`, `isAuthenticated`.
 *   3. `useDriverStore.reset()` — clears `driverProfile`, profile-loaded flag.
 *   4. `useOnboardingStore.reset()` — clears any half-filled form data so
 *      a new account starting on the same device doesn't see ghost values
 *      (BUG-299: a driver who typed the wrong phone, scrolls to "Cerrar
 *      sesión" in personal-info, then logs back in shouldn't see their
 *      old draft).
 *
 * Used by:
 *   - `apps/driver/app/onboarding/pending.tsx` (existing escape, refactored
 *     to share this hook)
 *   - `apps/driver/src/components/onboarding/SwitchAccountFooter.tsx`
 *     (BUG-299: new escape from personal-info / vehicle-info / documents /
 *     review)
 */
export function useLogout() {
  const resetAuth = useAuthStore((s) => s.reset);
  const resetDriver = useDriverStore((s) => s.reset);
  const resetOnboarding = useOnboardingStore((s) => s.reset);

  /** Whether they signed out: without an answer of the server, the session stays. */
  return useCallback(async (): Promise<boolean> => {
    // Whose session it is, also while its account could not be read (TG-501).
    const account = () => { const { user, sessionUserId } = useAuthStore.getState(); return sessionUserId ?? user?.id; };
    await removePushTokenBeforeLogout(account());
    try {
      await authService.signOut();
    } catch {
      // Keep the stores consistent with the session Supabase retained.
      restorePushRegistrationAfterLogoutFailure(account());
      return false;
    }
    resetAuth();
    resetDriver();
    resetOnboarding();
    return true;
  }, [resetAuth, resetDriver, resetOnboarding]);
}
