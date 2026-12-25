import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Keyboard, Linking, Pressable, ScrollView, StatusBar, TextInput, useWindowDimensions, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSupportPhones } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import {
  ASSISTANT_CHARACTERS, assistantHeadline, formatTriciCoin, orderSupportPhones, primarySupportPhone, soundsLikeDanger, supportWhatsAppUrl, type AssistantHeadline,
} from '@tricigo/utils';
import type { AssistantAction, AssistantCharacter, AssistantLocale, AssistantScreen as Destination, DocumentType } from '@tricigo/types';
import { assistantService } from '@tricigo/api';
import { KeyboardAwareView } from '@tricigo/ui/KeyboardAwareView';
import { useVoice } from '@tricigo/ui/character';
import { Text } from '@tricigo/ui/Text';
import { MAX_QUESTION, useAssistant, useAssistantCharacter, type Assistant, type Exchange } from '@/hooks/useAssistant';
import { useSupportPhone } from '@/hooks/useSupportPhone';
import { setAssistantOpen } from '@/stores/assistant.store';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverRideStore } from '@/stores/ride.store';
import { pauseDuration } from '@/utils/cancelConsequence';
import { DOC_LABELS } from '@/utils/onboardingProgress';
import { isFinishedTripStatus } from '@/utils/rideActionOutcome';
import { ActionCard, factsOutsideTheCard } from './ActionCard';
import { CharacterStage, type StageMode } from './CharacterStage';
import { HEADLINE_KEYS, LOOKS, QUESTION_KEYS, SCREEN_KEYS } from './looks';
import { CharacterFace, Choice, Line, ON_ORANGE, ORANGE, RoundButton, SoftBox, usePalette } from './parts';
import { StreetPicker } from './StreetPicker';
import { VOICES } from './voices';

/** Where each screen is, for a driver who works and for one who is still registering. */
const ROUTES: Record<Destination, string> = {
  recharge: '/wallet/recharge', documents: '/profile/documents', vehicles: '/profile/vehicles', connect: '/(tabs)',
};
const REGISTRATION_ROUTES: Partial<Record<Destination, string>> = { documents: '/onboarding/documents', vehicles: '/onboarding/vehicle-info' };
/** What an answer about danger always quotes (driver-assistant): with it, the police is one tap away. */
const EMERGENCY_GUIDE = 'guia/seguridad/ayuda';

const appLocale = (language: string): AssistantLocale => (language.startsWith('en') ? 'en' : language.startsWith('pt') ? 'pt' : 'es');
/** How long the mouth moves for a text of this length. */
const talkingMs = (text: string) => Math.min(Math.max(text.length * 55, 2500), 6200);

/**
 * La Piquera (TG-38). First the street with the four; then the one the driver chose, in their city,
 * with what matters of the account and a place to ask. `registering` is the same screen inside the
 * registration, where the router keeps whoever is not approved: it opens the screens that exist
 * there, and a person is reached by WhatsApp, because the tickets cannot be read from there.
 */
export function AssistantScreen({ registering = false }: { registering?: boolean }) {
  const { t } = useTranslation('driver');
  const userId = useAuthStore((state) => state.user?.id);
  const [saved, choose] = useAssistantCharacter(userId);
  const [picking, setPicking] = useState(false);
  // Somebody was chosen just now: they say hello aloud. Opening it again the day after is not choosing.
  const [chosen, setChosen] = useState(false);
  const [candidate, setCandidate] = useState<AssistantCharacter>('pancho');
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const palette = usePalette();

  if (!userId || saved === undefined) return <View style={{ flex: 1, backgroundColor: palette.bg.elev1 }} />;
  if (saved === null || picking) {
    const close = () => (picking ? setPicking(false) : router.back());
    return (
      <SafeAreaView edges={['bottom', 'left', 'right']} style={{ flex: 1, backgroundColor: palette.bg.elev1 }}>
        <StatusBar barStyle="dark-content" translucent backgroundColor="transparent" />
        <StreetPicker selected={candidate} height={Math.min(height * 0.5, 420)} onSelect={setCandidate} onTalk={() => { choose(candidate); setChosen(true); setPicking(false); }} />
        <View style={{ position: 'absolute', top: insets.top + 6, left: 12 }}>
          <RoundButton onStage icon="chevron-back" label={t('common:back')} onPress={close} />
        </View>
      </SafeAreaView>
    );
  }
  return (
    <Talk key={saved} character={saved} userId={userId} registering={registering} chosen={chosen} onChange={() => { setCandidate(saved); setChosen(false); setPicking(true); }} />
  );
}

function Talk({ character, userId, registering, chosen, onChange }: { character: AssistantCharacter; userId: string; registering: boolean; chosen: boolean; onChange: () => void }) {
  const { t, i18n } = useTranslation('driver');
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const { width, height, fontScale } = useWindowDimensions();
  const assistant = useAssistant(character, appLocale(i18n.language));
  const { access, exchange, mine } = assistant;
  const closed = access === 'closed';
  useEffect(() => { if (access === 'open' || access === 'closed') setAssistantOpen(userId, access === 'open'); }, [access, userId]);
  const { name, place } = ASSISTANT_CHARACTERS.find((one) => one.id === character)!;
  const look = LOOKS[character];

  // A person: a ticket for who can read the answer in Help, WhatsApp for who is still registering.
  const { phone: contactPhone } = useSupportPhone();
  const configPhones = useSupportPhones();
  const supportPhone = primarySupportPhone(orderSupportPhones(contactPhone, configPhones));
  const writeToPerson = useCallback((question?: string) => {
    if (!registering) {
      router.push('/profile/help');
      return;
    }
    const greeting = t('onboarding.support_prefill');
    Linking.openURL(supportWhatsAppUrl(supportPhone, question ? `${greeting} ${question}` : greeting)).catch(() => Linking.openURL(`tel:${supportPhone}`).catch(() => {}));
  }, [registering, supportPhone, t]);
  const open = useCallback((screen: Destination) => {
    if (registering) {
      router.replace(REGISTRATION_ROUTES[screen]! as never);
    } else if (screen === 'connect') {
      // Back to the home that is already open: another one would track the location twice. It
      // does not connect anybody: that is the driver's tap.
      router.dismissTo(ROUTES.connect as never);
    } else {
      router.push(ROUTES[screen] as never);
    }
  }, [registering]);
  const canOpen = (screen: Destination) => !registering || screen in REGISTRATION_ROUTES;

  const headline = useMemo(() => (mine ? assistantHeadline(mine) : access === 'loading' ? null : assistantHeadline({})), [mine, access]);

  // The character -------------------------------------------------------------------------------
  const [arrived, setArrived] = useState(false);
  const [talkingUntil, setTalkingUntil] = useState(0);
  const [, wake] = useState(0);
  const spoken = exchange ? exchange.answer?.text ?? (exchange.status === 'waiting' ? '' : exchange.id) : headline ? headline.kind : '';
  useEffect(() => {
    if (!spoken || !arrived) return;
    const ms = talkingMs(exchange?.answer?.text ?? '');
    setTalkingUntil(Date.now() + ms);
    const id = setTimeout(() => wake((n) => n + 1), ms + 20);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each thing said
  }, [spoken, arrived]);
  const mood = exchange ? (exchange.answer?.mood ?? (exchange.status === 'answered' ? 'normal' : 'serious')) : headline?.mood ?? 'normal';
  // The field -----------------------------------------------------------------------------------
  const [draft, setDraft] = useState('');
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setTyping(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setTyping(false));
    return () => { show.remove(); hide.remove(); };
  }, []);

  // The voice -----------------------------------------------------------------------------------
  // The recording is always the same: it is for who has just come, with nothing serious to hear and no
  // trip to attend. There is only one language of it.
  const { speaking, mouth, say, stop } = useVoice(VOICES);
  const onRoad = useDriverRideStore((state) => state.incomingRequests.length > 0 || (!!state.activeTrip && !isFinishedTripStatus(state.activeTrip.status)));
  const canSpeak = arrived && !!mine && !closed && mood !== 'serious' && !exchange && !typing && !onRoad && appLocale(i18n.language) === 'es';
  useEffect(() => { if (!canSpeak) stop(); }, [canSpeak, stop]);
  const due = useRef(chosen);
  const known = arrived && !!headline;
  useEffect(() => {
    if (!due.current || !known) return;
    // Now or never: nobody starts to talk later, when the driver is doing something else.
    due.current = false;
    if (!canSpeak) return;
    let here = true;
    AccessibilityInfo.isScreenReaderEnabled().then((reader) => { if (here && !reader) say(character); }, () => {});
    return () => { here = false; };
  }, [known, canSpeak, character, say]);
  const talking = Date.now() < talkingUntil;
  // Who can be heard does not move the mouth in silence.
  const mode: StageMode = !arrived ? 'arrive' : exchange?.status === 'waiting' ? 'think' : speaking ? 'talk' : mood === 'serious' ? 'serious'
    : talking ? (mood === 'glad' ? 'glad' : canSpeak ? 'idle' : 'talk') : 'idle';

  const scroll = useRef<ScrollView>(null);
  const waiting = exchange?.status === 'waiting';
  const limited = exchange?.status === 'limit' || assistant.remaining === 0;
  const send = (question: string, again = false) => {
    if (!question.trim() || waiting || closed || (limited && !again)) return;
    Keyboard.dismiss();
    setDraft('');
    assistant.ask(question);
    scroll.current?.scrollTo?.({ y: 0, animated: false });
  };
  // A question that did not get through goes back to the field: it can be corrected or sent again.
  useEffect(() => {
    if (exchange && (exchange.status === 'offline' || exchange.status === 'failed' || exchange.status === 'busy')) setDraft((now) => now || exchange.question);
  }, [exchange]);
  // Who cannot see the screen hears the answer.
  useEffect(() => {
    if (exchange?.answer) AccessibilityInfo.announceForAccessibility?.(exchange.answer.text);
  }, [exchange?.answer]);

  // One whose answer may be stored goes with the same id: it is not another question of the day.
  const lost = exchange?.status === 'offline' || exchange?.status === 'busy';
  const retry = exchange && !closed && (lost || !limited) ? () => send(exchange.question, lost) : undefined;

  // What is being read, or is on its way, is not taken away; nor what was said before in this conversation.
  if (closed && !exchange) return <Closed onPerson={() => writeToPerson()} registering={registering} />;

  const stage = Math.round(fontScale >= 1.5 ? height * 0.26 : exchange ? Math.min(width * 0.8, height * 0.37) : Math.min(width * 0.94, height * 0.43));
  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={{ flex: 1, backgroundColor: palette.bg.elev1 }}>
      <StatusBar barStyle={typing && palette.bg.paper !== '#FFFBF5' ? 'light-content' : 'dark-content'} translucent backgroundColor="transparent" />
      <KeyboardAwareView>
        {/* Hidden and not removed: the character does not arrive again when the keyboard closes. */}
        <View style={typing ? { height: 0, overflow: 'hidden' } : null}>
          <CharacterStage character={character} mode={mode} height={stage} onArrived={() => setArrived(true)} voice={speaking ? { mouth, text: speaking } : undefined} label={t('assistant.picture_label', { name, vehicle: t(look.vehicleKey), place })} />
        </View>
        <ScrollView
          ref={scroll}
          keyboardShouldPersistTaps="handled"
          style={{ flex: 1, marginTop: typing ? insets.top : -22, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: palette.bg.elev1 }}
          contentContainerStyle={{ padding: 18, paddingLeft: 18, gap: 12 }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: typing ? 48 : 0 }}>
            {typing ? <CharacterFace character={character} size={40} /> : null}
            <View style={{ flex: 1 }}>
              <Text variant="displayMd" accessibilityRole="header" style={{ color: palette.ink.primary }}>{name}</Text>
              <Text variant="bodySmall" style={{ color: palette.ink.secondary }}>{t('assistant.automatic')}</Text>
            </View>
            <Pressable onPress={onChange} accessibilityRole="button" accessibilityLabel={t('assistant.change_label')} hitSlop={8} testID="assistant-change">
              <View style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons name="swap-horizontal" size={20} color={palette.ink.primary} />
                <Text variant="bodySmall" style={{ color: palette.ink.primary, fontWeight: '600' }}>{t('assistant.change')}</Text>
              </View>
            </Pressable>
          </View>

          {exchange ? (
            <ExchangeView key={exchange.id} exchange={exchange} closed={closed} waitText={t(look.waitKey)} registering={registering} userId={userId} canOpen={canOpen} onOpen={open} onPerson={writeToPerson} onRetry={retry} />
          ) : (
            <Greeting headline={headline} firstName={mine?.firstName ?? null} helloKey={look.helloKey} unreachable={access === 'unreachable'} registering={registering} canOpen={canOpen} onOpen={open} onPerson={() => writeToPerson()} onAsk={send} onReload={assistant.reload} limited={limited} userId={userId} />
          )}
          {assistant.remaining !== null && assistant.remaining > 0 && assistant.remaining <= 5 && !waiting ? (
            <Text variant="bodySmall" style={{ color: palette.ink.secondary }}>{t('assistant.left', { count: assistant.remaining })}</Text>
          ) : null}
          <Earlier turns={assistant.earlier} name={name} />
          {exchange && inDanger(exchange) ? null : <Emergency />}
        </ScrollView>
        {/* With no questions left today, or closed, there is nothing to write here: the way out is above. */}
        {limited || closed ? null : (
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 10, paddingHorizontal: 14, paddingTop: 8, paddingBottom: 12, backgroundColor: palette.bg.elev1 }}>
            <TextInput
              testID="assistant-field"
              value={draft}
              onChangeText={setDraft}
              editable={!waiting}
              multiline
              maxLength={MAX_QUESTION}
              maxFontSizeMultiplier={1.6}
              placeholder={t('assistant.field')}
              placeholderTextColor={palette.ink.secondary}
              accessibilityLabel={t('assistant.field_label', { name })}
              style={{ flex: 1, minHeight: 52, maxHeight: 132, borderRadius: 26, backgroundColor: palette.bg.elev2, color: palette.ink.primary, paddingHorizontal: 18, paddingTop: 15, paddingBottom: 13, fontSize: 16, lineHeight: 22 }}
            />
            <Pressable testID="assistant-send" onPress={() => send(draft)} disabled={waiting || !draft.trim()} accessibilityRole="button" accessibilityLabel={t('assistant.send')} accessibilityState={{ disabled: waiting || !draft.trim() }}>
              <View style={{ width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: waiting || !draft.trim() ? palette.bg.elev2 : ORANGE }}>
                <Ionicons name="arrow-up" size={24} color={waiting || !draft.trim() ? palette.ink.secondary : ON_ORANGE} />
              </View>
            </Pressable>
          </View>
        )}
      </KeyboardAwareView>
      <View style={{ position: 'absolute', top: insets.top + (typing ? 14 : 6), left: 12 }}>
        <RoundButton onStage={!typing} icon="chevron-back" label={t('common:back')} onPress={() => (exchange && !waiting ? assistant.reset() : router.back())} />
      </View>
      {canSpeak ? (
        <View style={{ position: 'absolute', top: insets.top + 6, right: 12 }}>
          <RoundButton onStage icon={speaking ? 'stop' : 'volume-high'} label={speaking ? t('assistant.voice_stop') : t('assistant.voice_play', { name })} onPress={() => (speaking ? stop() : say(character))} />
        </View>
      ) : null}
    </SafeAreaView>
  );
}

interface Shared {
  userId: string;
  registering: boolean;
  canOpen: (screen: Destination) => boolean;
  onOpen: (screen: Destination) => void;
}

function Greeting({ headline, firstName, helloKey, unreachable, registering, canOpen, onOpen, onPerson, onAsk, onReload, limited, userId }: Shared & {
  headline: AssistantHeadline | null;
  firstName: string | null;
  helloKey: string;
  unreachable: boolean;
  onPerson: () => void;
  onAsk: (question: string) => void;
  onReload: () => void;
  limited: boolean;
}) {
  const { t } = useTranslation('driver');
  const palette = usePalette();
  const [reviewing, setReviewing] = useState(false);
  if (!headline) return <Text variant="body" style={{ color: palette.ink.secondary }}>{t('common:loading')}</Text>;

  // Nobody jokes about a rejection.
  const hello = !firstName ? t('assistant.hello_unnamed') : t(headline.mood === 'serious' ? 'assistant.hello_serious' : helloKey, { name: firstName });
  const said = t(HEADLINE_KEYS[headline.kind], {
    documents: headline.documents.map((document) => t(DOC_LABELS[document as DocumentType] ?? document)).join(', '),
    amount: formatTriciCoin(headline.amount ?? 0),
    time: pauseDuration(headline.amount ?? 0, t),
  });
  const { action } = headline;
  const button = action === 'registration' ? { titleKey: 'assistant.go_registration', onPress: () => router.back() }
    : action === 'ticket' ? { titleKey: 'assistant.go_ticket', onPress: onPerson }
      : action === 'review' ? { titleKey: 'assistant.go_review', onPress: () => setReviewing(true) }
        : action && canOpen(action) ? { titleKey: SCREEN_KEYS[action], onPress: () => onOpen(action) } : null;
  return (
    <>
      <Text testID="assistant-greeting" variant="body" style={{ color: palette.ink.primary, fontSize: 18, lineHeight: 26, fontWeight: '500' }}>{hello} {said}</Text>
      {headline.reason ? <SoftBox><Text variant="body" style={{ color: palette.ink.primary }}>{t('assistant.reason', { reason: headline.reason })}</Text></SoftBox> : null}
      {unreachable ? (
        <SoftBox>
          <Text variant="body" style={{ color: palette.ink.primary }}>{t('assistant.unreachable')}</Text>
          <Choice title={t('assistant.try_again')} onPress={onReload} testID="assistant-reload" />
        </SoftBox>
      ) : null}
      {limited ? <Text variant="body" style={{ color: palette.ink.primary }}>{t('assistant.limit_reached')} {t('assistant.limit_person')}</Text> : null}
      {reviewing ? (
        <ActionCard action={{ type: 'review' }} facts={[]} question="" userId={userId} onOutcome={(outcome) => { if (outcome === 'cancelled') setReviewing(false); }} onSeeTicket={registering ? undefined : openTicket} />
      ) : null}
      <View style={{ gap: 8 }}>
        {button && !reviewing ? <Choice primary title={t(button.titleKey)} onPress={button.onPress} testID="assistant-main" /> : null}
        {limited ? <Choice primary={!button} title={t('assistant.write_support')} onPress={onPerson} /> : headline.questions.slice(0, button ? 2 : 3).map((key) => (
          <Choice key={key} arrow title={t(QUESTION_KEYS[key])} onPress={() => onAsk(t(QUESTION_KEYS[key]))} testID={`assistant-ask-${key}`} />
        ))}
      </View>
    </>
  );
}

const callPolice = () => { Linking.openURL('tel:106').catch(() => {}); };
/** Whoever says they are in danger does not wait for an answer, or for a network, to have the police one
 *  tap away. The function sees the same words (danger.ts); an answer can also see what they do not say. */
const inDanger = ({ question, answer }: Exchange) => soundsLikeDanger(question) || answer?.source?.id === EMERGENCY_GUIDE;
/** No list of words has them all: the number is always on the screen, in small letters. */
function Emergency() {
  const { t } = useTranslation('driver');
  const palette = usePalette();
  return (
    <Pressable onPress={callPolice} accessibilityRole="button" testID="assistant-emergency">
      <View style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Ionicons name="call-outline" size={20} color={palette.ink.secondary} />
        <Text variant="bodySmall" style={{ color: palette.ink.secondary, fontSize: 15, lineHeight: 21, fontWeight: '600', flexShrink: 1 }}>{t('assistant.emergency')}</Text>
      </View>
    </Pressable>
  );
}

const openTicket = (ticketId: string) => router.push(`/profile/ticket-detail?ticketId=${ticketId}` as never);

function ExchangeView({ exchange, closed, waitText, registering, userId, canOpen, onOpen, onPerson, onRetry }: Shared & {
  exchange: Exchange;
  closed: boolean;
  waitText: string;
  onPerson: (question?: string) => void;
  /** Absent when asking again would lead nowhere. */
  onRetry?: () => void;
}) {
  const { t } = useTranslation('driver');
  const palette = usePalette();
  const [sourceOpen, setSourceOpen] = useState(false);
  const [helped, setHelped] = useState<boolean | null>(null);
  // The card of the answer: 'out' from the tap on Confirm, because the team has it or may have it even
  // when it failed, until the server refuses it or the driver cancels it.
  const [offer, setOffer] = useState<'untouched' | 'out' | 'over'>('untouched');
  // An answer that did not help ends in a ticket, unless the driver already sent something to the team.
  const toPerson = helped === false && offer !== 'out';
  const { answer, status, turnId, question } = exchange;
  const asked = (
    <Text variant="body" style={{ color: palette.ink.secondary, fontSize: 15, lineHeight: 22 }}>
      <Text variant="body" style={{ color: palette.ink.primary, fontSize: 15, lineHeight: 22, fontWeight: '700' }}>{t('assistant.you')} </Text>{question}
    </Text>
  );
  const big = (text: string, testID?: string) => (
    <Text testID={testID} variant="body" accessibilityLiveRegion="polite" style={{ color: palette.ink.primary, fontSize: 18, lineHeight: 26, fontWeight: '500' }}>{text}</Text>
  );
  // An answer about danger brings its own text; until then, ours.
  const danger = inDanger(exchange);
  const guided = answer?.source?.id === EMERGENCY_GUIDE;
  const police = danger ? (
    <>
      {guided ? null : big(t('assistant.danger'))}
      <Choice primary icon={<Ionicons name="call" size={20} color={ON_ORANGE} />} title={t('common:safety.emergency_call_button')} onPress={callPolice} testID="assistant-police" />
    </>
  ) : null;
  if (status === 'waiting') return <>{asked}{police}{big(waitText, 'assistant-waiting')}</>;
  if (!answer) {
    const limit = status === 'limit';
    return (
      <>
        {asked}
        {police}
        {big(limit ? t('assistant.limit', { limit: exchange.limit ?? 20 }) : closed ? t('assistant.closed_title') : t(status === 'offline' ? 'assistant.no_connection' : status === 'busy' ? 'assistant.busy' : 'assistant.failed'), 'assistant-problem')}
        {limit ? <Text variant="body" style={{ color: palette.ink.primary }}>{t('assistant.limit_person')}</Text> : null}
        <View style={{ gap: 8 }}>
          {onRetry ? <Choice primary={!danger} title={t('assistant.try_again')} onPress={onRetry} testID="assistant-retry" /> : null}
          <Choice primary={!onRetry && !danger} title={t('assistant.write_support')} onPress={() => onPerson(question)} testID="assistant-person" />
        </View>
      </>
    );
  }

  const facts = factsOutsideTheCard(answer);
  const rate = (value: boolean) => {
    setHelped(value);
    if (turnId) void assistantService.rate(turnId, { helped: value });
  };
  const card = (offered: AssistantAction | null, ofTheAnswer = false) => {
    if (!offered) return null;
    // What happened with what the answer offered. The ticket of one that did not help is another thing.
    const outcome = (proposalOutcome: 'confirmed' | 'cancelled') => { if (turnId && ofTheAnswer) void assistantService.rate(turnId, { proposalOutcome }); };
    if (offered.type === 'navigate') {
      return canOpen(offered.screen) ? <Choice primary title={t(SCREEN_KEYS[offered.screen])} onPress={() => { outcome('confirmed'); onOpen(offered.screen); }} testID="assistant-open" /> : null;
    }
    if (offered.type !== 'review' && registering) return <Choice primary title={t('assistant.go_ticket')} onPress={() => { outcome('confirmed'); onPerson(question); }} testID="assistant-person" />;
    return (
      <ActionCard
        key={offered.type}
        action={offered}
        facts={answer.facts}
        question={question}
        userId={userId}
        onProgress={ofTheAnswer ? (progress) => setOffer(progress === 'out' ? 'out' : 'over') : undefined}
        onOutcome={(result) => {
          if (ofTheAnswer && result === 'cancelled') setOffer((now) => (now === 'out' ? 'over' : now));
          outcome(result);
        }}
        onSeeTicket={registering ? undefined : openTicket}
      />
    );
  };
  return (
    <>
      {asked}
      {guided ? null : police}
      {big(answer.text, 'assistant-answer')}
      {guided ? police : null}
      {facts.length ? <SoftBox testID="assistant-facts">{facts.map((fact) => <Line key={fact.id} label={fact.label} value={fact.value} />)}</SoftBox> : null}
      {/* One that was confirmed is never taken away: it holds what happened with what the driver sent. */}
      {toPerson && offer === 'untouched' ? null : card(answer.action, true)}
      {answer.source ? (
        <View style={{ gap: 8 }}>
          <Pressable onPress={() => setSourceOpen(!sourceOpen)} accessibilityRole="button" accessibilityState={{ expanded: sourceOpen }} testID="assistant-source">
            <View style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Ionicons name={sourceOpen ? 'chevron-up' : 'document-text-outline'} size={20} color={palette.ink.primary} />
              <Text variant="body" style={{ color: palette.ink.primary, fontWeight: '600', flexShrink: 1 }}>{t(sourceOpen ? 'assistant.source_hide' : 'assistant.source_show')}</Text>
            </View>
          </Pressable>
          {sourceOpen ? (
            <SoftBox testID="assistant-source-text">
              <Text variant="body" style={{ color: palette.ink.primary, fontWeight: '600' }}>{answer.source.title}</Text>
              <Text variant="body" style={{ color: palette.ink.primary }}>{answer.source.text}</Text>
            </SoftBox>
          ) : null}
        </View>
      ) : null}
      {helped === null ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <View style={{ flexGrow: 1, flexBasis: 130 }}><Choice title={t('assistant.helped')} onPress={() => rate(true)} testID="assistant-helped" /></View>
          <View style={{ flexGrow: 1, flexBasis: 130 }}><Choice title={t('assistant.not_helped')} onPress={() => rate(false)} testID="assistant-not-helped" /></View>
        </View>
      ) : toPerson ? (
        <>
          <Text variant="body" style={{ color: palette.ink.primary }}>{t('assistant.not_helped_person')}</Text>
          {card({ type: 'ticket' })}
        </>
      ) : <Text variant="body" accessibilityLiveRegion="polite" style={{ color: palette.ink.secondary }}>{t('assistant.helped_thanks')}</Text>}
    </>
  );
}

/** What was said before, closed: one question at a time is easier to read in the street. */
function Earlier({ turns, name }: { turns: Assistant['earlier']; name: string }) {
  const { t } = useTranslation('driver');
  const palette = usePalette();
  const [shown, setShown] = useState(false);
  if (!turns.length) return null;
  return (
    <View style={{ gap: 12 }}>
      <Pressable onPress={() => setShown(!shown)} accessibilityRole="button" accessibilityState={{ expanded: shown }} testID="assistant-earlier">
        <View style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Ionicons name={shown ? 'chevron-up' : 'time-outline'} size={20} color={palette.ink.secondary} />
          <Text variant="body" style={{ color: palette.ink.secondary, fontWeight: '600', flexShrink: 1 }}>{t(shown ? 'assistant.earlier_hide' : 'assistant.earlier_show')}</Text>
        </View>
      </Pressable>
      {shown ? turns.map((turn) => (
        <View key={turn.id} style={{ gap: 4 }}>
          <Text variant="bodySmall" style={{ color: palette.ink.secondary, fontSize: 15, lineHeight: 21 }}>{t('assistant.you')} {turn.question}</Text>
          <Text variant="bodySmall" style={{ color: palette.ink.primary, fontSize: 15, lineHeight: 21 }}>{name}: {turn.text}</Text>
        </View>
      )) : null}
    </View>
  );
}

function Closed({ onPerson, registering }: { onPerson: () => void; registering: boolean }) {
  const { t } = useTranslation('driver');
  const palette = usePalette();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: palette.bg.paper }} testID="assistant-closed">
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }}>
        <View style={{ alignSelf: 'flex-start' }}><RoundButton icon="chevron-back" label={t('common:back')} onPress={() => router.back()} /></View>
        <Text variant="displayLg" accessibilityRole="header" style={{ color: palette.ink.primary }}>{t('assistant.closed_title')}</Text>
        <Text variant="body" style={{ color: palette.ink.primary }}>{t('assistant.closed_body')}</Text>
        <Choice primary title={t('assistant.write_support')} onPress={onPerson} testID="assistant-person" />
        {registering ? null : <Choice arrow title={t('assistant.see_faqs')} onPress={() => router.push('/profile/help')} />}
        <Emergency />
      </ScrollView>
    </SafeAreaView>
  );
}
