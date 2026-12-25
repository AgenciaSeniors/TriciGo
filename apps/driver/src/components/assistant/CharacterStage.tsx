import React from 'react';
import type { AssistantCharacter } from '@tricigo/types';
import { CharacterStage as Stage } from '@tricigo/ui/character';
import { LOOKS } from './looks';
import { usePalette } from './parts';

export type { StageMode } from '@tricigo/ui/character';

/** One of the four of La Piquera, in their city. */
export function CharacterStage({ character, ...stage }: { character: AssistantCharacter } & Omit<React.ComponentProps<typeof Stage>, 'look' | 'colors'>) {
  const palette = usePalette();
  return <Stage look={LOOKS[character]} colors={{ paper: palette.bg.paper, ink: palette.ink.primary }} {...stage} />;
}
