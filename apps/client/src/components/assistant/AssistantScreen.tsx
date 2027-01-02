import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Keyboard, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { riderAssistantService, rideService } from '@tricigo/api';
import { Button } from '@tricigo/ui/Button';
import { IconButton } from '@tricigo/ui/IconButton';
import { Input } from '@tricigo/ui/Input';
import { KeyboardAwareView } from '@tricigo/ui/KeyboardAwareView';
import { Screen } from '@tricigo/ui/Screen';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { Text } from '@tricigo/ui/Text';
import { SCREEN_GUTTER, SCREEN_HEADER_TOP } from '@tricigo/theme';
import { MAX_ASSISTANT_QUESTION } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { soundsLikeRiderDanger } from '@tricigo/utils';
import type { AssistantFact, AssistantLocale, AssistantProposalOutcome, RiderAssistantAction, RiderAssistantCharacter, RiderAssistantScreen } from '@tricigo/types';
import { useAssistant, useRiderCharacter, type Assistant, type Exchange } from '@/hooks/useAssistant';
import { revealSection } from '@/hooks/useRevealOnOpen';
import { useTokens } from '@/hooks/useTokens';
import { useShownAddress } from '@/lib/useShownAddress';
import { useAuthStore } from '@/stores/auth.store';
import { CAST, WORDS } from './looks';
import { CharacterScreen, Parada } from './Parada';
import { Box, callAmbulance, callPolice, Line, Quiet, TripRow } from './parts';
import { QuoteCard } from './QuoteCard';
import { TicketCard } from './TicketCard';

const ROUTES: Record<RiderAssistantScreen, { route: string; titleKey: string }> = {
  wallet: { route: '/(tabs)/wallet', titleKey: 'assistant.go_wallet' },
  recharge: { route: '/(tabs)/wallet', titleKey: 'assistant.go_recharge' },
  trips: { route: '/(tabs)/rides', titleKey: 'assistant.go_trips' },
  book: { route: '/(tabs)', titleKey: 'assistant.go_book' },
};
/** What an answer offered, for when its button is no longer there. */
const offeredKey = (action: RiderAssistantAction) => (action.type === 'navigate' ? ROUTES[action.screen].titleKey
  : action.type === 'ride' ? 'assistant.trip_open' : action.type === 'ticket' ? 'assistant.go_person' : 'assistant.earlier_quote');
const QUESTION_KEYS = ['assistant.ask_price', 'assistant.ask_trip', 'assistant.ask_recharge', 'assistant.ask_lost'] as const;
/** What an answer about danger always quotes (driver-assistant): with it, the police is one tap away. */
const EMERGENCY_GUIDE = 'guia/seguridad/ayuda';

const appLocale = (language: string): AssistantLocale => (language.startsWith('en') ? 'en' : language.startsWith('pt') ? 'pt' : 'es');
const seeTicket = (ticketId: string) => router.push(`/profile/ticket-detail?ticketId=${ticketId}`);
const seeTrip = (rideId: string) => router.push(`/ride/${rideId}`);
/** Whoever says they are in danger does not wait for an answer, or for a network, to have the police one tap away. */
const inDanger = ({ question, answer }: Exchange) => soundsLikeRiderDanger(question) || answer?.source?.id === EMERGENCY_GUIDE;

/**
 * The assistant of the passenger app (TG-38), from Perfil → Ayuda. The first time, La Parada: the passenger
 * chooses who answers.
 */
export function AssistantScreen() {
  const userId = useAuthStore((state) => state.user?.id);
  const [saved, choose] = useRiderCharacter(userId);
  const [picking, setPicking] = useState(false);
  // Somebody was chosen just now: they say hello aloud. Opening it again the day after is not choosing.
  const [chosen, setChosen] = useState(false);
  const [candidate, setCandidate] = useState<RiderAssistantCharacter>('nena');
  const tokens = useTokens();

  if (saved === undefined) return <View style={{ flex: 1, backgroundColor: tokens.bg.paper }} />;
  if (saved === null || picking) {
    return (
      <Parada
        cast={CAST} selected={candidate} onSelect={setCandidate}
        onTalk={() => { choose(candidate); setChosen(true); setPicking(false); }}
        onBack={() => (picking ? setPicking(false) : router.back())}
      />
    );
  }
  return <Talk key={saved} character={saved} chosen={chosen} onChange={() => { setCandidate(saved); setChosen(false); setPicking(true); }} />;
}

/** One question at a time, large and with what the app knows under it; what was said before stays closed.
 *  It only offers: a ticket is written by the passenger's tap. */
function Talk({ character, chosen, onChange }: { character: RiderAssistantCharacter; chosen: boolean; onChange: () => void }) {
  const { t, i18n } = useTranslation('rider');
  const tokens = useTokens();
  const assistant = useAssistant(appLocale(i18n.language), character);
  const { access, exchange, mine } = assistant;
  const [draft, setDraft] = useState('');
  // What they write to a person without having asked anything.
  const [note, setNote] = useState('');
  const scroll = useRef<ScrollView>(null);

  const waiting = exchange?.status === 'waiting';
  const closed = access === 'closed';
  // The greeting is for who chose them, not for who sees it open again.
  const hasClosed = useRef(false);
  if (closed) hasClosed.current = true;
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
  const writable = !limited && !closed && access !== 'loading';

  const words = WORDS[character];
  const back = () => (exchange && !waiting ? assistant.reset() : router.back());
  const conversation = (
    <>
      <ScrollView ref={scroll} style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: SCREEN_GUTTER, paddingBottom: SCREEN_GUTTER, gap: 14 }}>
        {exchange ? <ExchangeView key={exchange.id} exchange={exchange} closed={closed} waitText={t(words.waitKey)} onRetry={retry} onWheelShown={(end) => revealSection(scroll.current, end, SCREEN_GUTTER)} />
          : closed ? <NoAnswer title={t('assistant.closed_title')} body={t('assistant.closed_body')} message={note} onMessage={setNote} />
            : access === 'loading' ? <Text variant="body" style={{ color: tokens.ink.secondary }}>{t('common:loading')}</Text>
              : (
                <>
                  <Text testID="assistant-greeting" variant="h4" style={{ color: tokens.ink.primary }}>{mine?.firstName ? t(words.helloKey, { name: mine.firstName }) : t('assistant.hello_unnamed')}</Text>
                  <Text variant="bodySmall" style={{ color: tokens.ink.secondary }}>{t('assistant.note')}</Text>
                  {access === 'unreachable' ? (
                    <Box>
                      <Text variant="body" style={{ color: tokens.ink.primary }}>{t('assistant.unreachable')}</Text>
                      <Button title={t('assistant.try_again')} variant="outline" onPress={assistant.reload} />
                    </Box>
                  ) : null}
                  {limited ? <NoAnswer title={t('assistant.limit_reached')} body={t('assistant.limit_person')} message={note} onMessage={setNote} /> : (
                    <View style={{ gap: 10 }}>
                      {QUESTION_KEYS.map((key) => <Button key={key} title={t(key)} variant="outline" fullWidth onPress={() => send(t(key))} />)}
                    </View>
                  )}
                </>
              )}
        {assistant.remaining !== null && assistant.remaining > 0 && assistant.remaining <= 5 && !waiting && !closed ? (
          <Text variant="bodySmall" style={{ color: tokens.ink.secondary }}>{t('assistant.left', { count: assistant.remaining })}</Text>
        ) : null}
        <Earlier turns={assistant.earlier} />
        {exchange && inDanger(exchange) ? null : <Quiet icon="call-outline" title={t('assistant.emergency')} onPress={callPolice} testID="assistant-emergency" />}
      </ScrollView>
      {/* With no questions left today, or closed, there is nothing to write here: the way out is above. */}
      {writable ? (
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: SCREEN_GUTTER, paddingVertical: 12, borderTopWidth: 1, borderTopColor: tokens.line, backgroundColor: tokens.bg.paper }}>
          <View style={{ flex: 1 }}>
            <Input accessibleName={t('assistant.field')} placeholder={t('assistant.field')} value={draft} onChangeText={setDraft} editable={!waiting} multiline maxLength={MAX_ASSISTANT_QUESTION} className="!mb-0" style={{ maxHeight: 108 }} />
          </View>
          <IconButton icon="arrow-up" label={t('assistant.send')} variant={draft.trim() ? 'primary' : 'secondary'} size="md" style={{ minWidth: 44, minHeight: 44 }} disabled={waiting || !draft.trim()} onPress={() => send(draft)} />
        </View>
      ) : null}
    </>
  );

  // Nobody stands there to say that it is closed: a person is what is left.
  if (!closed || exchange) {
    const danger = !!exchange && inDanger(exchange);
    const failed = !!exchange && !waiting && !exchange.answer;
    return (
      <CharacterScreen
        cast={CAST} character={character} chosen={chosen && !hasClosed.current} onBack={back} onChange={onChange}
        talk={{
          // Without an answer they are not greeted later either: by then they are reading.
          ready: access !== 'loading', open: !!mine, asking: !!exchange,
          said: exchange ? exchange.answer?.text ?? (waiting ? '' : exchange.id) : mine ? 'hello' : '',
          text: exchange?.answer?.text ?? '',
          mood: danger || failed ? 'serious' : exchange?.answer?.mood ?? 'normal',
          // Nobody looks at the sky while somebody is afraid.
          waiting: waiting && !danger,
        }}
      >
        {conversation}
      </CharacterScreen>
    );
  }
  return (
    <Screen bg="cuban" padded={false}>
      <KeyboardAwareView>
        <View style={{ paddingHorizontal: SCREEN_GUTTER, paddingTop: SCREEN_HEADER_TOP }}>
          <ScreenHeader title={t('assistant.title')} subtitle={t('assistant.automatic')} onBack={back} marginBottom={12} />
        </View>
        {conversation}
      </KeyboardAwareView>
    </Screen>
  );
}

/** Why there is no answer, and the way to a person, with what was asked already written. */
function NoAnswer({ title, body, message, onMessage, danger = false, onRetry }: {
  title: string;
  body?: string;
  message: string;
  onMessage: (message: string) => void;
  danger?: boolean;
  onRetry?: () => void;
}) {
  const { t } = useTranslation('rider');
  const tokens = useTokens();
  const [writing, setWriting] = useState(false);
  // The team has it, or may have it, also when it failed: asking again would take the card away.
  const [confirmed, setConfirmed] = useState(false);
  const again = confirmed ? undefined : onRetry;
  return (
    <View style={{ gap: 12 }}>
      <Text testID="assistant-problem" variant="body" accessibilityLiveRegion="polite" style={{ color: tokens.ink.primary, fontWeight: '600' }}>{title}</Text>
      {body ? <Text variant="body" style={{ color: tokens.ink.primary }}>{body}</Text> : null}
      {again ? <Button title={t('assistant.try_again')} variant={danger ? 'outline' : 'primary'} fullWidth onPress={again} /> : null}
      {writing ? (
        <TicketCard
          message={message} onMessage={onMessage} facts={[]} danger={danger} onSee={seeTicket} onSending={() => setConfirmed(true)}
          onOutcome={(outcome) => { if (outcome === 'cancelled') { setWriting(false); setConfirmed(false); } }}
        />
      ) : <Button title={t('assistant.go_person')} variant={onRetry || danger ? 'outline' : 'primary'} fullWidth onPress={() => setWriting(true)} />}
    </View>
  );
}

function ExchangeView({ exchange, closed, waitText, onRetry, onWheelShown }: { exchange: Exchange; closed: boolean; waitText: string; onRetry?: () => void; onWheelShown: (end: View) => void }) {
  const { t } = useTranslation('rider');
  const tokens = useTokens();
  const [sourceOpen, setSourceOpen] = useState(false);
  const [helped, setHelped] = useState<boolean | null>(null);
  // The ticket that the answer offered, once the passenger sent it or left it aside.
  const [card, setCard] = useState<AssistantProposalOutcome | null>(null);
  const [declined, setDeclined] = useState(false);
  const { answer, status, turnId, question } = exchange;
  const [message, setMessage] = useState(question);
  const danger = inDanger(exchange);
  const guided = answer?.source?.id === EMERGENCY_GUIDE;
  const big = (text: string, testID?: string, aloud = true) => (
    <Text testID={testID} variant="body" accessibilityLiveRegion={aloud ? 'polite' : 'none'} style={{ color: tokens.ink.primary, fontSize: 18, lineHeight: 26, fontWeight: '500' }}>{text}</Text>
  );
  const asked = (
    <Text variant="bodySmall" style={{ color: tokens.ink.secondary }}>
      <Text variant="bodySmall" style={{ color: tokens.ink.primary, fontWeight: '700' }}>{t('assistant.you')} </Text>{question}
    </Text>
  );
  // An answer about danger brings its own text; until then, ours.
  const police = danger ? (
    <>
      {guided ? null : big(t('assistant.danger'))}
      <Button title={t('common:safety.emergency_call_button')} size="lg" fullWidth onPress={callPolice} testID="assistant-police" />
      <Button title={t('common:safety.ambulance_number')} variant="outline" fullWidth onPress={callAmbulance} testID="assistant-ambulance" />
    </>
  ) : null;

  if (status === 'waiting') return <>{asked}{police}{big(danger ? t('assistant.waiting') : waitText, 'assistant-waiting')}</>;
  if (!answer) {
    const limit = status === 'limit';
    const title = limit ? t('assistant.limit', { limit: exchange.limit ?? 20 }) : closed ? t('assistant.closed_title')
      : status === 'offline' ? t('assistant.no_connection') : status === 'busy' ? t('assistant.busy') : t('assistant.failed');
    return <>{asked}{police}<NoAnswer title={title} body={limit ? t('assistant.limit_person') : undefined} message={message} onMessage={setMessage} danger={danger} onRetry={onRetry} /></>;
  }

  const rate = (value: boolean) => {
    setHelped(value);
    if (turnId) void riderAssistantService.rate(turnId, { helped: value });
  };
  // What happened with what the answer offered. The ticket of one that did not help is another thing.
  const outcome = (proposalOutcome: AssistantProposalOutcome) => { if (turnId) void riderAssistantService.rate(turnId, { proposalOutcome }); };
  const ticket = answer.action?.type === 'ticket' ? answer.action : null;
  // What the answer says about its button goes with the button.
  const words = card ? answer.withoutButton ?? answer.text : answer.text;
  // An answer that did not help ends in a ticket, unless the one that it offered is there or was sent.
  const toPerson = helped === false && !declined && (!ticket || card === 'cancelled');
  return (
    <>
      {asked}
      {guided ? null : police}
      {words ? big(words, 'assistant-answer', !card) : null}
      {guided ? police : null}
      <Facts facts={answer.facts} onTrip={(rideId) => { if (answer.action?.type === 'ride') outcome('confirmed'); seeTrip(rideId); }} />
      <Offer action={answer.action} facts={answer.facts} danger={danger} onTap={() => outcome('confirmed')} />
      {answer.action?.type === 'quote' ? <QuoteCard action={answer.action} onBook={() => outcome('confirmed')} onWheelShown={onWheelShown} /> : null}
      {ticket ? <TicketCard message={message} onMessage={setMessage} facts={answer.facts} rideId={ticket.rideId} danger={danger} onOutcome={(now) => { setCard(now); outcome(now); }} onSee={seeTicket} /> : null}
      {answer.source ? (
        <View style={{ gap: 8 }}>
          <Quiet icon={sourceOpen ? 'chevron-up' : 'document-text-outline'} title={t(sourceOpen ? 'assistant.source_hide' : 'assistant.source_show')} expanded={sourceOpen} onPress={() => setSourceOpen(!sourceOpen)} />
          {sourceOpen ? (
            <Box>
              <Text variant="bodySmall" style={{ color: tokens.ink.primary, fontWeight: '600' }}>{answer.source.title}</Text>
              <Text variant="bodySmall" style={{ color: tokens.ink.primary }}>{answer.source.text}</Text>
            </Box>
          ) : null}
        </View>
      ) : null}
      {helped === null ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <View style={{ flexGrow: 1, flexBasis: 130 }}><Button title={t('assistant.helped')} variant="outline" size="sm" className="min-h-[44px]" onPress={() => rate(true)} /></View>
          <View style={{ flexGrow: 1, flexBasis: 130 }}><Button title={t('assistant.not_helped')} variant="outline" size="sm" className="min-h-[44px]" onPress={() => rate(false)} /></View>
        </View>
      ) : !toPerson ? (
        <>
          <Text variant="bodySmall" accessibilityLiveRegion="polite" style={{ color: tokens.ink.secondary }}>{t('assistant.helped_thanks')}</Text>
          {declined ? <Button title={t('assistant.go_person')} variant="outline" fullWidth onPress={() => setDeclined(false)} /> : null}
        </>
      ) : (
        <>
          <Text variant="body" style={{ color: tokens.ink.primary }}>{t('assistant.not_helped_person')}</Text>
          <TicketCard message={message} onMessage={setMessage} facts={answer.facts} rideId={answer.action && 'rideId' in answer.action ? answer.action.rideId : undefined} danger={danger} onOutcome={(now) => setDeclined(now === 'cancelled')} onSee={seeTicket} />
        </>
      )}
    </>
  );
}

/** The figures in a box, and each trip in a row of its own, that opens it. */
function Facts({ facts, onTrip }: { facts: readonly AssistantFact[]; onTrip: (rideId: string) => void }) {
  const { shownAddress } = useShownAddress();
  const [places, setPlaces] = useState<Record<string, string>>({});
  const trips = facts.filter((fact) => fact.rideId);
  const ids = trips.map((fact) => fact.rideId!).join();
  // Where each one went is read here, with the passenger's session: the function never sees it.
  useEffect(() => {
    if (!ids) return;
    let current = true;
    rideService.getRideDestinations(ids.split(',')).then((read) => { if (current) setPlaces(read); }, () => {});
    return () => { current = false; };
  }, [ids]);
  const rest = facts.filter((fact) => !fact.rideId);
  return (
    <>
      {trips.map((fact) => <TripRow key={fact.id} fact={fact} place={places[fact.rideId!] ? shownAddress(places[fact.rideId!]) : null} onPress={() => onTrip(fact.rideId!)} />)}
      {rest.length ? <Box testID="assistant-facts">{rest.map((fact) => <Line key={fact.id} label={fact.label} value={fact.value} />)}</Box> : null}
    </>
  );
}

/** The one button of an answer. A trip that is already in the list opens from there. */
function Offer({ action, facts, danger, onTap }: { action: RiderAssistantAction | null; facts: readonly AssistantFact[]; danger: boolean; onTap: () => void }) {
  const { t } = useTranslation('rider');
  if (action?.type === 'navigate') {
    const { route, titleKey } = ROUTES[action.screen];
    // Back to the tab that is already open: another home would track the location twice.
    return <Button title={t(titleKey)} variant={danger ? 'outline' : 'primary'} fullWidth onPress={() => { onTap(); router.dismissTo(route as never); }} />;
  }
  if (action?.type === 'ride' && !facts.some((fact) => fact.rideId === action.rideId)) {
    return <Button title={t('assistant.trip_open')} fullWidth onPress={() => { onTap(); seeTrip(action.rideId); }} />;
  }
  return null;
}

/** What was said before, closed: one question at a time is easier to read in the street. */
function Earlier({ turns }: { turns: Assistant['earlier'] }) {
  const { t } = useTranslation('rider');
  const tokens = useTokens();
  const [shown, setShown] = useState(false);
  if (!turns.length) return null;
  return (
    <View style={{ gap: 12 }}>
      <Quiet icon={shown ? 'chevron-up' : 'time-outline'} title={t(shown ? 'assistant.earlier_hide' : 'assistant.earlier_show')} expanded={shown} onPress={() => setShown(!shown)} />
      {shown ? turns.map((turn) => (
        <View key={turn.id} style={{ gap: 4 }}>
          <Text variant="bodySmall" style={{ color: tokens.ink.secondary }}>{t('assistant.you')} {turn.question}</Text>
          <Text variant="bodySmall" style={{ color: tokens.ink.primary }}>{turn.text || (turn.action ? t(offeredKey(turn.action)) : '')}</Text>
        </View>
      )) : null}
    </View>
  );
}
