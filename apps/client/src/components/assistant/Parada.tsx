// La Parada: the four who can answer a passenger (TG-38), and the screen of the one they chose.
import React, { useEffect, useState } from 'react';
import { Keyboard, Pressable, StatusBar, useWindowDimensions, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { SCREEN_GUTTER, SCREEN_HEADER_TOP } from '@tricigo/theme';
import { Ionicons } from '@expo/vector-icons';
import { Button } from '@tricigo/ui/Button';
import { CharacterPicker, CharacterStage, SHEET_OVER, useCharacter } from '@tricigo/ui/character';
import { KeyboardAwareView } from '@tricigo/ui/KeyboardAwareView';
import { HEADER_TITLE_INSET } from '@tricigo/ui/ScreenHeader';
import { ScreenTitle } from '@tricigo/ui/ScreenTitle';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { RIDER_CHARACTERS } from '@tricigo/utils';
import type { AssistantMood, RiderAssistantCharacter } from '@tricigo/types';
import { useTokens } from '@/hooks/useTokens';
import { useRideStore } from '@/stores/ride.store';
import { useThemeStore } from '@/stores/theme.store';
import { WORDS, type RiderCast } from './looks';
import { BackButton, callPolice, Quiet, VoiceButton } from './parts';

/** Whom to talk to: the street with the four. */
export function Parada({ cast, selected, onSelect, onTalk, onBack }: {
  cast: RiderCast;
  selected: RiderAssistantCharacter;
  onSelect: (character: RiderAssistantCharacter) => void;
  onTalk: () => void;
  onBack: () => void;
}) {
  const { t } = useTranslation('rider');
  const tokens = useTokens();
  const { height } = useWindowDimensions();
  const characters = RIDER_CHARACTERS.map(({ id, name, place }) => {
    const about = t(WORDS[id].aboutKey);
    return {
      id, name, spot: cast.looks[id].spot, face: cast.looks[id].pictures.face,
      label: t('assistant.picture_label', { name, about, place }), about: `${about} · ${place}`, line: t(WORDS[id].lineKey),
    };
  });
  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={{ flex: 1, backgroundColor: tokens.bg.paper }}>
      <StatusBar barStyle="dark-content" translucent backgroundColor="transparent" />
      <CharacterPicker characters={characters} street={cast.street} selected={selected} height={Math.min(height * 0.5, 420)} onSelect={onSelect} colors={{ sheet: tokens.bg.paper, ink: tokens.ink.primary, inkSoft: tokens.ink.secondary }}>
        <Button title={t('assistant.talk_to', { name: characters.find(({ id }) => id === selected)!.name })} size="lg" fullWidth onPress={onTalk} testID="assistant-talk" />
        <Text variant="bodySmall" style={{ color: tokens.ink.secondary, textAlign: 'center' }}>{t('assistant.picker_note')}</Text>
        <Quiet icon="call-outline" title={t('assistant.emergency')} onPress={callPolice} testID="assistant-emergency" />
      </CharacterPicker>
      <BackButton onStage onPress={onBack} />
    </SafeAreaView>
  );
}

/** The one they chose, in their city, over the conversation. */
export function CharacterScreen({ cast, character, chosen, talk, onBack, onChange, children }: {
  cast: RiderCast;
  character: RiderAssistantCharacter;
  /** Just now: they say hello aloud. */
  chosen: boolean;
  /** What is going on in the conversation. */
  talk: { ready: boolean; open: boolean; said: string; text: string; mood: AssistantMood; waiting: boolean; asking: boolean };
  onBack: () => void;
  onChange: () => void;
  children: React.ReactNode;
}) {
  const { t, i18n } = useTranslation('rider');
  const tokens = useTokens();
  const dark = useThemeStore((state) => state.resolvedScheme === 'dark');
  const insets = useSafeAreaInsets();
  const { width, height, fontScale } = useWindowDimensions();
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setTyping(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setTyping(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const { name, place } = RIDER_CHARACTERS.find((one) => one.id === character)!;
  // In somebody else's car nobody speaks aloud.
  const riding = useRideStore((state) => state.activeRide?.status === 'in_progress' || state.activeRide?.status === 'arrived_at_destination');
  const { mode, voice, canSpeak, toggle, onArrived } = useCharacter({
    id: character, recordings: cast.recordings, chosen, ...talk, quiet: !talk.open || riding || talk.asking || typing || !i18n.language.startsWith('es'),
  });
  const stage = Math.round(fontScale >= 1.5 ? height * 0.26 : talk.asking ? Math.min(width * 0.8, height * 0.37) : Math.min(width * 0.94, height * 0.43));
  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={{ flex: 1, backgroundColor: tokens.bg.paper }}>
      <StatusBar barStyle={typing && dark ? 'light-content' : 'dark-content'} translucent backgroundColor="transparent" />
      <KeyboardAwareView>
        {/* Hidden and not removed: they do not arrive again when the keyboard closes. */}
        <View style={typing ? { height: 0, overflow: 'hidden' } : null}>
          <CharacterStage look={cast.looks[character]} mode={mode} height={stage} voice={voice} hidden={typing} onArrived={onArrived} colors={{ paper: tokens.bg.paper, ink: tokens.ink.primary }} label={t('assistant.picture_label', { name, about: t(WORDS[character].aboutKey), place })} />
        </View>
        <View style={{ flex: 1, marginTop: typing ? insets.top : -SHEET_OVER, borderTopLeftRadius: 24, borderTopRightRadius: 24, overflow: 'hidden', backgroundColor: tokens.bg.paper }}>
          {/* As in the driver app: with big letters "Cambiar" goes down a line and the name is never broken. While they
              write, the corner is of the way back, and the name does not keep the width that it had before. */}
          <View style={{ flexDirection: 'row', flexWrap: typing ? 'nowrap' : 'wrap', alignItems: 'center', columnGap: 10, paddingHorizontal: SCREEN_GUTTER, paddingTop: SCREEN_HEADER_TOP, paddingBottom: 6 }}>
            <View style={typing ? { flexGrow: 1, flexShrink: 1, paddingLeft: HEADER_TITLE_INSET } : { flexGrow: 1, maxWidth: '100%' }}>
              <ScreenTitle style={{ color: tokens.ink.primary }}>{name}</ScreenTitle>
              <Text variant="bodySmall" style={{ color: tokens.ink.secondary }}>{t('assistant.automatic')}</Text>
            </View>
            {/* Nobody changes in the middle of a question. */}
            {typing ? null : (
              <Pressable onPress={onChange} accessibilityRole="button" accessibilityLabel={t('assistant.change_label')} hitSlop={8} testID="assistant-change">
                <View style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Ionicons name="swap-horizontal" size={20} color={tokens.ink.primary} />
                  <Text variant="bodySmall" style={{ color: tokens.ink.primary, fontWeight: '600' }}>{t('assistant.change')}</Text>
                </View>
              </Pressable>
            )}
          </View>
          {children}
        </View>
      </KeyboardAwareView>
      <BackButton onStage={!typing} onPress={onBack} />
      {canSpeak ? <VoiceButton name={name} speaking={!!voice} onPress={toggle} /> : null}
    </SafeAreaView>
  );
}
