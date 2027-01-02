import { TripActionFeedback } from './TripActionFeedback';
import { TripNotice } from './TripNotice';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useRideCloseState } from '@/hooks/useRideCloseState';
import React from 'react';
import { Linking, Modal, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { useSupportPhones } from '@tricigo/api';
import { formatCUP, orderSupportPhones, primarySupportPhone, sayFigure, supportWhatsAppUrl } from '@tricigo/utils';
import { midnightEmber } from '@tricigo/theme';
import { useSupportPhone } from '@/hooks/useSupportPhone';
import type { FinishRidePhase } from '@/hooks/finishRidePhase';
import { expectedFareFigure, type DriverPaymentInput } from '@/utils/driverPayment';
import { DriverPaymentLine } from './DriverPaymentLine';

interface FinishRideSheetProps {
  visible: boolean;
  phase: FinishRidePhase;
  busy: boolean;
  cashAvailable: boolean;
  cashAllowed: boolean;
  fromCancel: boolean;
  pickupAddress: string;
  dropoffAddress: string;
  /** TG-109: the ride, for the three money figures (what to collect, the commission, what stays). */
  ride: DriverPaymentInput;
  commissionRate: number | null;
  rideShortCode: string;
  onConfirm: () => void;
  onCollectCash: () => void;
  onClose: () => void;
  onCancelAnyway: () => void;
}

export function FinishRideSheet(p: FinishRideSheetProps) {
  const { t } = useTranslation('driver');
  const reachable = useOnlineStatus();
  const close = useRideCloseState();
  const pending = p.phase === 'pending' || p.phase === 'not_saved';
  const paymentDisabled = !reachable || !close.ready || p.busy || !!close.marker && close.marker.phase !== 'awaiting_rider';
  const insets = useSafeAreaInsets();
  const { phone } = useSupportPhone();
  const configPhones = useSupportPhones();
  const supportPhone = primarySupportPhone(orderSupportPhones(phone, configPhones));
  const openSupport = () => {
    const message = t('trip.finish_support_msg', {
      defaultValue: 'Hice el viaje {{code}} pero la app no me deja terminarlo.', code: p.rideShortCode,
    });
    void Linking.openURL(supportWhatsAppUrl(supportPhone, message))
      .catch(() => Linking.openURL(`tel:${supportPhone}`).catch(() => {}));
  };
  const confirming = p.phase === 'confirm' || p.phase === 'sending';
  const waiting = p.phase === 'awaiting_rider';
  const title = confirming
    ? t('trip.finish_confirm_title', { defaultValue: '¿Terminaste el viaje?' })
    : waiting
      ? t('trip.finish_waiting_title', { defaultValue: 'Esperando que el pasajero confirme' })
      : p.phase === 'no_proof'
        ? t('trip.finish_no_proof_title', { defaultValue: 'No pudimos confirmar el recorrido' })
        : p.phase === 'rider_rejected'
          ? t('trip.finish_rejected_title', { defaultValue: 'El pasajero dice que el viaje no terminó' })
          : t('trip.finish_error_title', { defaultValue: 'No se pudo terminar el viaje' });
  return (
    <Modal visible={p.visible && p.phase !== 'idle'} transparent animationType="slide" onRequestClose={p.onClose}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' }}>
        <View accessibilityViewIsModal style={{ maxHeight: '90%', backgroundColor: midnightEmber.map.bg.elevated,
          borderTopLeftRadius: midnightEmber.radius.sheet, borderTopRightRadius: midnightEmber.radius.sheet }}>
          <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: Math.max(insets.bottom, 20), gap: 14 }}>
            <Text variant="h4" accessibilityRole="header" style={{ color: midnightEmber.map.text.primary }}>{title}</Text>
            {/* Pending, TripActionFeedback below says both. */}
            {p.busy && !pending && <TripNotice tone="info" icon="sync-outline" busy text={t('trip.charging')} />}
            {!reachable && !pending && <TripNotice icon="cloud-offline-outline" alert text={t('common.connection_required')} />}
            {pending ? <>
              {p.phase === 'not_saved' && <TripNotice tone="danger" alert text={t('trip.close_not_sent')} />}
              <TripActionFeedback onRetry={() => p.onClose()} />
            </> : confirming ? (
              <>
                <View style={{ padding: 14, gap: 8, borderRadius: midnightEmber.radius.card,
                  borderWidth: 1, borderColor: midnightEmber.map.line.hairline }}>
                  <Text variant="bodySmall" style={{ color: midnightEmber.map.text.secondary }}>{p.pickupAddress}</Text>
                  <Text variant="body" style={{ color: midnightEmber.map.text.primary }}>{p.dropoffAddress}</Text>
                </View>
                {/* TG-109: who collects and how much, with the figures of every trip screen. */}
                <DriverPaymentLine ride={p.ride} commissionRate={p.commissionRate} lead="auto" testID="finish-payment" />
                <Text variant="bodySmall" style={{ color: midnightEmber.map.text.secondary }}>
                  {t('trip.finish_confirm_note', { defaultValue: 'Se cobra el precio acordado; si marcaste tu llegada a la recogida y esperaste, también la espera. El pasajero recibe su recibo.' })}
                </Text>
                {p.ride.payment_method !== 'cash' || p.ride.corporate_account_id ? (
                  <Text variant="bodySmall" style={{ color: midnightEmber.map.text.secondary }}>
                    {t('trip.finish_confirm_rider_confirms', { defaultValue: 'Antes de cobrarse, el pasajero tiene que confirmar en su app que el viaje terminó.' })}
                  </Text>
                ) : null}
                <Button title={p.busy ? t('trip.charging') : t('trip.finish_confirm_yes', { defaultValue: 'Sí, terminar y cobrar' })}
                  fullWidth size="lg" forceDark onPress={p.onConfirm} loading={p.busy} disabled={paymentDisabled} />
                <Button title={p.fromCancel
                  ? t('trip.finish_cancel_anyway', { defaultValue: 'No, cancelar igual' })
                  : t('trip.finish_confirm_no', { defaultValue: 'Todavía no' })}
                  fullWidth variant="outline" forceDark disabled={p.busy} onPress={p.fromCancel ? p.onCancelAnyway : p.onClose} />
              </>
            ) : waiting ? (
              <>
                <Text variant="bodySmall" style={{ color: midnightEmber.map.text.secondary }} accessibilityLiveRegion="polite">
                  {t('trip.finish_waiting_body', { defaultValue: 'Le llegó un aviso en su app. Consultaremos su respuesta cuando tengas conexión.' })}
                </Text>
                {p.cashAllowed ? (
                  // TG-109: an estimate: the fallback keeps a wait the driver marked (00697), which
                  // the agreed price does not have yet.
                  <Button title={t('trip.finish_collect_cash', { defaultValue: 'Cobrar {{amount}} en efectivo', amount: sayFigure(expectedFareFigure(p.ride), formatCUP) })}
                    fullWidth size="lg" forceDark disabled={!p.cashAvailable || paymentDisabled} loading={p.busy}
                    onPress={p.onCollectCash} />
                ) : (
                  <Button title={t('trip.finish_write_support', { defaultValue: 'Escribir a soporte' })}
                    fullWidth size="lg" forceDark onPress={openSupport} disabled={p.busy} />
                )}
              </>
            ) : (
              <>
                <Text variant="bodySmall" style={{ color: midnightEmber.map.text.secondary }}>
                  {p.phase === 'no_proof'
                    ? t('trip.finish_no_proof_body', { defaultValue: 'El GPS no te muestra pasando por la recogida y el destino. Escríbele a soporte: ellos lo revisan y lo terminan desde el panel.' })
                    : t('trip.finish_support_body', { defaultValue: 'Escríbele a soporte: ellos lo revisan y lo terminan desde el panel.' })}
                </Text>
                <Text variant="bodySmall" style={{ color: midnightEmber.state.warning }}>
                  {t('trip.finish_dont_cancel', { defaultValue: 'No canceles: un viaje cancelado ya no se puede cobrar.' })}
                </Text>
                <Button title={t('trip.finish_write_support', { defaultValue: 'Escribir a soporte' })}
                  fullWidth size="lg" forceDark onPress={openSupport} />
              </>
            )}
            {!confirming && (
              <Button title={t('trip.finish_back', { defaultValue: 'Volver al viaje' })}
                fullWidth variant="outline" forceDark onPress={p.onClose} disabled={p.busy} />
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
