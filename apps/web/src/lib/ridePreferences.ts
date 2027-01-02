import type { RidePreferences } from '@tricigo/types';

/**
 * The saved preferences without the contradiction "quiet ride" plus
 * "conversation welcome". The rider app can still save both, and the driver
 * would see the two chips. Quiet wins: a talkative rider loses little with a
 * silent driver, and someone who asked for silence does lose with a chatty one.
 */
export function coherentRidePreferences(saved: RidePreferences | null | undefined): RidePreferences {
  if (!saved) return {};
  return saved.quiet_mode && saved.conversation_ok ? { ...saved, conversation_ok: false } : saved;
}
