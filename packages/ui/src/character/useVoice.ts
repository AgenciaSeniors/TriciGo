import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { createAudioPlayer, setAudioModeAsync, type AudioMode, type AudioPlayer } from 'expo-audio';
import { mouthAt, VOICE_TICK_MS, type Mouth, type Recording } from './mouth';

export interface Voice<Id extends string = string> {
  /** The words that are being said now, from the first sound to the last one. */
  speaking: string | null;
  /** What the mouth does at this instant. */
  mouth: () => Mouth;
  say: (character: Id) => void;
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
 * The recorded greeting of a character: one at a time, and only while somebody is looking at the screen.
 * `recordings` has to be the same object in every render. A character without one says nothing.
 * A player is made for each time it is said and thrown away when it ends: one that stays goes on by itself
 * when a call is over. Without sound, everything else is as if nobody had tried.
 */
export function useVoice<Id extends string>(recordings: Partial<Record<Id, Recording>>): Voice<Id> {
  const [speaking, setSpeaking] = useState<string | null>(null);
  const turn = useRef(0);
  const player = useRef<{ it: AudioPlayer; off: () => void; giveUp: ReturnType<typeof setTimeout> } | null>(null);
  const sound = useRef<{ mouths: string; time: number; at: number } | null>(null);
  const onTop = useRef(false);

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

  const say = useCallback((character: Id) => {
    stop();
    const recording = recordings[character];
    if (!recording) return;
    const { source, words, second, mouths } = recording;
    const mine = turn.current;
    const play = () => {
      // They left, or called, before it could start: the phone would play it all the same.
      if (mine !== turn.current || !onTop.current || AppState.currentState !== 'active') return;
      try {
        const it = createAudioPlayer(source, { updateInterval: VOICE_TICK_MS });
        const listener = it.addListener('playbackStatusUpdate', (status) => {
          if (mine !== turn.current) return;
          if (status.playing) {
            setSpeaking(words[status.currentTime < second ? 0 : 1]);
            sound.current = { mouths, time: status.currentTime, at: performance.now() };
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
  }, [recordings, stop]);

  const mouth = useCallback((): Mouth => {
    const now = sound.current;
    return now ? mouthAt(now.mouths, now.time + Math.min((performance.now() - now.at) / 1000, DRIFT_S)) : -1;
  }, []);

  // Another screen on top, this one gone, or the app away.
  useFocusEffect(useCallback(() => {
    onTop.current = true;
    return () => { onTop.current = false; stop(); };
  }, [stop]));
  useEffect(() => stop, [stop]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => { if (state !== 'active') stop(); });
    return () => subscription.remove();
  }, [stop]);

  return useMemo(() => ({ speaking, mouth, say, stop }), [speaking, mouth, say, stop]);
}
