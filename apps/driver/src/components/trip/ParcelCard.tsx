/**
 * What the driver does with a parcel of the business pilot that nobody receives (TG-447, S13b).
 *
 * At the door: the time left, the calls nobody answered and, with both done, «No se pudo entregar». After
 * that, whose turn it is: the business, support, or TriciGo taking the parcel. A return is another trip,
 * and here it only says so. Opening the dialer counts nothing: the driver says whether they answered.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Linking, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Button } from '@tricigo/ui/Button';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { useSupportPhones, type DriverParcel } from '@tricigo/api';
import { newRequestId, orderSupportPhones, primarySupportPhone, supportWhatsAppUrl } from '@tricigo/utils';
import { midnightEmber } from '@tricigo/theme';
import { useSupportPhone } from '@/hooks/useSupportPhone';
import type { ParcelOutcome } from '@/hooks/useParcel';
import { TripNotice } from './TripNotice';

type T = (key: string) => string;

/** What to tell the driver about something that was not done, or null when it was. */
export function parcelErrorText(outcome: ParcelOutcome | null, t: T): string | null {
  switch (outcome) {
    case null: case 'ok': return null;
    case 'offline': return t('parcel.error_offline');
    case 'parcel_too_far': return t('parcel.error_far');
    case 'parcel_no_position': return t('parcel.error_position');
    case 'parcel_wait_not_over': return t('parcel.error_wait');
    case 'parcel_contacts_missing': return t('parcel.error_calls');
    case 'parcel_note_required': return t('parcel.note_required');
    case 'parcel_changed': case 'parcel_not_yours': return t('parcel.error_changed');
    default: return t('parcel.error_failed');
  }
}

/** Seconds left now, from what the server said at `readAt`. A clock that jumped back does not add time. */
export function parcelSecondsLeft(parcel: DriverParcel, readAt: number, now: number): number | null {
  if (parcel.wait_left_s === null) return null;
  return Math.max(0, Math.ceil(parcel.wait_left_s - Math.max(0, now - readAt) / 1000));
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

interface ParcelCardProps {
  parcel: DriverParcel;
  readAt: number;
  busy: boolean;
  recipientName?: string | null;
  recipientPhone?: string | null;
  shortCode: string;
  onFailedContact: (attemptId: string) => Promise<ParcelOutcome>;
  onNotDelivered: () => Promise<ParcelOutcome>;
  /** The time ran out on this phone: ask the server what comes next. */
  onTimeUp: () => void;
}

export function ParcelCard(p: ParcelCardProps) {
  const { t } = useTranslation('driver');
  const { parcel, readAt, onTimeUp } = p;
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState<ParcelOutcome | null>(null);
  // One call, one id, kept until the server has it: saying it twice, or sending it again, counts once.
  const [call, setCall] = useState<string | null>(null);
  const { phone } = useSupportPhone();
  const supportPhone = primarySupportPhone(orderSupportPhones(phone, useSupportPhones()));

  const counting = parcel.wait_left_s !== null;
  useEffect(() => {
    setNow(Date.now());
    if (!counting) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [counting, readAt]);
  // The answer of a call can be lost after the server counted it: the count going up closes the question.
  useEffect(() => { setCall(null); setError(null); }, [parcel.state, parcel.failed_contacts]);

  const left = parcelSecondsLeft(parcel, readAt, now);
  const over = left === 0;
  // Once per answer: while the server still says 0, the hook's own reads go on.
  const askedFor = useRef(0);
  useEffect(() => {
    if (!over || parcel.wait_left_s === 0 || askedFor.current === readAt) return;
    askedFor.current = readAt;
    onTimeUp();
  }, [over, parcel.wait_left_s, readAt, onTimeUp]);

  const atDoor = parcel.state === 'at_door';
  const isReturn = parcel.kind === 'return' && (parcel.state === 'on_board' || atDoor);
  if (!isReturn && (parcel.state === 'to_pickup' || parcel.state === 'on_board')) return null;

  const text = {
    at_door: ['parcel.door_title', 'parcel.door_body'],
    waiting: ['parcel.waiting_title', 'parcel.waiting_body'],
    support: ['parcel.support_title', 'parcel.support_body'],
    held: ['parcel.held_title', 'parcel.held_body'],
  } as const;
  const [title, body] = atDoor || !isReturn
    ? text[parcel.state as keyof typeof text]
    : (['parcel.return_title', 'parcel.return_body'] as const);
  const callsLeft = Math.max(0, parcel.contacts_needed - parcel.failed_contacts);

  const send = async (action: () => Promise<ParcelOutcome>) => {
    setError(null);
    const outcome = await action();
    setError(outcome);
    return outcome;
  };
  const dial = () => {
    if (!p.recipientPhone) return;
    setCall((id) => id ?? newRequestId());
    void Linking.openURL(`tel:${p.recipientPhone}`).catch(() => undefined);
  };
  const notAnswered = async () => {
    if (call && await send(() => p.onFailedContact(call)) === 'ok') setCall(null);
  };
  const writeSupport = () => {
    void Linking.openURL(supportWhatsAppUrl(supportPhone, t('parcel.support_msg', { code: p.shortCode })))
      .catch(() => Linking.openURL(`tel:${supportPhone}`).catch(() => undefined));
  };
  const errorText = parcelErrorText(error, t);

  return (
    <View
      testID={`parcel-${parcel.state}`}
      style={{
        gap: 12, padding: 14, marginBottom: 12,
        backgroundColor: midnightEmber.map.bg.elevated,
        borderColor: midnightEmber.state.warning, borderWidth: 1, borderRadius: midnightEmber.radius.card,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Ionicons name={isReturn && !atDoor ? 'return-up-back-outline' : 'cube-outline'} size={20} color={midnightEmber.state.warning} />
        <Text variant="h4" accessibilityRole="header" style={{ flex: 1, color: midnightEmber.map.text.primary }}>{t(title)}</Text>
      </View>
      <Text variant="bodySmall" accessibilityLiveRegion="polite" style={{ color: midnightEmber.map.text.secondary }}>{t(body)}</Text>
      {parcel.instructions && (parcel.state === 'support' || parcel.state === 'held') ? (
        <TripNotice tone="info" icon="chatbox-ellipses-outline" text={parcel.instructions} alert />
      ) : null}
      {left !== null ? (
        <Text testID="parcel-time" style={{ ...midnightEmber.text.dataLg, color: midnightEmber.map.text.primary }}>
          {over ? t('parcel.time_over') : t('parcel.time_left', { time: clock(left) })}
        </Text>
      ) : null}

      {atDoor ? (
        <>
          <Text variant="bodySmall" style={{ color: midnightEmber.map.text.primary }}>
            {t('parcel.calls', { done: parcel.failed_contacts, needed: parcel.contacts_needed })}
          </Text>
          {call ? (
            <View style={{ gap: 8 }}>
              <Text variant="body" style={{ color: midnightEmber.map.text.primary }}>{t('parcel.answered_question')}</Text>
              <Button title={t('parcel.not_answered')} fullWidth size="lg" forceDark loading={p.busy} onPress={() => void notAnswered()} />
              <Button title={t('parcel.answered')} fullWidth variant="outline" forceDark disabled={p.busy}
                onPress={() => { setCall(null); setError(null); }} />
            </View>
          ) : p.recipientPhone ? (
            <Button title={t('parcel.call', { name: p.recipientName?.trim() || t('parcel.recipient') })} fullWidth size="lg" forceDark
              variant={callsLeft === 0 && over ? 'outline' : 'primary'} disabled={p.busy} onPress={dial} />
          ) : null}
          {!call ? (
            <Button title={t('parcel.not_delivered')} fullWidth size="lg" forceDark
              variant={callsLeft === 0 && over ? 'primary' : 'outline'}
              disabled={!over || callsLeft > 0 || p.busy}
              disabledReason={callsLeft > 0 ? t('parcel.missing_calls') : !over ? t('parcel.missing_time') : ''}
              onPress={() => void send(p.onNotDelivered)} />
          ) : null}
        </>
      ) : null}
      {parcel.state === 'support' || parcel.state === 'held' ? (
        <Button title={t('parcel.write_support')} fullWidth size="lg" forceDark onPress={writeSupport} />
      ) : null}
      {errorText ? <TripNotice tone="danger" alert text={errorText} /> : null}
    </View>
  );
}
