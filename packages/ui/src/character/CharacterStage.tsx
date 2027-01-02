import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, useWindowDimensions, View, type ImageSourcePropType, type ImageStyle } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '../Text';
import { VOICE_TICK_MS, type Mouth } from './mouth';
import { useMotionLevel } from '../motion/motionStore';

/** Left, top, width and height of a patch, as fractions of the body picture. */
type Box = readonly [number, number, number, number];

/** The pictures of one character, and where their mouth and their eyes are. */
export interface CharacterFilm {
  pictures: {
    talk: ImageSourcePropType;
    think: ImageSourcePropType;
    glad: ImageSourcePropType;
    serious: ImageSourcePropType;
    /** Three mouths and the closed eyes, painted over `talk`. */
    mouths: readonly [ImageSourcePropType, ImageSourcePropType, ImageSourcePropType];
    eyes: ImageSourcePropType;
    arrive: ImageSourcePropType;
    city: ImageSourcePropType;
    face: ImageSourcePropType;
  };
  mouth: Box;
  eyes: Box;
  /** Width over height of `arrive`. */
  arriveRatio: number;
  /** How much the body goes up on a 360-point phone, so the four heads start at the same height. */
  up: number;
}

/** Width over height of the body pictures. */
export const BODY_RATIO = 720 / 907;
/** How much of the end of the picture is under the sheet with the words. */
export const SHEET_OVER = 22;
/** Where the four heads start, on a 360-point phone. */
const CROWN = 47;
/**
 * Where the body goes. With big letters the picture is low: the body gets smaller from the top of the head, and the
 * sheet does not hide the mouth.
 */
export function bodyBox({ up, mouth }: CharacterFilm, width: number, height: number) {
  const point = width / 360;
  const chin = ((mouth[1] + mouth[3]) * width) / BODY_RATIO + up * point;
  const scale = Math.max(0.4, Math.min(1, (height - SHEET_OVER - 8 - CROWN * point) / (chin - CROWN * point)));
  return { left: (width * (1 - scale)) / 2, top: (CROWN - (CROWN - up) * scale) * point, width: width * scale };
}

/** The phone's clock and battery are read over roofs and trees: the sky gets lighter behind them. */
export function SkyFade() {
  const { top } = useSafeAreaInsets();
  return <LinearGradient pointerEvents="none" colors={['rgba(255, 251, 245, 0.86)', 'rgba(255, 251, 245, 0.62)', 'rgba(255, 251, 245, 0)']} locations={[0, 0.55, 1]} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: top + 22 }} />;
}

export type StageMode = 'arrive' | 'talk' | 'idle' | 'think' | 'glad' | 'serious';

/** Eight pictures a second, as a plasticine film: things change, they do not slide. */
const TICK_MS = 125;
const MOUTHS = [0, 1, 0, 2, -1, 1, 2, 0, 1, -1, -1] as const;
const ARRIVE_STEPS = 10;
/** A tablet does not need a head of forty centimetres. */
const MAX_WIDTH = 520;
/** What two lines of words take at the end of the picture. */
const WORDS_ROOM = 76;

function useTicks(running: boolean, ms = TICK_MS): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setTick((value) => value + 1), ms);
    return () => clearInterval(id);
  }, [running, ms]);
  return tick;
}

const patch = ([left, top, width, height]: Box, shown: boolean): ImageStyle => ({
  position: 'absolute', left: `${left * 100}%`, top: `${top * 100}%`, width: `${width * 100}%`, height: `${height * 100}%`, opacity: shown ? 1 : 0,
});

/** Mouths while they talk, the ones of the sound if there is one, and a blink now and then. The only part that is drawn all the time. */
function Face({ look, talking, sound, seen }: { look: CharacterFilm; talking: boolean; sound?: () => Mouth; seen: boolean }) {
  const tick = useTicks(seen, sound ? VOICE_TICK_MS : TICK_MS);
  const mouth = sound ? sound() : talking ? MOUTHS[(tick * 7 + (tick >> 2) * 3) % MOUTHS.length] : -1;
  const blinking = tick % 29 < 2 && tick > 2;
  return (
    <>
      {look.pictures.mouths.map((source, index) => (
        <Image key={index} source={source} fadeDuration={0} style={patch(look.mouth, mouth === index)} />
      ))}
      <Image source={look.pictures.eyes} fadeDuration={0} style={patch(look.eyes, blinking)} />
    </>
  );
}

function Arrival({ look, width, height, onArrived }: { look: CharacterFilm; width: number; height: number; onArrived?: () => void }) {
  const step = Math.min(useTicks(true), ARRIVE_STEPS);
  const arrived = useRef(onArrived);
  arrived.current = onArrived;
  useEffect(() => {
    if (step < ARRIVE_STEPS) return;
    const id = setTimeout(() => arrived.current?.(), 500);
    return () => clearTimeout(id);
  }, [step]);
  const vehicle = Math.min(width * 0.88, (height - 48) * look.arriveRatio);
  const left = 1 - step / ARRIVE_STEPS;
  return (
    <Image
      source={look.pictures.arrive}
      fadeDuration={0}
      style={{
        position: 'absolute', bottom: 26 + (step < ARRIVE_STEPS && step % 2 ? 3 : 0), left: (width - vehicle) / 2, width: vehicle, height: vehicle / look.arriveRatio,
        // From the left, because every one of them looks to the right. Slower as it gets there.
        transform: [{ translateX: -left * left * width * 1.05 }],
      }}
    />
  );
}

/**
 * The character in their city. All the poses stay mounted: a picture that is decoded when it is
 * needed leaves a hole for an instant. On a phone that keeps still (`basic`: it asks for less
 * movement, or it is a weak one) nothing moves; the pose still changes.
 */
export function CharacterStage({ look, mode, height, label, voice, colors, hidden = false, onArrived }: {
  look: CharacterFilm;
  mode: StageMode;
  height: number;
  label: string;
  /** What is being said aloud: the mouth of each instant, and the words for who does not hear them. */
  voice?: { mouth: () => Mouth; text: string };
  /** Of the words. */
  colors: { paper: string; ink: string };
  /** Out of sight, behind the keyboard: the face is not drawn. */
  hidden?: boolean;
  onArrived?: () => void;
}) {
  const width = Math.min(useWindowDimensions().width, MAX_WIDTH);
  const still = useMotionLevel() === 'basic';
  const [onTop, setOnTop] = useState(true);
  useFocusEffect(useCallback(() => {
    setOnTop(true);
    return () => setOnTop(false);
  }, []));
  const arriving = mode === 'arrive' && !still;
  const body = bodyBox(look, width, height);
  // While they are heard on a short phone they stand a little higher, or the words would cover the mouth that says them.
  const mouthEnds = body.top + ((look.mouth[1] + look.mouth[3]) * body.width) / BODY_RATIO;
  const lift = voice ? Math.min(Math.max(mouthEnds - (height - WORDS_ROOM), 0), 16) : 0;
  const pose = mode === 'think' || mode === 'serious' ? mode : mode === 'glad' || mode === 'arrive' ? 'glad' : 'talk';

  const arrived = useRef(onArrived);
  arrived.current = onArrived;
  useEffect(() => {
    if (mode === 'arrive' && still) arrived.current?.();
  }, [mode, still]);

  return (
    <View testID="assistant-stage" style={[styles.stage, { height }]} accessible accessibilityRole="image" accessibilityLabel={label}>
      <Image source={look.pictures.city} fadeDuration={0} resizeMode="cover" style={[StyleSheet.absoluteFill, styles.fill]} />
      <View style={{ width, height }}>
        {arriving ? (
          <Arrival look={look} width={width} height={height} onArrived={onArrived} />
        ) : (
          <View testID={`assistant-pose-${pose}`} style={{ position: 'absolute', ...body, top: body.top - lift, aspectRatio: BODY_RATIO }}>
            {(['talk', 'think', 'glad', 'serious'] as const).map((name) => (
              <Image key={name} source={look.pictures[name]} fadeDuration={0} style={[StyleSheet.absoluteFill, styles.fill, { opacity: name === pose ? 1 : 0 }]} />
            ))}
            {pose === 'talk' && !still ? <Face look={look} talking={mode === 'talk'} sound={voice?.mouth} seen={onTop && !hidden} /> : null}
          </View>
        )}
      </View>
      <SkyFade />
      {voice ? (
        <View testID="assistant-voice-text" pointerEvents="none" style={[styles.words, { backgroundColor: colors.paper }]}>
          <Text variant="bodySmall" maxFontSizeMultiplier={1.3} style={{ color: colors.ink, fontSize: 15, lineHeight: 19, fontWeight: '600', textAlign: 'center' }}>{voice.text}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stage: { overflow: 'hidden', alignItems: 'center', backgroundColor: '#E9D5B7' },
  fill: { width: '100%', height: '100%' },
  // Over the edge of the sheet that covers the end of the picture.
  words: { position: 'absolute', bottom: 28, left: 14, right: 14, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 5 },
});
