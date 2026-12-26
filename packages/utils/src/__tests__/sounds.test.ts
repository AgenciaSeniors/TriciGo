import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioMode } from 'expo-audio';

// The sounds of both apps (an offer, a ride accepted, a ride completed). iOS refuses some audio modes,
// and a refused mode used to leave the iPhone without any sound at all.

const phone = vi.hoisted(() => ({
  os: 'ios' as 'ios' | 'android',
  /** The silent switch of the iPhone. */
  silenced: false,
  /** What the phone answers instead of taking the mode. */
  modeError: null as Error | null,
  /** The mode the phone has. It is one for the whole app: the voice of the navigation follows it too. */
  mode: {} as Partial<AudioMode>,
  heard: [] as unknown[],
  /** Let the sound that is playing reach its end. */
  finish: () => {},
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
    addListener: (_event: string, listener: (status: { didJustFinish: boolean }) => void) => {
      phone.finish = () => listener({ didJustFinish: true });
      return { remove: () => {} };
    },
    remove: () => {},
    play: () => {
      if (phone.os === 'ios' && phone.silenced && !phone.mode.playsInSilentMode) return;
      phone.heard.push(source);
    },
  }),
}));

const OFFER = 'new_request.wav';
const ACCEPTED = 'ride_accepted.wav';

/** The app has just opened: the sounds are registered and no audio mode has been set yet. */
async function openApp(os: 'ios' | 'android') {
  phone.os = os;
  vi.resetModules();
  const sounds = await import('../sounds.native');
  sounds.registerSoundAssets({ new_request: OFFER, ride_accepted: ACCEPTED });
  return sounds;
}

beforeEach(() => {
  phone.silenced = false;
  phone.modeError = null;
  phone.mode = {};
  phone.heard = [];
  phone.finish = () => {};
});

describe('playSound on a phone', () => {
  it('plays every sound on an iPhone', async () => {
    const { playSound } = await openApp('ios');
    await playSound('ride_accepted');
    await playSound('new_request');
    expect(phone.heard).toEqual([ACCEPTED, OFFER]);
  });

  it('plays only the offer on an iPhone with the silent switch on, whatever sounded before', async () => {
    phone.silenced = true;
    const { playSound } = await openApp('ios');
    await playSound('ride_accepted');
    await playSound('new_request');
    await playSound('ride_accepted');
    expect(phone.heard).toEqual([OFFER]);
  });

  it('puts the silent switch back in charge of the app when the offer ends', async () => {
    const { playSound } = await openApp('ios');
    await playSound('new_request');
    phone.finish();
    await vi.waitFor(() => expect(phone.mode).toMatchObject({ playsInSilentMode: false }));
  });

  it('plays on Android too, and lowers the music meanwhile', async () => {
    const { playSound } = await openApp('android');
    await playSound('new_request');
    expect(phone.heard).toEqual([OFFER]);
    expect(phone.mode).toMatchObject({ interruptionMode: 'duckOthers' });
  });

  it.each(['ios', 'android'] as const)('plays on %s even when the phone refuses the audio mode', async (os) => {
    phone.modeError = new Error('the audio session is busy');
    const { playSound } = await openApp(os);
    await playSound('new_request');
    expect(phone.heard).toEqual([OFFER]);
  });
});
