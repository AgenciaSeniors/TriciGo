// The small pieces of the assistant's screen.
import React from 'react';
import { Linking, Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { StageButton } from '@tricigo/ui/character';
import { useTranslation } from '@tricigo/i18n';
import type { AssistantFact } from '@tricigo/types';
import { useTokens } from '@/hooks/useTokens';

/** The back button, over the pictures that go up to the edge. While they write there is no picture under it. */
export function BackButton({ onPress, onStage }: { onPress: () => void; onStage?: boolean }) {
  const { t } = useTranslation('common');
  const tokens = useTokens();
  return <StageButton icon="arrow-back" label={t('back')} colors={{ face: onStage ? tokens.bg.paper : tokens.bg.elev2, ink: tokens.ink.primary }} onPress={onPress} />;
}

/** To hear the greeting again, or to stop it. */
export function VoiceButton({ name, speaking, onPress }: { name: string; speaking: boolean; onPress: () => void }) {
  const { t } = useTranslation('rider');
  const tokens = useTokens();
  return <StageButton side="right" icon={speaking ? 'stop' : 'volume-high'} label={speaking ? t('assistant.voice_stop') : t('assistant.voice_play', { name })} colors={{ face: tokens.bg.paper, ink: tokens.ink.primary }} onPress={onPress} />;
}

/** A box for what the app says itself: figures, a ticket, the official text. */
export function Box({ children, testID }: { children: React.ReactNode; testID?: string }) {
  const tokens = useTokens();
  return <View testID={testID} style={{ borderRadius: 14, backgroundColor: tokens.bg.elev1, borderWidth: 1, borderColor: tokens.line, padding: 14, gap: 8 }}>{children}</View>;
}

/** Label and value: side by side, or one under the other when they do not fit. */
export function Line({ label, value }: Pick<AssistantFact, 'label' | 'value'>) {
  const tokens = useTokens();
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 12 }}>
      <Text variant="bodySmall" style={{ color: tokens.ink.secondary, flexShrink: 1 }}>{label}</Text>
      <Text variant="bodySmall" style={{ color: tokens.ink.primary, fontWeight: '600', flexShrink: 1 }}>{value}</Text>
    </View>
  );
}

/** A text that opens or does something small, with the size of a finger. */
export function Quiet({ icon, title, onPress, expanded, testID }: { icon: React.ComponentProps<typeof Ionicons>['name']; title: string; onPress: () => void; expanded?: boolean; testID?: string }) {
  const tokens = useTokens();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={title} accessibilityState={expanded === undefined ? undefined : { expanded }} testID={testID}>
      <View style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Ionicons name={icon} size={20} color={tokens.ink.secondary} />
        <Text variant="bodySmall" style={{ color: tokens.ink.secondary, fontWeight: '600', flexShrink: 1 }}>{title}</Text>
      </View>
    </Pressable>
  );
}

/** A trip of the passenger: where it went, when and what happened with it. A tap opens it. */
export function TripRow({ fact, place, onPress }: { fact: AssistantFact; place: string | null; onPress: () => void }) {
  const { t } = useTranslation('rider');
  const tokens = useTokens();
  const to = place ? t('assistant.trip_to', { place }) : null;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={[t('assistant.trip_open'), fact.label, to, fact.value].filter(Boolean).join('. ')} testID={`assistant-trip-${fact.rideId}`}>
      <View style={{ minHeight: 56, borderRadius: 14, backgroundColor: tokens.bg.elev1, borderWidth: 1, borderColor: tokens.line, padding: 14, gap: 10, flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="bodySmall" style={{ color: tokens.ink.primary, fontWeight: '600' }}>{fact.label}</Text>
          {to ? <Text variant="bodySmall" style={{ color: tokens.ink.primary }}>{to}</Text> : null}
          <Text variant="bodySmall" style={{ color: tokens.ink.secondary }}>{fact.value}</Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={tokens.ink.secondary} />
      </View>
    </Pressable>
  );
}

const call = (number: string) => { Linking.openURL(`tel:${number}`).catch(() => {}); };
export const callPolice = () => call('106');
export const callAmbulance = () => call('104');
