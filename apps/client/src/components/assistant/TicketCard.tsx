import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Toast from 'react-native-toast-message';
import { Button } from '@tricigo/ui/Button';
import { Input } from '@tricigo/ui/Input';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { riderAssistantService } from '@tricigo/api';
import type { AssistantFact, AssistantProposalOutcome, TicketCategory } from '@tricigo/types';
import { useTokens } from '@/hooks/useTokens';
import { newUuid } from '@/lib/device';
import { useAuthStore } from '@/stores/auth.store';
import { Box, Line } from './parts';

interface Topic {
  category: TicketCategory;
  subjectKey: string;
}
/** What the ticket is about: danger, its trip, or the part of the account that the answer read. */
export function ticketTopic({ danger, rideId, facts }: { danger: boolean; rideId?: string; facts: readonly AssistantFact[] }): Topic {
  if (danger) return { category: 'ride_issue', subjectKey: 'common:profile.help_safety_subject' };
  if (rideId) return { category: 'ride_issue', subjectKey: 'common:profile.help_ride_issue_subject' };
  if (facts.some((fact) => fact.id === 'saldo' || /^M\d+$/.test(fact.id))) return { category: 'payment_issue', subjectKey: 'rider:assistant.subject_payment' };
  return { category: 'other', subjectKey: 'rider:assistant.subject_other' };
}

/**
 * What goes to the team. The passenger reads it, can change it, and nothing is written until they tap
 * Confirm. A second tap while it is being sent does nothing; if they leave before the server answers,
 * a notice tells them how it ended.
 */
export function TicketCard({ question, facts, rideId, danger, onOutcome, onSee }: {
  question: string;
  facts: readonly AssistantFact[];
  rideId?: string;
  danger: boolean;
  onOutcome?: (outcome: AssistantProposalOutcome) => void;
  onSee: (ticketId: string) => void;
}) {
  const { t } = useTranslation('rider');
  const tokens = useTokens();
  const [message, setMessage] = useState(question);
  const [state, setState] = useState<'open' | 'sending' | 'failed' | 'sent' | 'closed'>('open');
  const [ticketId, setTicketId] = useState<string | null>(null);
  const sending = useRef(false);
  // Nobody knows whether one that failed arrived. The same words go again with the same id, and other
  // words are another message (send_rider_assistant_ticket, 00831).
  const ids = useRef(new Map<string, string>());
  const owner = useRef(useAuthStore.getState().user?.id);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  /** For who is no longer looking at the card, and only for them. */
  const tell = (type: 'success' | 'error', text1: string, text2?: string) => {
    if (!here.current && useAuthStore.getState().user?.id === owner.current) Toast.show({ type, text1, text2 });
  };
  const { category, subjectKey } = ticketTopic({ danger, rideId, facts });
  const trip = facts.find((fact) => rideId && fact.rideId === rideId);

  const send = async () => {
    const text = message.trim();
    if (sending.current || !text) return;
    sending.current = true;
    setState('sending');
    const id = ids.current.get(text) ?? newUuid();
    ids.current.set(text, id);
    try {
      setTicketId(await riderAssistantService.sendTicket({ id, category, subject: t(subjectKey), text, rideId }));
      onOutcome?.('confirmed');
      setState('sent');
      tell('success', t('assistant.sent_ticket'), t('assistant.sent_ticket_body'));
    } catch (error) {
      console.warn('[Assistant] the ticket was not sent:', error instanceof Error ? error.name : 'error');
      setState('failed');
      tell('error', t('assistant.card_failed'));
    } finally {
      sending.current = false;
    }
  };

  if (state === 'closed') return null;
  if (state === 'sent') {
    return (
      <View style={{ gap: 10 }} testID="assistant-ticket-sent">
        <Box>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }} accessibilityLiveRegion="polite">
            <Ionicons name="checkmark-circle" size={24} color={tokens.ink.primary} />
            <Text variant="body" style={{ color: tokens.ink.primary, fontWeight: '600', flexShrink: 1 }}>{t('assistant.sent_ticket')}</Text>
          </View>
          <Text variant="bodySmall" style={{ color: tokens.ink.primary }}>{t('assistant.sent_ticket_body')}</Text>
        </Box>
        {ticketId ? <Button title={t('assistant.see_ticket')} variant="outline" fullWidth onPress={() => onSee(ticketId)} /> : null}
      </View>
    );
  }
  return (
    <View style={{ gap: 10 }} testID="assistant-ticket">
      <Text variant="body" style={{ color: tokens.ink.primary }}>{t('assistant.card_ticket')}</Text>
      <Box>
        <Line label={t('assistant.card_topic')} value={t(subjectKey)} />
        {trip ? <Line label={trip.label} value={trip.value} /> : null}
        <Input label={t('assistant.card_message')} value={message} onChangeText={setMessage} editable={state !== 'sending'} multiline maxLength={2000} className="!mb-0" />
      </Box>
      {state === 'failed' ? <Text variant="body" accessibilityLiveRegion="polite" style={{ color: tokens.ink.primary, fontWeight: '600' }}>{t('assistant.card_failed')}</Text> : null}
      <Button title={t(state === 'sending' ? 'assistant.card_sending' : 'assistant.card_confirm')} fullWidth disabled={!message.trim() || state === 'sending'} onPress={send} />
      <Button title={t('assistant.card_cancel')} variant="outline" fullWidth disabled={state === 'sending'} onPress={() => { onOutcome?.('cancelled'); setState('closed'); }} />
    </View>
  );
}
