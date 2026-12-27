import React, { useRef, useState } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Toast from 'react-native-toast-message';
import { Button, Text } from '@tricigo/ui';
import { useTranslation } from '@tricigo/i18n';
import { rideService } from '@tricigo/api';
import { logger } from '@tricigo/utils';
import { classifyRideFinishAnswerError } from '@/lib/rideFinishAnswer';

interface RideFinishConfirmCardProps {
  rideId: string;
  driverName: string;
  /**
   * The fare as the rider expects it, in the ride's unit (formatRideAmount); not final until the ride
   * closes. Null when a yes may not end in that charge (finishCanCharge): the card then says no amount.
   */
  amount: string | null;
  /** finishCashFallbackApplies: without an answer the driver may collect it in cash (00697). */
  cashIfUnanswered: boolean;
  isDark: boolean;
  onAnswered: () => void;
}

export function RideFinishConfirmCard({ rideId, driverName, amount, cashIfUnanswered, isDark, onAnswered }: RideFinishConfirmCardProps) {
  const { t } = useTranslation('rider');
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null);
  const submitting = useRef(false);

  const answer = async (confirm: boolean) => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(confirm ? 'yes' : 'no');
    try {
      const result = await rideService.respondRideFinish(rideId, confirm);
      onAnswered();
      Toast.show({
        type: 'success',
        // Without an amount a yes does not close the ride: it only reaches the driver.
        text1: result === 'confirmed' && amount !== null
          ? t('ride.finish_thanks_yes', { defaultValue: 'Listo, tu viaje se cierra en unos segundos' })
          : t('ride.finish_thanks_no', { defaultValue: 'Le avisamos a tu chofer' }),
      });
    } catch (error: unknown) {
      const kind = classifyRideFinishAnswerError(error);
      if (kind === 'obsolete') {
        onAnswered();
      } else {
        if (kind === 'unexpected') {
          logger.warn('Unexpected ride finish answer error', {
            rideId,
            error: error instanceof Error ? error.message : String(error),
          });
        }
        Toast.show({
          type: 'error',
          text1: t('ride.finish_error', { defaultValue: 'No se pudo enviar tu respuesta. Prueba de nuevo.' }),
        });
      }
    } finally {
      submitting.current = false;
      setBusy(null);
    }
  };

  return (
    <View style={{
      marginHorizontal: 16,
      marginTop: 12,
      marginBottom: 8,
      padding: 16,
      borderRadius: 16,
      backgroundColor: isDark ? 'rgba(255,77,0,0.12)' : '#FFF5F0',
      borderWidth: 1,
      borderColor: '#FF4D00',
    }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
        <Ionicons name="flag" size={20} color="#FF4D00" />
        <Text variant="body" style={{ fontWeight: '700', marginLeft: 8, flex: 1 }}>
          {t('ride.finish_title', { defaultValue: '¿Llegaste a tu destino?' })}
        </Text>
      </View>
      <Text variant="caption" color="secondary" style={{ marginBottom: cashIfUnanswered ? 6 : 12 }}>
        {amount === null
          ? t('ride.finish_body_no_amount', { driverName })
          : t('ride.finish_body', {
            defaultValue: '{{driverName}} dice que el viaje terminó. Si confirmas, se cobran unos {{amount}}.',
            driverName,
            amount,
          })}
      </Text>
      {cashIfUnanswered && (
        <Text variant="caption" color="secondary" style={{ marginBottom: 12, fontWeight: '600' }}>
          {t('ride.finish_cash_fallback')}
        </Text>
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Button
          title={t('ride.finish_yes', { defaultValue: 'Sí, llegué' })}
          size="md"
          loading={busy === 'yes'}
          disabled={busy !== null}
          onPress={() => void answer(true)}
          style={{ flexGrow: 1, flexBasis: 120 }}
        />
        <Button
          title={t('ride.finish_no', { defaultValue: 'No, todavía no' })}
          size="md"
          variant="outline"
          forceDark={isDark}
          loading={busy === 'no'}
          disabled={busy !== null}
          onPress={() => void answer(false)}
          style={{ flexGrow: 1, flexBasis: 120 }}
        />
      </View>
    </View>
  );
}
