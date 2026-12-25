// La Parada: the four who can answer a passenger (TG-38), and the screen of the one they chose.
import React, { useEffect, useState } from 'react';
import { Keyboard, Pressable, StatusBar, useWindowDimensions, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Button } from '@tricigo/ui/Button';
import { CharacterPicker, CharacterStage, useCharacter } from '@tricigo/ui/character';
import { KeyboardAwareView } from '@tricigo/ui/KeyboardAwareView';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { RIDER_CHARACTERS } from '@tricigo/utils';
import type { AssistantMood, RiderAssistantCharacter } from '@tricigo/types';
import { useTokens } from '@/hooks/useTokens';
import { useRideStore } from '@/stores/ride.store';
import { useThemeStore } from '@/stores/theme.store';
import { WORDS, type RiderCast } from './looks';

/** Over the picture, in a corner. */
function RoundButton({ icon, label, onPress }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; onPress: () => void }) {
  const tokens = useTokens();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={6}>
      <View style={{ width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: tokens.bg.paper }}>
        <Ionicons name={icon} size={22} color={tokens.ink.primary} />
      </View>
    </Pressable>
  );
}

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
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const characters = RIDER_CHARACTERS.map(({ id, name, place }) => {
    const about = t(WORDS[id].aboutKey);
    return {
      id, name, spot: cast.looks[id].spot, face: cast.looks[id].pictures.face,
      label: t('assistant.picture_label', { name, about, place }), about: `${about} · ${place}`, line: t(WORDS[id].lineKey),
    };
  });
  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={{ flex: 1, backgroundColor: tokens.bg.elev1 }}>
      <StatusBar barStyle="dark-content" translucent backgroundColor="transparent" />
      <CharacterPicker characters={characters} street={cast.street} selected={selected} height={Math.min(height * 0.5, 420)} onSelect={onSelect} colors={{ sheet: tokens.bg.elev1, ink: tokens.ink.primary, inkSoft: tokens.ink.secondary }}>
        <Button title={t('assistant.talk_to', { name: characters.find(({ id }) => id === selected)!.name })} size="lg" fullWidth onPress={onTalk} testID="assistant-talk" />
        <Text variant="bodySmall" style={{ color: tokens.ink.secondary, textAlign: 'center' }}>{t('assistant.picker_note')}</Text>
      </CharacterPicker>
      <View style={{ position: 'absolute', top: insets.top + 6, left: 12 }}>
        <RoundButton icon="chevron-back" label={t('common:back')} onPress={onBack} />
      </View>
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
    <SafeAreaView edges={['bottom', 'left', 'right']} style={{ flex: 1, backgroundColor: tokens.bg.elev1 }}>
      <StatusBar barStyle={typing && dark ? 'light-content' : 'dark-content'} translucent backgroundColor="transparent" />
      <KeyboardAwareView>
        {/* Hidden and not removed: they do not arrive again when the keyboard closes. */}
        <View style={typing ? { height: 0, overflow: 'hidden' } : null}>
          <CharacterStage look={cast.looks[character]} mode={mode} height={stage} voice={voice} hidden={typing} onArrived={onArrived} colors={{ paper: tokens.bg.paper, ink: tokens.ink.primary }} label={t('assistant.picture_label', { name, about: t(WORDS[character].aboutKey), place })} />
        </View>
        <View style={{ flex: 1, marginTop: typing ? insets.top : -22, borderTopLeftRadius: 24, borderTopRightRadius: 24, overflow: 'hidden', backgroundColor: tokens.bg.elev1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 20, paddingTop: 14, paddingBottom: 6 }}>
            {/* The corner is of the way back while there is no picture under it. */}
            {typing ? <View style={{ width: 40 }} /> : null}
            <View style={{ flex: 1 }}>
              <Text variant="h3" accessibilityRole="header" style={{ color: tokens.ink.primary }}>{name}</Text>
              <Text variant="bodySmall" style={{ color: tokens.ink.secondary }}>{t('assistant.automatic')}</Text>
            </View>
            <Pressable onPress={onChange} accessibilityRole="button" accessibilityLabel={t('assistant.change_label')} hitSlop={8} testID="assistant-change">
              <View style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons name="swap-horizontal" size={20} color={tokens.ink.primary} />
                <Text variant="bodySmall" style={{ color: tokens.ink.primary, fontWeight: '600' }}>{t('assistant.change')}</Text>
              </View>
            </Pressable>
          </View>
          {children}
        </View>
      </KeyboardAwareView>
      <View style={{ position: 'absolute', top: insets.top + (typing ? 14 : 6), left: 12 }}>
        <RoundButton icon="chevron-back" label={t('common:back')} onPress={onBack} />
      </View>
      {canSpeak ? (
        <View style={{ position: 'absolute', top: insets.top + 6, right: 12 }}>
          <RoundButton icon={voice ? 'stop' : 'volume-high'} label={voice ? t('assistant.voice_stop') : t('assistant.voice_play', { name })} onPress={toggle} />
        </View>
      ) : null}
    </SafeAreaView>
  );
}
