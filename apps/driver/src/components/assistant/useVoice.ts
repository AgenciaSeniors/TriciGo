import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { createAudioPlayer, setAudioModeAsync, type AudioMode, type AudioPlayer } from 'expo-audio';
import type { AssistantCharacter } from '@tricigo/types';
import { mouthAt, VOICE_TICK_MS, VOICES, type Mouth } from './voices';

export interface Voice {
  /** The words that are being said now, from the first sound to the last one. */
  speaking: string | null;
  /** What the mouth does at this instant. */
  mouth: () => Mouth;
  say: (character: AssistantCharacter) => void;
  stop: () => void;
}

/** One that has not started by then is not coming. */
const START_MS = 4000;
/** The phone says where the sound is every tick. Between two messages the clock goes on, and not much longer. */
const DRIFT_S = 0.3;
// The switch of an iPhone silences it, and there expo-audio throws if other sounds are lowered too. On
// Android the voice lowers the music while it lasts; it does not know whether the phone is in silence.
const MODE: () => Partial<AudioMode> = () => (Platform.OS === 'ios'
  ? { playsInSilentMode: false, interruptionMode: 'mixWithOthers' }
  : { interruptionMode: 'duckOthers' });

/**
 * The recorded greeting of a character: one at a time, and only while the driver is looking at the screen.
 * A player is made for each time it is said and thrown away when it ends: one that stays goes on by itself
 * when a call is over. Without sound, everything else is as if nobody had tried.
 */
export function useVoice(): Voice {
  const [speaking, setSpeaking] = useState<string | null>(null);
  const turn = useRef(0);
  const player = useRef<{ it: AudioPlayer; off: () => void; giveUp: ReturnType<typeof setTimeout> } | null>(null);
  const sound = useRef<{ character: AssistantCharacter; time: number; at: number } | null>(null);

  const stop = useCallback(() => {
    turn.current++;
    sound.current = null;
    setSpeaking(null);
    const now = player.current;
    player.current = null;
    if (!now) return;
    clearTimeout(now.giveUp);
    try {
      now.off();
      // On Android, taking a player away does not silence it.
      now.it.pause();
      now.it.remove();
      now.it.release();
    } catch (error) {
      console.warn('[Assistant] the voice did not close:', error instanceof Error ? error.name : 'error');
    }
  }, []);

  const say = useCallback((character: AssistantCharacter) => {
    stop();
    const mine = turn.current;
    const play = () => {
      if (mine !== turn.current) return;
      try {
        const it = createAudioPlayer(VOICES[character].source, { updateInterval: VOICE_TICK_MS });
        const listener = it.addListener('playbackStatusUpdate', (status) => {
          if (mine !== turn.current) return;
          if (status.playing) {
            const { words, second } = VOICES[character];
            setSpeaking(words[status.currentTime < second ? 0 : 1]);
            sound.current = { character, time: status.currentTime, at: performance.now() };
          } else if (status.didJustFinish || (sound.current && !status.isBuffering)) {
            // It ended, or the phone gave the sound to something else: a call.
            stop();
          }
        });
        player.current = { it, off: () => listener.remove(), giveUp: setTimeout(() => { if (mine === turn.current && !sound.current) stop(); }, START_MS) };
        it.play();
      } catch (error) {
        console.warn('[Assistant] no voice:', error instanceof Error ? error.name : 'error');
        stop();
      }
    };
    setAudioModeAsync(MODE()).then(play, play);
  }, [stop]);

  const mouth = useCallback((): Mouth => {
    const now = sound.current;
    return now ? mouthAt(VOICES[now.character].mouths, now.time + Math.min((performance.now() - now.at) / 1000, DRIFT_S)) : -1;
  }, []);

  // Another screen on top, this one gone, or the app away.
  useFocusEffect(useCallback(() => stop, [stop]));
  useEffect(() => stop, [stop]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => { if (state !== 'active') stop(); });
    return () => subscription.remove();
  }, [stop]);

  return useMemo(() => ({ speaking, mouth, say, stop }), [speaking, mouth, say, stop]);
}
