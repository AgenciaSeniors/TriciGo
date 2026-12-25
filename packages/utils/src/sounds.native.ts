/**
 * Sound feedback utilities — native implementation.
 * Metro resolves this file on iOS/Android; webpack ignores `.native.ts`.
 * Static import ensures expo-audio is registered as a bundle dependency.
 *
 * Migrated from expo-av (deprecated, no SDK 55 / new-arch build) to
 * expo-audio, the official replacement. Same public API (registerSoundAssets
 * / playSound / triggerFeedback) — only the native player implementation changed.
 */

import { Platform } from 'react-native';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { triggerHaptic } from './haptics';

export type SoundEvent =
  | 'ride_accepted'
  | 'driver_arrived'
  | 'trip_completed'
  | 'new_request'
  | 'destination_arrived';

/** Map sound events to the asset require() call.
 *  Each app must register its own sound map via `registerSoundAssets()`. */
let soundAssets: Partial<Record<SoundEvent, any>> = {};

/**
 * Register sound file assets from the app.
 * Must be called from the app entry (e.g. _layout.tsx) because require()
 * paths must resolve relative to the app, not the utils package.
 *
 * @example
 * registerSoundAssets({
 *   ride_accepted: require('../assets/sounds/ride_accepted.mp3'),
 *   new_request: require('../assets/sounds/new_request.mp3'),
 * });
 */
export function registerSoundAssets(
  assets: Partial<Record<SoundEvent, any>>,
): void {
  soundAssets = { ...soundAssets, ...assets };
}

// Cache loaded AudioPlayer instances
const soundCache = new Map<SoundEvent, AudioPlayer>();

/** The driver has seconds to answer an offer, so an iPhone plays it with the silent switch on too. */
const SOUNDS_IN_SILENCE: SoundEvent = 'new_request';

/**
 * The audio mode is one for the whole app, and the voice of the navigation follows it too: it is set
 * before each sound. If the phone refuses it, the sound plays with the mode the phone already has.
 */
async function setAudioMode(playsInSilentMode: boolean): Promise<void> {
  try {
    await setAudioModeAsync({
      playsInSilentMode,
      shouldPlayInBackground: false,
      // Android lowers the music meanwhile. On iOS expo-audio throws if that comes with playsInSilentMode: false.
      interruptionMode: Platform.OS === 'ios' ? 'mixWithOthers' : 'duckOthers',
    });
  } catch {
    // Not a reason to stay silent
  }
}

/**
 * Play a short notification sound for a ride event.
 * Silently no-ops if no asset is registered.
 */
export async function playSound(event: SoundEvent): Promise<void> {
  const asset = soundAssets[event];
  if (!asset) return;

  try {
    await setAudioMode(event === SOUNDS_IN_SILENCE);

    // Release previous instance if exists
    const cached = soundCache.get(event);
    if (cached) {
      try {
        cached.remove();
      } catch {
        // Ignore release errors
      }
      soundCache.delete(event);
    }

    // Create and play
    const player = createAudioPlayer(asset);
    player.volume = 0.8;
    soundCache.set(event, player);

    // Auto-release after playback finishes
    player.addListener('playbackStatusUpdate', (status) => {
      if (status.didJustFinish) {
        try {
          player.remove();
        } catch {
          // Ignore release errors
        }
        soundCache.delete(event);
        // The silent switch is in charge of the app again
        if (event === SOUNDS_IN_SILENCE) void setAudioMode(false);
      }
    });

    player.play();
  } catch {
    // Sound playback failed (e.g. no permissions, no audio device)
  }
}

/**
 * Trigger combined sound + haptic feedback for ride events.
 * Runs both in parallel for instantaneous feedback.
 */
export async function triggerFeedback(
  event: SoundEvent,
  hapticType: 'light' | 'medium' | 'heavy' | 'success' | 'warning' | 'error' = 'medium',
): Promise<void> {
  await Promise.all([
    playSound(event),
    triggerHaptic(hapticType),
  ]);
}
