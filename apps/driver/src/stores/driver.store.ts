import { create } from 'zustand';
import type { DriverProfile } from '@tricigo/types';
import { shiftAfterServerRow } from '@/services/systemOfflineRecovery';

interface DriverState {
  /** The account everything here belongs to. Two drivers can use the same phone (TG-501). */
  ownerId: string | null;
  profile: DriverProfile | null;
  /**
   * The app's shift. Follows the server, except that a row saying the SYSTEM took
   * the driver offline does not end it (see shiftAfterServerRow): the recovery
   * decides, and ends it with setOnline(false) when it cannot reconnect.
   */
  isOnline: boolean;
  /**
   * The driver's own Conectarme/Desconectar is being written. The system-offline
   * recovery stays out of the way meanwhile, so it never lands a reconnect
   * after the driver's choice.
   */
  shiftChangeInFlight: boolean;
  /** True once the initial profile fetch has completed SUCCESSFULLY. */
  isProfileLoaded: boolean;
  /**
   * True when the last profile fetch FAILED (network/timeout/transient error)
   * rather than genuinely returning "no profile". Routing must not treat this
   * as "new user → onboarding"; the app keeps waiting/retrying instead.
   */
  profileLoadError: boolean;
  /**
   * This account is on screen now. What is here of another one goes before it shows, so its
   * approval never opens the app for this one. Only `setUser` of the auth store calls it.
   */
  bindOwner: (userId: string) => void;
  /** The profile of another account than the owner's is not taken: a late answer, an old copy. */
  setProfile: (profile: DriverProfile | null) => void;
  setOnline: (isOnline: boolean) => void;
  setShiftChangeInFlight: (inFlight: boolean) => void;
  setProfileLoaded: () => void;
  /** Mark that the profile fetch errored. Keeps any previously-loaded profile. */
  setProfileError: () => void;
  reset: () => void;
}

const EMPTY = {
  profile: null,
  isOnline: false,
  shiftChangeInFlight: false,
  isProfileLoaded: false,
  profileLoadError: false,
};

export const useDriverStore = create<DriverState>((set) => ({
  ownerId: null,
  ...EMPTY,
  bindOwner: (ownerId) =>
    set((state) => (state.ownerId === ownerId || state.profile?.user_id === ownerId ? { ownerId } : { ...EMPTY, ownerId })),
  setProfile: (profile) =>
    set((state) => {
      if (profile && state.ownerId && profile.user_id !== state.ownerId) return state;
      return {
        profile,
        isOnline: shiftAfterServerRow(state.isOnline, profile),
        isProfileLoaded: true,
        profileLoadError: false,
      };
    }),
  setOnline: (isOnline) => set({ isOnline }),
  setShiftChangeInFlight: (shiftChangeInFlight) => set({ shiftChangeInFlight }),
  setProfileLoaded: () => set({ isProfileLoaded: true, profileLoadError: false }),
  setProfileError: () => set({ profileLoadError: true }),
  reset: () => set({ ...EMPTY, ownerId: null }),
}));
