import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Toast from 'react-native-toast-message';
import { Button } from '@tricigo/ui/Button';
import { Input } from '@tricigo/ui/Input';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { sendCardTicketOrQueue } from '@tricigo/api';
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

/** What it says once it is with the team, or waits on the phone for a connection: in the card, or in a notice
 *  if the passenger left. */
const DONE = {
  sent: { toast: 'success', icon: 'checkmark-circle', titleKey: 'rider:assistant.sent_ticket', bodyKey: 'rider:assistant.sent_ticket_body' },
  queued: { toast: 'info', icon: 'time-outline', titleKey: 'common:offline_banner.ticket_queued', bodyKey: 'common:offline_banner.queued_note' },
} as const;

/**
 * What goes to the team. The passenger reads it, can change it, and nothing is written until they tap
 * Confirm. From then on it is on the phone until the team has it (TG-334). A second tap while it is being
 * sent does nothing; if they leave before the server answers, a notice tells them how it ended.
 */
export function TicketCard({ message, onMessage, facts, rideId, danger, onSending, onOutcome, onSee }: {
  /** Kept by whoever shows the card: what the passenger wrote outlives it. */
  message: string;
  onMessage: (message: string) => void;
  facts: readonly AssistantFact[];
  rideId?: string;
  danger: boolean;
  /** They confirmed it: whoever shows the card does not put another in its place, nor if it fails. */
  onSending?: () => void;
  onOutcome?: (outcome: AssistantProposalOutcome) => void;
  onSee: (ticketId: string) => void;
}) {
  const { t } = useTranslation('rider');
  const tokens = useTokens();
  const [state, setState] = useState<'open' | 'sending' | 'failed' | 'sent' | 'queued' | 'closed'>('open');
  const [ticketId, setTicketId] = useState<string | null>(null);
  const sending = useRef(false);
  // Nobody knows whether one that failed arrived. The same words go again with the same id, and other
  // words are another message (send_rider_assistant_ticket, 00886).
  const ids = useRef(new Map<string, string>());
  const owner = useRef(useAuthStore.getState().user?.id ?? '');
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  /** For who is no longer looking at the card, and only for them. */
  const tell = (type: 'success' | 'error' | 'info', text1: string, text2?: string) => {
    if (!here.current && useAuthStore.getState().user?.id === owner.current) Toast.show({ type, text1, text2 });
  };
  const { category, subjectKey } = ticketTopic({ danger, rideId, facts });
  const trip = facts.find((fact) => rideId && fact.rideId === rideId);

  const send = async () => {
    const text = message.trim();
    if (sending.current || !text) return;
    sending.current = true;
    setState('sending');
    onSending?.();
    const id = ids.current.get(text) ?? newUuid();
    ids.current.set(text, id);
    try {
      const ticket = await sendCardTicketOrQueue({ id, user_id: owner.current, category, subject: t(subjectKey), description: text, ride_id: rideId }, 'rider');
      setTicketId(ticket.id);
      onOutcome?.('confirmed');
      setState(ticket.delivery);
      const { toast, titleKey, bodyKey } = DONE[ticket.delivery];
      tell(toast, t(titleKey), t(bodyKey));
    } catch (error) {
      console.warn('[Assistant] the ticket was not sent:', error instanceof Error ? error.name : 'error');
      setState('failed');
      tell('error', t('assistant.card_failed'));
    } finally {
      sending.current = false;
    }
  };

  if (state === 'closed') return null;
  if (state === 'sent' || state === 'queued') {
    const { icon, titleKey, bodyKey } = DONE[state];
    return (
      <View style={{ gap: 10 }} testID="assistant-ticket-sent">
        <Box>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }} accessibilityLiveRegion="polite">
            <Ionicons name={icon} size={24} color={tokens.ink.primary} />
            <Text variant="body" style={{ color: tokens.ink.primary, fontWeight: '600', flexShrink: 1 }}>{t(titleKey)}</Text>
          </View>
          <Text variant="bodySmall" style={{ color: tokens.ink.primary }}>{t(bodyKey)}</Text>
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
        <Input label={t('assistant.card_message')} value={message} onChangeText={onMessage} editable={state !== 'sending'} multiline maxLength={2000} className="!mb-0" />
      </Box>
      {state === 'failed' ? <Text variant="body" accessibilityLiveRegion="polite" style={{ color: tokens.ink.primary, fontWeight: '600' }}>{t('assistant.card_failed')}</Text> : null}
      <Button title={t(state === 'sending' ? 'assistant.card_sending' : 'assistant.card_confirm')} fullWidth disabled={!message.trim() || state === 'sending'} onPress={send} />
      <Button title={t('assistant.card_cancel')} variant="outline" fullWidth disabled={state === 'sending'} onPress={() => { onOutcome?.('cancelled'); setState('closed'); }} />
    </View>
  );
}
