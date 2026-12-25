import React from 'react';
import { AppState, Platform } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { audioPlayers } from '@tricigo/screen-test/expo-audio';
import { renderScreen } from '@tricigo/screen-test/dom';
import { useVoice, type Voice } from '@tricigo/ui/character';
import { VOICES } from '../voices';

let voice: Voice<keyof typeof VOICES>;
let screen: Awaited<ReturnType<typeof renderScreen>>;
function Probe() {
  voice = useVoice(VOICES);
  return null;
}
const last = () => audioPlayers()[audioPlayers().length - 1]!;
/** Says it, and the phone starts to sound. */
const start = async (character: Parameters<typeof voice.say>[0] = 'pancho') => {
  await act(async () => { voice.say(character); });
  await act(async () => { last().tell({ playing: true, currentTime: 0.05 }); });
};
const quiet = () => {
  expect(voice.speaking).toBeNull();
  expect(voice.mouth()).toBe(-1);
  for (const player of audioPlayers()) {
    expect(player.removed).toBe(true);
    // On Android, taking a player away does not silence it.
    expect(player.pause.mock.invocationCallOrder[0]).toBeLessThan(player.remove.mock.invocationCallOrder[0]!);
    expect(player.release).toHaveBeenCalledTimes(1);
  }
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  screen = await renderScreen(Probe);
});
afterEach(() => vi.restoreAllMocks());

describe('useVoice', () => {
  it('says the greeting, with its words from the first sound to the last', async () => {
    quiet();
    await act(async () => { voice.say('yani'); });
    expect(last().source).toBe(VOICES.yani.source);
    expect(last().play).toHaveBeenCalledTimes(1);
    // Asked, and it does not sound yet.
    expect(voice.speaking).toBeNull();
    await act(async () => { last().tell({ playing: true, currentTime: 0.05 }); });
    expect(voice.speaking).toBe(VOICES.yani.words[0]);
    // What is said is written when it is said.
    await act(async () => { last().tell({ playing: true, currentTime: VOICES.yani.second }); });
    expect(voice.speaking).toBe(VOICES.yani.words[1]);
    await act(async () => { last().tell({ didJustFinish: true, currentTime: 5.6 }); });
    quiet();
  });
  it('the mouth goes with the sound, also between two messages of the phone', async () => {
    await start('rafa');
    // The «ue» of «¡Buenas!»: closed for the b, and then round and open.
    await act(async () => { last().tell({ playing: true, currentTime: 0.08 }); });
    expect(voice.mouth()).toBe(-1);
    vi.advanceTimersByTime(80);
    expect(voice.mouth()).toBe(1);
    // A phone that says nothing for a while does not move a mouth that nobody hears.
    await act(async () => { last().tell({ playing: true, currentTime: 0.08 }); });
    vi.advanceTimersByTime(300);
    const stuck = voice.mouth();
    for (let ms = 0; ms < 2000; ms += 80) {
      vi.advanceTimersByTime(80);
      expect(voice.mouth()).toBe(stuck);
    }
  });
  it('one voice at a time', async () => {
    await start('pancho');
    await start('mariela');
    expect(audioPlayers()).toHaveLength(2);
    expect(audioPlayers()[0]!.removed).toBe(true);
    expect(voice.speaking).toBe(VOICES.mariela.words[0]);
    // What the first one still says is nobody's.
    await act(async () => { audioPlayers()[0]!.tell({ didJustFinish: true }); });
    expect(voice.speaking).toBe(VOICES.mariela.words[0]);
    // Twice before the phone is ready: only the last one plays.
    await act(async () => { voice.say('yani'); voice.say('rafa'); });
    expect(audioPlayers().slice(2).map((player) => player.source)).toEqual([VOICES.rafa.source]);
  });
  it('stops when it is told', async () => {
    await start();
    await act(async () => { voice.stop(); });
    quiet();
    // And when nothing had started.
    await act(async () => { voice.say('pancho'); voice.stop(); });
    quiet();
  });
  it('stops when the screen is left, and when the app is', async () => {
    let state: (state: string) => void = () => {};
    vi.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, handler: typeof state) => { state = handler; return { remove: () => {} }; }) as never);
    await screen.unmount();
    screen = await renderScreen(Probe);
    await start();
    await act(async () => { state('active'); });
    expect(voice.speaking).not.toBeNull();
    await act(async () => { state('inactive'); });
    quiet();
    await start();
    await screen.unmount();
    expect(last().removed).toBe(true);
  });
  it('a call takes the sound away: it ends there, and nothing is left to go on by itself', async () => {
    await start();
    await act(async () => { last().tell({ playing: false, currentTime: 1.2 }); });
    quiet();
    // A phone that is loading is not one that was silenced.
    await start();
    await act(async () => { last().tell({ playing: false, isBuffering: true, currentTime: 1.2 }); });
    expect(voice.speaking).not.toBeNull();
  });
  it('one that never sounds is forgotten', async () => {
    await act(async () => { voice.say('pancho'); });
    await act(async () => { last().tell({ playing: false }); });
    expect(last().removed).toBe(false);
    await act(async () => { vi.advanceTimersByTime(4000); });
    quiet();
    // One that does sound is not cut.
    await start();
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(voice.speaking).not.toBeNull();
  });
  it('a phone without sound changes nothing', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(createAudioPlayer).mockImplementationOnce(() => { throw new Error('no player'); });
    await act(async () => { voice.say('pancho'); });
    quiet();
    vi.mocked(setAudioModeAsync).mockRejectedValueOnce(new Error('no session'));
    await start();
    expect(voice.speaking).not.toBeNull();
  });
  it.each([
    // expo-audio throws on an iPhone with playsInSilentMode false and duckOthers together.
    ['ios', { playsInSilentMode: false, interruptionMode: 'mixWithOthers' }],
    ['android', { interruptionMode: 'duckOthers' }],
  ] as const)('what it asks of the sound on %s', async (os, mode) => {
    vi.spyOn(Platform, 'OS', 'get').mockReturnValue(os);
    await start();
    expect(vi.mocked(setAudioModeAsync).mock.calls.at(-1)).toEqual([mode]);
  });
});
