import React, { useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, useWindowDimensions, View, type ImageStyle } from 'react-native';
import type { AssistantCharacter } from '@tricigo/types';
import { useReduceMotion } from '@/hooks/useReduceMotion';
import { BODY_RATIO, LOOKS, type CharacterLook } from './looks';
import { SkyFade } from './parts';

export type StageMode = 'arrive' | 'talk' | 'idle' | 'think' | 'glad' | 'serious';

/** Eight pictures a second, as a plasticine film: things change, they do not slide. */
const TICK_MS = 125;
const MOUTHS = [0, 1, 0, 2, -1, 1, 2, 0, 1, -1, -1] as const;
const ARRIVE_STEPS = 10;
/** A tablet does not need a head of forty centimetres. */
const MAX_WIDTH = 520;

function useTicks(running: boolean): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setTick((value) => value + 1), TICK_MS);
    return () => clearInterval(id);
  }, [running]);
  return tick;
}

const patch = ([left, top, width, height]: readonly [number, number, number, number], shown: boolean): ImageStyle => ({
  position: 'absolute', left: `${left * 100}%`, top: `${top * 100}%`, width: `${width * 100}%`, height: `${height * 100}%`, opacity: shown ? 1 : 0,
});

/** Mouths while they talk and a blink now and then. The only part that is drawn eight times a second. */
function Face({ look, talking }: { look: CharacterLook; talking: boolean }) {
  const tick = useTicks(true);
  const mouth = talking ? MOUTHS[(tick * 7 + (tick >> 2) * 3) % MOUTHS.length] : -1;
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

function Arrival({ look, width, height, onArrived }: { look: CharacterLook; width: number; height: number; onArrived?: () => void }) {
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
        // Slower as it gets there.
        transform: [{ translateX: left * left * width * 1.05 }],
      }}
    />
  );
}

/**
 * The character in their city. All the poses stay mounted: a picture that is decoded when it is
 * needed leaves a hole for an instant. With "reduce motion" nothing moves; the pose still changes.
 */
export function CharacterStage({ character, mode, height, label, onArrived }: {
  character: AssistantCharacter;
  mode: StageMode;
  height: number;
  label: string;
  onArrived?: () => void;
}) {
  const width = Math.min(useWindowDimensions().width, MAX_WIDTH);
  const still = useReduceMotion();
  const look = LOOKS[character];
  // Nobody is drawn until the phone says whether it wants movement: whoever arrives was not there.
  const arriving = mode === 'arrive' && still !== true;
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
        {arriving ? (still === null ? null : (
          <Arrival look={look} width={width} height={height} onArrived={onArrived} />
        )) : (
          <View testID={`assistant-pose-${pose}`} style={{ position: 'absolute', left: 0, right: 0, top: (look.up * width) / 360, aspectRatio: BODY_RATIO }}>
            {(['talk', 'think', 'glad', 'serious'] as const).map((name) => (
              <Image key={name} source={look.pictures[name]} fadeDuration={0} style={[StyleSheet.absoluteFill, styles.fill, { opacity: name === pose ? 1 : 0 }]} />
            ))}
            {pose === 'talk' && still === false ? <Face look={look} talking={mode === 'talk'} /> : null}
          </View>
        )}
      </View>
      <SkyFade />
    </View>
  );
}

const styles = StyleSheet.create({
  stage: { overflow: 'hidden', alignItems: 'center', backgroundColor: '#E9D5B7' },
  fill: { width: '100%', height: '100%' },
});
