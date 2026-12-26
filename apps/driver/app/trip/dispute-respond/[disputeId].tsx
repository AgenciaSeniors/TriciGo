import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, TextInput, Pressable, Alert, ActivityIndicator } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { Screen } from '@tricigo/ui/Screen';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { disputeService } from '@tricigo/api';
import { driverRideAmount, getErrorMessage, readErrorKey } from '@tricigo/utils';
import { useAuth } from '@/lib/useAuth';
import { TintedCard } from '@tricigo/ui/TintedCard';
import { colors, SCREEN_HEADER_TOP } from '@tricigo/theme';

// The dispute reasons the rider can pick, with their Spanish defaults.
const REASON_LABELS: Record<string, { labelKey: string; defaultLabel: string }> = {
  wrong_fare: { labelKey: 'dispute.reason_wrong_fare', defaultLabel: 'Tarifa incorrecta' },
  wrong_route: { labelKey: 'dispute.reason_wrong_route', defaultLabel: 'Ruta incorrecta' },
  driver_behavior: { labelKey: 'dispute.reason_driver_behavior', defaultLabel: 'Comportamiento del conductor' },
  vehicle_condition: { labelKey: 'dispute.reason_vehicle_condition', defaultLabel: 'Condición del vehículo' },
  safety_issue: { labelKey: 'dispute.reason_safety_issue', defaultLabel: 'Problema de seguridad' },
  unauthorized_charge: { labelKey: 'dispute.reason_unauthorized_charge', defaultLabel: 'Cobro no autorizado' },
  service_not_rendered: { labelKey: 'dispute.reason_service_not_rendered', defaultLabel: 'Servicio no prestado' },
  excessive_wait: { labelKey: 'dispute.reason_excessive_wait', defaultLabel: 'Espera excesiva' },
  lost_item: { labelKey: 'dispute.reason_lost_item', defaultLabel: 'Objeto perdido' },
  other: { labelKey: 'dispute.reason_other', defaultLabel: 'Otro' },
};

// The team already decided, or an admin has it. The push and the inbox open this screen at any time.
const PAST_ANSWERING = ['escalated', 'resolved_rider', 'resolved_driver', 'closed'];

export default function DisputeRespondScreen() {
  const { disputeId } = useLocalSearchParams<{ disputeId: string }>();
  const { t } = useTranslation('driver');
  const { userId } = useAuth();

  const [dispute, setDispute] = useState<Awaited<ReturnType<typeof disputeService.getDisputeById>>>(null);
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // The comment that used to live here said the dispute "is passed from the
  // previous screen" — it isn't: trip/[id].tsx navigates with the id alone.
  // `dispute` was declared, never set and never rendered, so the driver wrote
  // a defence against a claim they could not see: not the reason, not the
  // amount, not what the rider actually said. The submit was always real;
  // only the loader was a stub.
  const reads = useRef(0);
  const load = useCallback(() => {
    const read = ++reads.current;
    setDispute(null);
    setLoadError(null);
    if (!disputeId) { setLoading(false); return; }
    setLoading(true);
    disputeService.getDisputeById(disputeId)
      .then((d) => { if (read === reads.current) setDispute(d); })
      .catch((err) => { if (read === reads.current) setLoadError(readErrorKey(err, 'driver/dispute')); })
      .finally(() => { if (read === reads.current) setLoading(false); });
  }, [disputeId]);
  useEffect(() => {
    load();
    return () => { reads.current += 1; };
  }, [load]);

  const handleSubmit = async () => {
    if (!message.trim() || !disputeId || !userId) return;

    setSubmitting(true);
    try {
      await disputeService.respondToDispute(disputeId, userId, message.trim(), []);
      setSubmitted(true);
    } catch (err) {
      Alert.alert(t('common.error'), getErrorMessage(err, t));
    } finally {
      setSubmitting(false);
    }
  };

  const answered = !!dispute?.respondent_replied_at;
  const closed = !!dispute && !answered && PAST_ANSWERING.includes(dispute.status);

  if (submitted) {
    return (
      <Screen bg="lightPrimary" statusBarStyle="dark-content" padded>
        <View className="pt-4 flex-1 items-center justify-center px-6">
          <View className="w-16 h-16 rounded-full bg-green-100 items-center justify-center mb-4">
            <Text variant="h2" color="primary">✓</Text>
          </View>
          <Text variant="h3" color="primary" className="text-center mb-2">{t('dispute.responded')}</Text>
          <Text variant="body" color="primary" className="text-center mb-8 opacity-60">
            {t('dispute.responded_description')}
          </Text>
          <Button
            title={t('common:back', { defaultValue: 'Volver' })}
            variant="primary"
            size="lg"
            fullWidth
            onPress={() => router.back()}
          />
        </View>
      </Screen>
    );
  }

  return (
    <Screen scroll bg="lightPrimary" statusBarStyle="dark-content" padded>
      {/* TG-104 R1-03: the header line sits SCREEN_HEADER_TOP below the safe area.
          R1-05: the page stays light in every theme, so the header keeps light ink. */}
      <View className="pb-8" style={{ paddingTop: SCREEN_HEADER_TOP }}>
        {/* Header */}
        <ScreenHeader title={t('dispute.respond')} onBack={() => router.back()} onLight />

        {/* What the driver is actually answering. REASON_LABELS was already
            defined in this file and referenced nowhere — the claim was meant
            to be shown here all along. */}
        <TintedCard className="bg-orange-50 border border-[#E2E8F0] shadow-sm mb-6">
          <Text variant="bodySmall" color="primary" className="opacity-80">
            {t('dispute.incoming')}
          </Text>
          {dispute && (
            <View className="mt-3">
              <Text variant="label" color="primary">
                {REASON_LABELS[dispute.reason]
                  ? t(REASON_LABELS[dispute.reason]!.labelKey, { defaultValue: REASON_LABELS[dispute.reason]!.defaultLabel })
                  : dispute.reason}
              </Text>
              {dispute.ride_final_fare_trc != null && (
                <Text variant="bodySmall" color="primary" className="mt-1">
                  {driverRideAmount(dispute.ride ?? {}, dispute.ride_final_fare_trc)}
                </Text>
              )}
              {!!dispute.description && (
                <Text variant="bodySmall" color="primary" className="mt-2 opacity-80">
                  {dispute.description}
                </Text>
              )}
            </View>
          )}
          {/* On a slow line the card said only that there is a dispute, as if there was nothing else. */}
          {loading && !dispute && (
            <ActivityIndicator
              accessibilityLabel={t('common:loading', { defaultValue: 'Cargando...' })}
              color={colors.brand.orange}
              style={{ marginTop: 12, alignSelf: 'flex-start' }}
            />
          )}
          {loadError && (
            <Text variant="bodySmall" color="primary" className="mt-2 opacity-80">
              {t(loadError)}
            </Text>
          )}
          {/* Not this account's dispute (a shared phone), or it is gone. */}
          {!loading && !loadError && !dispute && (
            <Text variant="bodySmall" color="primary" className="mt-2 opacity-80">
              {t('dispute.not_available')}
            </Text>
          )}
        </TintedCard>

        {/* Answered or closed: nothing left to send. A second answer would replace the first one. */}
        {(answered || closed) && (
          <View>
            <Text variant="label" color="primary" className="mb-2">
              {answered ? t('dispute.responded') : t('dispute.no_answer_needed')}
            </Text>
            {!!dispute?.respondent_message && (
              <Text variant="bodySmall" color="primary" className="opacity-80">{dispute.respondent_message}</Text>
            )}
          </View>
        )}

        {loadError && (
          <Button title={t('common:retry', { defaultValue: 'Reintentar' })} variant="primary" size="lg" fullWidth onPress={load} forceLight />
        )}

        {/* Response form: only over a dispute that was read, or an answer could replace an earlier one. */}
        {dispute && !answered && !closed && (<>
        <Text variant="label" color="primary" className="mb-2">{t('dispute.your_response')}</Text>
        <TextInput
          className="border border-[#E2E8F0] rounded-xl px-4 py-3 text-base min-h-[160px] mb-6 text-neutral-900 bg-white"
          placeholder={t('dispute.respond_placeholder')}
          placeholderTextColor="#666"
          value={message}
          onChangeText={setMessage}
          multiline
          textAlignVertical="top"
        />

        {/* Submit */}
        <Button
          title={submitting ? t('dispute.submitting') : t('dispute.submit_response')}
          variant="primary"
          size="lg"
          fullWidth
          onPress={handleSubmit}
          disabled={!message.trim() || submitting}
          forceLight
          disabledReason={message.trim() ? '' : t('dispute.response_missing')}
        />
        </>)}
      </View>
    </Screen>
  );
}
