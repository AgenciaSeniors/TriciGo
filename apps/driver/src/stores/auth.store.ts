import { create } from 'zustand';
import type { User } from '@tricigo/types';
import { useDriverStore } from './driver.store';

interface AuthState {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  isInitialized: boolean;
  /**
   * The account the Supabase session belongs to, as the auth listener last saw it: undefined while
   * none is known yet, null when signed out. `user` can still be the previous account while the new
   * one's row loads; what follows the session (the bell, the inbox) reads this (TG-164).
   */
  sessionUserId: string | null | undefined;
  /** Bumped every time `sessionUserId` changes. Work started for an older generation is dropped. */
  sessionGeneration: number;
  /** There is a session, and its account could not be read: the app waits and asks again (TG-501). */
  accountUnread: boolean;
  setUser: (user: User | null) => void;
  setLoading: (loading: boolean) => void;
  /** Nobody is shown while the account of the session is read again. Never the login: they are signed in. */
  waitForAccount: () => void;
  reset: () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  isAuthenticated: false,
  isLoading: true,
  isInitialized: false,
  sessionUserId: undefined,
  accountUnread: false,
  sessionGeneration: 0,
  setUser: (user) => {
    // First: with the user of this account and the profile of the previous one, the app opens.
    if (user) useDriverStore.getState().bindOwner(user.id);
    set({ user, isAuthenticated: !!user, isLoading: false, isInitialized: true, accountUnread: false });
  },
  setLoading: (isLoading) => set({ isLoading }),
  waitForAccount: () => set({ user: null, isAuthenticated: false, isLoading: true, accountUnread: true }),
  reset: () =>
    set({ user: null, isAuthenticated: false, isLoading: false, isInitialized: true, accountUnread: false }),
}));

/**
 * The account signed in, for what belongs to one account (its contacts, what it is writing). `user`
 * can still be the previous account while the new one's row loads, or if that read fails: then this
 * is undefined, and nothing of either is shown (TG-481). Signed out, too.
 */
export function signedInUserId({ user, sessionUserId }: Pick<AuthState, 'user' | 'sessionUserId'>): string | undefined {
  return sessionUserId === undefined || sessionUserId === user?.id ? user?.id : undefined;
}
