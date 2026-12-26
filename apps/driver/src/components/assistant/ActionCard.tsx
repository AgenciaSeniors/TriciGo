import React, { useRef, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { assistantService, incidentService, openTicketOrQueue } from '@tricigo/api';
import type { AssistantAction, AssistantAnswer, AssistantFact, IncidentType, TicketCategory } from '@tricigo/types';
import { newUuid } from '@/lib/device';
import { Choice, Line, SoftBox, usePalette } from './parts';

type WriteAction = Exclude<AssistantAction, { type: 'navigate' }>;
/** What became of a card, for whoever shows it. `sending`: the driver confirmed it. */
export type CardStep = 'sending' | 'sent' | 'refused' | 'cancelled';

const TRIP_FACT = /^V\d$/;
const PROBLEMS: ReadonlyArray<{ type: IncidentType; labelKey: string }> = [
  { type: 'passenger_behavior', labelKey: 'assistant.problem_passenger' },
  { type: 'payment_dispute', labelKey: 'assistant.problem_payment' },
  { type: 'vehicle_issue', labelKey: 'assistant.problem_vehicle' },
  { type: 'safety_concern', labelKey: 'assistant.problem_other' },
];
const TOPICS: Record<'account_issue' | 'payment_issue' | 'ride_issue' | 'other', string> = {
  account_issue: 'assistant.topic_account',
  payment_issue: 'assistant.topic_payment',
  ride_issue: 'assistant.topic_ride',
  other: 'assistant.topic_other',
};
const DONE: Record<WriteAction['type'] | 'queued', { titleKey: string; bodyKey: string }> = {
  ticket: { titleKey: 'assistant.sent_ticket', bodyKey: 'assistant.sent_ticket_body' },
  review: { titleKey: 'assistant.sent_review', bodyKey: 'assistant.sent_review_body' },
  incident: { titleKey: 'assistant.sent_incident', bodyKey: 'assistant.sent_incident_body' },
  queued: { titleKey: 'common:offline_banner.ticket_queued', bodyKey: 'common:offline_banner.queued_note' },
};

/** What the ticket is about: the part of the account that the answer read. */
export function ticketCategory(facts: readonly AssistantFact[]): keyof typeof TOPICS {
  const ids = facts.map((fact) => fact.id);
  if (ids.some((id) => /^(saldo|comision_minima|falta|porcentaje|congelada|M\d+)$/.test(id))) return 'payment_issue';
  if (ids.some((id) => /^(estado|motivo|enviada|faltan|por_revisar|rechazado_\d+|vehiculo|otra_revision)$/.test(id))) return 'account_issue';
  if (ids.some((id) => /^([VO]\d|conectado|hoy_|ayer_|ofertas_semana|pedidos|ultimo_pedido)/.test(id))) return 'ride_issue';
  return 'other';
}
/** The trip of a report goes inside its card, not among the figures. */
export const factsOutsideTheCard = ({ facts, action }: AssistantAnswer): AssistantFact[] =>
  action?.type === 'incident' ? facts.filter((fact) => !TRIP_FACT.test(fact.id)) : facts;

/** The last report that nobody knows whether it arrived, with the id it went out with. */
let unsentReport: { content: string; id: string } | null = null;
/**
 * The same report goes again with the same id, also from another card, and the server does not write
 * it twice. With other words it is another one. A ticket has this in its queue (openTicketOrQueue).
 */
async function sendReport(report: Omit<Parameters<typeof incidentService.createSafetyReport>[0], 'id'>): Promise<void> {
  const content = JSON.stringify(report);
  const id = unsentReport?.content === content ? unsentReport.id : newUuid();
  unsentReport = { content, id };
  await incidentService.createSafetyReport({ ...report, id });
  if (unsentReport?.id === id) unsentReport = null;
}

/**
 * What the assistant offers to send. The driver reads what will be sent, can change it, and nothing
 * is written until they tap Confirm. A second tap while it is being sent does nothing. Whoever shows
 * the card never puts another in its place once it was confirmed: there would be two of the same.
 */
export function ActionCard({ action, facts, message = '', onMessage, userId, onStep, onSeeTicket }: {
  action: WriteAction;
  facts: readonly AssistantFact[];
  /** Kept by whoever shows the card: what the driver wrote outlives it. A review has none. */
  message?: string;
  onMessage?: (message: string) => void;
  userId: string;
  onStep: (step: CardStep) => void;
  /** Absent where the ticket cannot be opened. */
  onSeeTicket?: (ticketId: string) => void;
}) {
  const { t } = useTranslation('driver');
  const palette = usePalette();
  const [problem, setProblem] = useState<IncidentType | null>(null);
  const [state, setState] = useState<'open' | 'sending' | 'failed' | 'sent' | 'queued' | 'closed'>('open');
  const [ticketId, setTicketId] = useState<string | null>(null);
  const [refusedKey, setRefusedKey] = useState<string | null>(null);
  const sending = useRef(false);
  const category = ticketCategory(facts);
  const trip = facts.find((fact) => TRIP_FACT.test(fact.id));

  const send = async () => {
    if (sending.current) return;
    sending.current = true;
    setState('sending');
    onStep('sending');
    const description = message.trim();
    let done: 'sent' | 'queued' = 'sent';
    try {
      if (action.type === 'ticket') {
        const ticket = await openTicketOrQueue({ user_id: userId, category: category as TicketCategory, subject: t(TOPICS[category]), description });
        setTicketId(ticket.id);
        done = ticket.delivery;
      } else if (action.type === 'incident') {
        await sendReport({ ride_id: action.rideId, reported_by: userId, type: problem!, description });
      } else {
        const result = await assistantService.requestReview();
        if ('refused' in result) {
          setRefusedKey(result.refused === 'too_soon' ? 'assistant.review_too_soon' : result.refused === 'documents_pending' ? 'assistant.review_documents' : 'assistant.review_not_under');
          setState('closed');
          onStep('refused');
          return;
        }
        setTicketId(result.ticketId);
      }
      setState(done);
      onStep('sent');
    } catch (error) {
      console.warn('[Assistant] the card was not sent:', action.type, error instanceof Error ? error.name : 'error');
      setState('failed');
    } finally {
      sending.current = false;
    }
  };

  if (state === 'closed') {
    return refusedKey ? <SoftBox testID="assistant-card-refused"><Text variant="body" style={{ color: palette.ink.primary }}>{t(refusedKey)}</Text></SoftBox> : null;
  }
  if (state === 'sent' || state === 'queued') {
    const { titleKey, bodyKey } = DONE[state === 'queued' ? state : action.type];
    return (
      <View style={{ gap: 8 }}>
        <SoftBox testID="assistant-card-sent">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }} accessibilityLiveRegion="polite">
            {state === 'queued' ? <Ionicons name="time-outline" size={24} color={palette.ink.primary} />
              : <Ionicons name="checkmark-circle" size={24} color={palette.bg.paper === '#FFFBF5' ? '#0F6B3A' : '#6BD79A'} />}
            <Text variant="body" style={{ color: palette.ink.primary, fontWeight: '600', flexShrink: 1 }}>{t(titleKey)}</Text>
          </View>
          <Text variant="bodySmall" style={{ color: palette.ink.primary, fontSize: 15, lineHeight: 21 }}>{t(bodyKey)}</Text>
        </SoftBox>
        {state === 'sent' && ticketId && onSeeTicket ? <Choice arrow title={t('assistant.see_ticket')} onPress={() => onSeeTicket(ticketId)} testID="assistant-see-ticket" /> : null}
      </View>
    );
  }

  const written = action.type !== 'review';
  const ready = (!written || message.trim().length > 0) && (action.type !== 'incident' || problem !== null);
  return (
    <View style={{ gap: 8 }} testID="assistant-card">
      <Text variant="body" style={{ color: palette.ink.primary }}>
        {t(action.type === 'ticket' ? 'assistant.card_ticket' : action.type === 'review' ? 'assistant.card_review' : 'assistant.card_incident')}
      </Text>
      {written ? (
        <SoftBox>
          {action.type === 'ticket' ? <Line label={t('assistant.card_topic')} value={t(TOPICS[category])} /> : null}
          {action.type === 'incident' && trip ? <Line label={trip.label} value={trip.value} /> : null}
          {action.type === 'incident' ? (
            <View style={{ gap: 8 }}>
              <Text variant="bodySmall" nativeID="assistant-problem" style={{ color: palette.ink.secondary, fontSize: 15, lineHeight: 21 }}>{t('assistant.card_problem')}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} accessibilityRole="radiogroup" accessibilityLabelledBy="assistant-problem">
                {PROBLEMS.map(({ type, labelKey }) => (
                  <Pressable key={type} onPress={() => setProblem(type)} accessibilityRole="radio" accessibilityState={{ checked: problem === type }} aria-checked={problem === type} accessibilityLabel={t(labelKey)}>
                    <View style={{ minHeight: 44, justifyContent: 'center', borderRadius: 12, borderWidth: 1.5, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: problem === type ? palette.ink.primary : palette.bg.elev1, borderColor: problem === type ? palette.ink.primary : palette.edge }}>
                      <Text variant="bodySmall" style={{ color: problem === type ? palette.bg.elev1 : palette.ink.primary, fontWeight: '600' }}>{t(labelKey)}</Text>
                    </View>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}
          <Text variant="bodySmall" nativeID="assistant-message" style={{ color: palette.ink.secondary, fontSize: 15, lineHeight: 21 }}>{t('assistant.card_message')}</Text>
          <TextInput
            testID="assistant-card-message"
            value={message}
            onChangeText={onMessage}
            editable={state !== 'sending'}
            multiline
            maxLength={2000}
            maxFontSizeMultiplier={2}
            accessibilityLabel={t('assistant.card_message')}
            accessibilityLabelledBy="assistant-message"
            style={{ minHeight: 76, textAlignVertical: 'top', borderRadius: 12, borderWidth: 1, borderColor: palette.edge, backgroundColor: palette.bg.elev1, color: palette.ink.primary, padding: 12, fontSize: 16, lineHeight: 22 }}
          />
        </SoftBox>
      ) : null}
      {state === 'failed' ? <Text variant="body" accessibilityLiveRegion="polite" style={{ color: palette.ink.primary, fontWeight: '600' }}>{t('assistant.card_failed')}</Text> : null}
      <Choice primary title={t(state === 'sending' ? 'assistant.card_sending' : 'assistant.card_confirm')} disabled={!ready || state === 'sending'} onPress={send} testID="assistant-card-confirm" />
      <Choice title={t('assistant.card_cancel')} disabled={state === 'sending'} onPress={() => { setState('closed'); onStep('cancelled'); }} testID="assistant-card-cancel" />
    </View>
  );
}
