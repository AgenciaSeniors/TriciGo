import { statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ASSISTANT_CHARACTERS } from '@tricigo/utils';
import { MOUTH_FPS, mouthAt, VOICE_TICK_MS, type Mouth } from '@tricigo/ui/character';
import { VOICES } from '../voices';

const TICK = VOICE_TICK_MS / 1000;
/** The mouths of a whole greeting, one for each picture that is drawn. */
const film = (mouths: string): Mouth[] => Array.from({ length: Math.ceil(mouths.length / 2 / MOUTH_FPS / TICK) }, (_, n) => mouthAt(mouths, n * TICK));

describe('mouthAt', () => {
  it.each<[string, string, Mouth]>([
    ['at rest', 'AAAAAA', -1], ['almost closed', 'CACACA', -1], ['an e', 'GCHCGC', 0], ['an a', 'SBUBXA', 1], ['an o', 'OQQQOP', 2], ['a u', 'IRISIR', 2],
  ])('%s', (_name, mouths, mouth) => {
    expect(mouthAt(mouths, 0)).toBe(mouth);
  });
  it('one picture with the lips together closes them: a b that is not seen is not a b', () => {
    expect(mouthAt('XAZZXA', 0)).toBe(-1);
    expect(mouthAt('XAXAXAZZ', 0)).toBe(1);
  });
  it('goes with the time', () => {
    const mouths = 'AAAAAA' + 'XAXAXA' + 'OQOQOQ';
    expect([0, 0.075, 0.15].map((at) => mouthAt(mouths, at))).toEqual([-1, 1, 2]);
  });
  it.each([['before it starts', -1], ['when it is over', 60], ['when nobody knows', NaN]])('closed %s', (_name, at) => {
    expect(mouthAt('XAXAXA', at)).toBe(-1);
  });
  it('closed with letters that are not of the recording', () => {
    expect(mouthAt('x', 0)).toBe(-1);
    expect(mouthAt('', 0)).toBe(-1);
  });
});

describe('the four greetings', () => {
  it.each(ASSISTANT_CHARACTERS.map(({ id, name }) => [name, id] as const))('%s says who they are, and the mouth lasts what the sound lasts', (name, id) => {
    const { source, words, second, mouths } = VOICES[id];
    expect(words.join(' ')).toContain(name);
    // Two lines of a small phone each, so that they do not cover the mouth.
    for (const part of words) expect(part.length).toBeLessThanOrEqual(62);
    // The second part comes in when nothing is being said.
    for (const at of [second - 0.05, second, second + 0.05]) expect(mouthAt(mouths, at)).toBe(-1);
    expect(mouths).toMatch(/^([A-Y][A-Y]|ZZ)+$/);
    // The recordings have 40 kbit a second, always the same.
    const seconds = statSync(join(dirname(fileURLToPath(import.meta.url)), '..', (source as { uri: string }).uri)).size * 8 / 40_000;
    expect(Math.abs(mouths.length / 2 / MOUTH_FPS - seconds)).toBeLessThan(0.4);
    // It starts and ends closed, and uses the four.
    const drawn = film(mouths);
    expect(new Set(drawn)).toEqual(new Set([-1, 0, 1, 2]));
    expect(drawn[0]).toBe(-1);
    expect(drawn[drawn.length - 1]).toBe(-1);
  });
});
