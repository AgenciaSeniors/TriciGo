import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import type { StageMode } from './CharacterStage';
import type { Mouth, Recording } from './mouth';
import { useVoice } from './useVoice';

/** How long the mouth moves for a text of this length. */
const talkingMs = (text: string) => Math.min(Math.max(text.length * 55, 2500), 6200);

/**
 * What a character does at each moment, and their recorded greeting.
 *
 * The recording is always the same: it is for who has just chosen them (`chosen`), with nothing serious to
 * hear. There is only one language of it, and one that is not made yet is silence.
 */
export function useCharacter<Id extends string>({ id, recordings, chosen, ready, said, text, mood, waiting, quiet }: {
  id: Id;
  recordings: Partial<Record<Id, Recording>>;
  /** Somebody chose them just now: they say hello aloud. Opening it again the day after is not choosing. */
  chosen: boolean;
  /** What there is to say first is known. */
  ready: boolean;
  /** Which thing is being said: the mouth moves once for each. Empty while there is none. */
  said: string;
  /** Its words: how long the mouth moves. */
  text: string;
  mood: 'normal' | 'glad' | 'serious';
  waiting: boolean;
  /** This is not the moment to be heard. */
  quiet: boolean;
}): {
  mode: StageMode;
  /** For CharacterStage. */
  voice: { mouth: () => Mouth; text: string } | undefined;
  /** Whether there is something to listen to, for the round button. */
  canSpeak: boolean;
  toggle: () => void;
  onArrived: () => void;
} {
  const [arrived, setArrived] = useState(false);
  const [talkingUntil, setTalkingUntil] = useState(0);
  const [, wake] = useState(0);
  useEffect(() => {
    if (!said || !arrived) return;
    const ms = talkingMs(text);
    setTalkingUntil(Date.now() + ms);
    const timer = setTimeout(() => wake((n) => n + 1), ms + 20);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each thing said
  }, [said, arrived]);

  const { speaking, mouth, say, stop } = useVoice(recordings);
  const canSpeak = arrived && !quiet && mood !== 'serious' && id in recordings;
  useEffect(() => { if (!canSpeak) stop(); }, [canSpeak, stop]);
  const due = useRef(chosen);
  const known = arrived && ready;
  useEffect(() => {
    if (!due.current || !known) return;
    // Now or never: nobody starts to talk later, when the person is doing something else.
    due.current = false;
    if (!canSpeak) return;
    let here = true;
    AccessibilityInfo.isScreenReaderEnabled().then((reader) => { if (here && !reader) say(id); }, () => {});
    return () => { here = false; };
  }, [known, canSpeak, id, say]);

  const talking = Date.now() < talkingUntil;
  // Who can be heard does not move the mouth in silence.
  const mode: StageMode = !arrived ? 'arrive' : waiting ? 'think' : speaking ? 'talk' : mood === 'serious' ? 'serious'
    : talking ? (mood === 'glad' ? 'glad' : canSpeak ? 'idle' : 'talk') : 'idle';
  return {
    mode, canSpeak, voice: speaking ? { mouth, text: speaking } : undefined,
    toggle: () => (speaking ? stop() : say(id)),
    onArrived: useCallback(() => setArrived(true), []),
  };
}
