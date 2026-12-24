import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioMode } from 'expo-audio';

// The sounds of both apps (an offer, a ride accepted, a ride completed). iOS refuses some audio modes,
// and a refused mode used to leave the iPhone without any sound at all.

const phone = vi.hoisted(() => ({
  os: 'ios' as 'ios' | 'android',
  /** What the phone answers instead of taking the mode. */
  modeError: null as Error | null,
  /** The mode the phone took, or null while it took none. */
  mode: null as Partial<AudioMode> | null,
  played: [] as unknown[],
}));

vi.mock('react-native', () => ({ Platform: { get OS() { return phone.os; } } }));

vi.mock('expo-audio', () => ({
  setAudioModeAsync: async (mode: Partial<AudioMode>) => {
    if (phone.modeError) throw phone.modeError;
    // validateAudioMode in expo-audio 55.0.15, ios/AudioUtils.swift. Android has no such check.
    if (phone.os === 'ios' && !mode.playsInSilentMode) {
      if (mode.interruptionMode === 'duckOthers') {
        throw new Error('playsInSilentMode == false and duckOthers == true cannot be set on iOS');
      }
      if (mode.allowsRecording) {
        throw new Error('playsInSilentMode == false and allowsRecording == true cannot be set on iOS');
      }
      if (mode.shouldPlayInBackground) {
        throw new Error('playsInSilentMode == false and staysActiveInBackground == true cannot be set on iOS.');
      }
    }
    phone.mode = mode;
  },
  createAudioPlayer: (source: unknown) => ({
    volume: 1,
    addListener: () => ({ remove: () => {} }),
    remove: () => {},
    play: () => { phone.played.push(source); },
  }),
}));

const NEW_REQUEST = 'new_request.wav';

/** The app has just opened: the sounds are registered and no audio mode has been set yet. */
async function openApp(os: 'ios' | 'android') {
  phone.os = os;
  vi.resetModules();
  const sounds = await import('../sounds.native');
  sounds.registerSoundAssets({ new_request: NEW_REQUEST });
  return sounds;
}

beforeEach(() => {
  phone.modeError = null;
  phone.mode = null;
  phone.played = [];
});

describe('playSound on a phone', () => {
  it('plays the offer sound on an iPhone', async () => {
    const { playSound } = await openApp('ios');
    await playSound('new_request');
    expect(phone.played).toEqual([NEW_REQUEST]);
  });

  it('leaves the silent switch of an iPhone in charge', async () => {
    const { playSound } = await openApp('ios');
    await playSound('new_request');
    expect(phone.mode).toMatchObject({ playsInSilentMode: false });
  });

  it('plays on Android too, and lowers the music meanwhile', async () => {
    const { playSound } = await openApp('android');
    await playSound('new_request');
    expect(phone.played).toEqual([NEW_REQUEST]);
    expect(phone.mode).toMatchObject({ interruptionMode: 'duckOthers' });
  });

  it.each(['ios', 'android'] as const)('plays on %s even when the phone refuses the audio mode', async (os) => {
    phone.modeError = new Error('the audio session is busy');
    const { playSound } = await openApp(os);
    await playSound('new_request');
    expect(phone.played).toEqual([NEW_REQUEST]);
  });
});
