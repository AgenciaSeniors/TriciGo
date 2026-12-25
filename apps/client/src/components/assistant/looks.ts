// The four of La Parada (TG-38), as this app draws them.
import type { ImageSourcePropType } from 'react-native';
import type { RiderAssistantCharacter } from '@tricigo/types';
import type { CharacterFilm, Recording } from '@tricigo/ui/character';

export interface RiderCast {
  /** The four waiting in the street. `ratio`: width over height. */
  street: { source: ImageSourcePropType; ratio: number };
  /** `spot`: where they stand in that picture, left and width as fractions of its width. */
  looks: Record<RiderAssistantCharacter, CharacterFilm & { spot: readonly [number, number] }>;
  /** Their spoken greetings, in Spanish. One that is not recorded yet is silence. */
  recordings: Partial<Record<RiderAssistantCharacter, Recording>>;
}

/** null until their pictures are made: then the assistant is the app itself, and nobody is asked to choose. */
export const CAST: RiderCast | null = null;

export const WORDS: Record<RiderAssistantCharacter, { aboutKey: string; lineKey: string; helloKey: string; waitKey: string }> = {
  nena: { aboutKey: 'assistant.about_nena', lineKey: 'assistant.line_nena', helloKey: 'assistant.hello_nena', waitKey: 'assistant.wait_nena' },
  yoel: { aboutKey: 'assistant.about_yoel', lineKey: 'assistant.line_yoel', helloKey: 'assistant.hello_yoel', waitKey: 'assistant.wait_yoel' },
  keyla: { aboutKey: 'assistant.about_keyla', lineKey: 'assistant.line_keyla', helloKey: 'assistant.hello_keyla', waitKey: 'assistant.wait_keyla' },
  chago: { aboutKey: 'assistant.about_chago', lineKey: 'assistant.line_chago', helloKey: 'assistant.hello_chago', waitKey: 'assistant.wait_chago' },
};
