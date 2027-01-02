import React from 'react';
import { Text } from '@tricigo/ui/Text';
import { CharacterPicker } from '@tricigo/ui/character';
import { useTranslation } from '@tricigo/i18n';
import { ASSISTANT_CHARACTERS } from '@tricigo/utils';
import type { AssistantCharacter } from '@tricigo/types';
import { LOOKS, STREET } from './looks';
import { Choice, Emergency, usePalette } from './parts';

/** La Piquera: the four waiting in the street. */
export function StreetPicker({ selected, height, onSelect, onTalk }: {
  selected: AssistantCharacter;
  height: number;
  onSelect: (character: AssistantCharacter) => void;
  onTalk: () => void;
}) {
  const { t } = useTranslation('driver');
  const palette = usePalette();
  const characters = ASSISTANT_CHARACTERS.map(({ id, name, place }) => {
    const { pictures, spot, vehicleKey, lineKey } = LOOKS[id];
    return { id, name, spot, face: pictures.face, label: t('assistant.picture_label', { name, vehicle: t(vehicleKey), place }), about: `${t(vehicleKey)} · ${place}`, line: t(lineKey) };
  });
  return (
    <CharacterPicker characters={characters} street={STREET} selected={selected} height={height} onSelect={onSelect} colors={{ sheet: palette.bg.elev1, ink: palette.ink.primary, inkSoft: palette.ink.secondary }}>
      <Choice primary title={t('assistant.talk_to', { name: characters.find(({ id }) => id === selected)!.name })} onPress={onTalk} testID="assistant-talk" />
      <Text variant="bodySmall" style={{ color: palette.ink.secondary, textAlign: 'center' }}>{t('assistant.automatic_note')}</Text>
      <Emergency />
    </CharacterPicker>
  );
}
