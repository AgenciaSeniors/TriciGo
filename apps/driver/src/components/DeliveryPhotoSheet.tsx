import React, { useState, useCallback, useEffect } from 'react';
import { View, Image } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import Toast from 'react-native-toast-message';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { Card } from '@tricigo/ui/Card';
import { Input } from '@tricigo/ui/Input';
import { useTranslation } from '@tricigo/i18n';
import { AppError, deliveryService, DELIVERY_OTP_LOCKOUT_SECONDS } from '@tricigo/api';
import { triggerHaptic, logger, formatPhoneForDisplay } from '@tricigo/utils';
import { midnightEmber } from '@tricigo/theme';
import { Ionicons } from '@expo/vector-icons';
import { compressDocument } from '@/lib/compressDocument';

interface DeliveryPhotoSheetProps {
  rideId: string;
  phase?: 'pickup' | 'delivery';
  onPhotoUploaded: () => void;
  onSkip?: () => void;
  /** Delivery context to show above photo */
  recipientName?: string;
  recipientPhone?: string;
  specialInstructions?: string | null;
  /**
   * When the server already recorded the recipient's code as validated
   * (delivery_details.delivery_otp_validated_at). The sheet then starts at the
   * photo: after an app restart the code was asked for again, and every try
   * counts towards the 5-per-10-minutes lock (TG-9, point 8).
   */
  otpValidatedAt?: string | null;
  /**
   * The upload was refused because the ride is no longer at this step, or no longer this
   * driver's: the screen asks the server about the trip now, to show where it really is.
   */
  onRideChanged?: () => void;
}

/** What a refused upload means for the driver (TG-9). */
export type DeliveryPhotoFailure = 'step_changed' | 'not_yours' | 'retake' | 'try_later' | 'other';

/** Reads the code upload-delivery-photo answered with (deliveryService turns it into an AppError). */
export function deliveryPhotoFailure(err: unknown): DeliveryPhotoFailure {
  const code = err instanceof AppError ? err.code : null;
  switch (code) {
    // The ride moved on while the sheet was open (support advanced it, the passenger or
    // support canceled it, it was completed elsewhere): no retry will ever be accepted.
    case 'wrong_ride_status':
    case 'not_a_delivery':
    case 'ride_not_found':
      return 'step_changed';
    case 'forbidden_not_ride_driver':
      return 'not_yours';
    case 'file_too_large':
    case 'invalid_file_type':
      return 'retake';
    // The server could not record the photo right now (00720 missing, #1448).
    case 'temporarily_unavailable':
      return 'try_later';
    default:
      return 'other';
  }
}

/**
 * Mandatory delivery photo capture sheet.
 *
 * Pickup phase: photo only.
 *
 * Delivery phase: 4-digit OTP from the recipient validated via
 * `validate_delivery_otp` RPC THEN photo upload. The OTP unlocks the +5%
 * cargo bonus trigger (`trg_apply_cargo_completion_bonus`), and
 * tg_rides_require_delivery_proof refuses to complete a cargo ride without it.
 * There is no way around the code here: a "continue without code" path for
 * `no_otp_set` let the driver upload the photo of a ride the server would never
 * complete (TG-9, point 7). That answer now says to contact support.
 */
export function DeliveryPhotoSheet({
  rideId,
  phase = 'delivery',
  onPhotoUploaded,
  recipientName,
  recipientPhone,
  specialInstructions,
  otpValidatedAt,
  onRideChanged,
}: DeliveryPhotoSheetProps) {
  const { t } = useTranslation('driver');
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  // Set when the server said this photo can no longer be taken here: the sheet stops
  // offering the photo, since no retry would be accepted.
  const [refusal, setRefusal] = useState<'step_changed' | 'not_yours' | null>(null);

  // OTP state — only relevant in `delivery` phase.
  const [otp, setOtp] = useState('');
  const [otpValidated, setOtpValidated] = useState(!!otpValidatedAt);
  const [otpError, setOtpError] = useState<string | null>(null);
  const [validatingOtp, setValidatingOtp] = useState(false);

  // The delivery details load after the sheet can appear: take the server's
  // validation when it arrives. It never un-validates a code this sheet checked.
  useEffect(() => {
    if (otpValidatedAt) setOtpValidated(true);
  }, [otpValidatedAt]);
  // validate_delivery_otp rate-limits to 5 tries per 600s per ride (00427).
  // Mirrored locally only so the countdown can be shown — the server is the
  // authority, so killing the app does not buy extra attempts.
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const [nowTs, setNowTs] = useState(() => Date.now());

  useEffect(() => {
    if (lockedUntil === null) return;
    const id = setInterval(() => setNowTs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [lockedUntil]);

  const lockRemainingS = lockedUntil ? Math.max(0, Math.ceil((lockedUntil - nowTs) / 1000)) : 0;
  const otpLocked = lockRemainingS > 0;
  const lockLabel = `${Math.floor(lockRemainingS / 60)}:${String(lockRemainingS % 60).padStart(2, '0')}`;

  const isDelivery = phase === 'delivery';
  const requiresOtp = isDelivery;

  const takePhoto = useCallback(async () => {
    try {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') {
        Toast.show({
          type: 'error',
          text1: t('trip.camera_permission_denied', { defaultValue: 'Se necesita permiso de cámara' }),
        });
        return;
      }

      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: 'images',
        quality: 0.7,
        allowsEditing: false,
      });

      if (result.canceled || !result.assets?.[0]) return;

      // PASS #3 UPLOAD-DELIVERY: compress before storing/uploading. A raw camera
      // photo is 1.5–4 MB and stalls on a Cuban 3G link, stranding the driver at
      // the customer's door (delivery can't complete without the photo). 1600px /
      // q0.7 JPEG → ~150–400 KB. Best-effort (falls back to original on failure).
      const { uri: compressedUri } = await compressDocument(result.assets[0].uri, 'image/jpeg');
      setPhotoUri(compressedUri);
      triggerHaptic('light');
    } catch (err) {
      logger.error('[DeliveryPhoto] Camera error', { error: err instanceof Error ? err.message : 'unknown' });
      Toast.show({ type: 'error', text1: t('trip.camera_error', { defaultValue: 'Error al abrir la cámara' }) });
    }
  }, [t]);

  const validateOtp = useCallback(async () => {
    // Spending a call the server will only reject wastes the driver's data and
    // their patience.
    if (otpLocked) return;
    if (otp.length !== 4) {
      setOtpError(t('trip.otp_must_be_4_digits', { defaultValue: 'Ingresa 4 dígitos' }));
      return;
    }
    setValidatingOtp(true);
    setOtpError(null);
    try {
      const result = await deliveryService.validateDeliveryOtp(rideId, otp);
      if (result.success) {
        triggerHaptic('success');
        setOtpValidated(true);
        Toast.show({
          type: 'success',
          text1: t('trip.otp_validated', { defaultValue: 'Código verificado' }),
        });
      } else if (result.error === 'no_otp_set') {
        // The delivery has no code (no delivery_details row, or a row without a
        // code; since 00655 the server sets one on every row). The server will
        // not complete it without a validated code, so do not open the photo
        // step: the driver would upload a photo and still be stuck at the door.
        triggerHaptic('error');
        setOtpError(
          t('trip.otp_missing', {
            defaultValue: 'Este envío no tiene código de entrega, así que no se puede terminar desde la app. Escribe a soporte.',
          }),
        );
      } else if (result.error === 'invalid_otp') {
        triggerHaptic('error');
        setOtpError(t('trip.otp_invalid', { defaultValue: 'Código incorrecto. Pídeselo al destinatario.' }));
      } else if (result.error === 'too_many_attempts') {
        // The RPC locks this ride's OTP for 10 minutes after 5 failed tries.
        // Without this branch the driver saw a generic "error al validar" while
        // standing at the customer's door, with no way to know that retrying
        // was pointless or for how long.
        triggerHaptic('error');
        setLockedUntil(Date.now() + DELIVERY_OTP_LOCKOUT_SECONDS * 1000);
        setOtpError(
          t('trip.otp_too_many_attempts', {
            defaultValue: 'Demasiados intentos. Espera 10 minutos antes de reintentar.',
          }),
        );
      } else if (result.error === 'forbidden') {
        setOtpError(t('trip.otp_forbidden', { defaultValue: 'No autorizado para validar este envío.' }));
      } else {
        setOtpError(t('trip.otp_error', { defaultValue: 'Error al validar el código' }));
      }
    } catch (err) {
      logger.error('[DeliveryPhoto] OTP validation error', { error: err instanceof Error ? err.message : 'unknown' });
      setOtpError(t('trip.otp_error', { defaultValue: 'Error al validar el código' }));
    } finally {
      setValidatingOtp(false);
    }
  }, [otp, otpLocked, rideId, t]);

  const uploadAndConfirm = useCallback(async () => {
    if (!photoUri) return;

    setUploading(true);
    try {
      await deliveryService.uploadDeliveryPhoto(rideId, photoUri, phase);
      triggerHaptic('success');
      Toast.show({
        type: 'success',
        text1: phase === 'pickup'
          ? t('trip.pickup_photo_saved', { defaultValue: 'Foto de recogida guardada' })
          : t('trip.delivery_photo_saved', { defaultValue: 'Foto de entrega guardada' }),
      });
      onPhotoUploaded();
    } catch (err) {
      const failure = deliveryPhotoFailure(err);
      logger.error('[DeliveryPhoto] Upload error', {
        error: err instanceof Error ? err.message : 'unknown',
        failure,
        ride_id: rideId,
        phase,
      });
      if (failure === 'step_changed' || failure === 'not_yours') {
        triggerHaptic('error');
        setPhotoUri(null);
        setRefusal(failure);
        onRideChanged?.();
      } else if (failure === 'try_later') {
        // The photo is fine: keep it, so trying again is one tap.
        Toast.show({
          type: 'error',
          text1: t('trip.delivery_photo_try_later', {
            defaultValue: 'No se pudo guardar la foto. Intenta de nuevo en un rato.',
          }),
        });
      } else if (failure === 'retake') {
        setPhotoUri(null);
        Toast.show({
          type: 'error',
          text1: t('trip.delivery_photo_retake', { defaultValue: 'No pudimos usar esa foto. Toma otra.' }),
        });
      } else {
        setPhotoUri(null);
        Toast.show({
          type: 'error',
          text1: t('trip.delivery_photo_upload_failed', { defaultValue: 'Error al subir la foto. Intenta de nuevo.' }),
        });
      }
    } finally {
      setUploading(false);
    }
  }, [photoUri, rideId, phase, onPhotoUploaded, onRideChanged, t]);

  // For delivery phase, the OTP card is the FIRST artifact the driver
  // must clear. Once validated, the photo flow becomes available. For pickup
  // phase, photo only — original UX.
  const canShowPhotoControls = !refusal && (!requiresOtp || otpValidated);
  const canConfirm = !!photoUri && (!requiresOtp || otpValidated);

  return (
    <Card forceDark variant="filled" padding="lg" className="mb-4">
      {/* Delivery context */}
      {(recipientName || specialInstructions) && (
        <View className="mb-3">
          {recipientName && (
            <View className="flex-row items-center mb-1">
              <Ionicons name="person" size={14} color="#F97316" />
              <Text variant="bodySmall" color="inverse" className="ml-2 font-semibold">
                {recipientName}
              </Text>
              {recipientPhone && (
                <Text variant="caption" color="secondary" className="ml-auto" style={{ color: midnightEmber.map.text.secondary }}>
                  {formatPhoneForDisplay(recipientPhone)}
                </Text>
              )}
            </View>
          )}
          {specialInstructions && (
            <View className="bg-yellow-900/20 rounded-lg p-2 mt-1 flex-row items-start">
              <Ionicons name="alert-circle" size={12} color="#F59E0B" style={{ marginTop: 2 }} />
              <Text variant="caption" color="inverse" className="ml-1.5 opacity-80 flex-1">
                {specialInstructions}
              </Text>
            </View>
          )}
        </View>
      )}

      <Text variant="h3" color="inverse" className="text-center mb-2">
        {phase === 'pickup'
          ? t('trip.pickup_photo_title', { defaultValue: 'Foto de recogida' })
          : t('trip.delivery_photo_title', { defaultValue: 'Foto de entrega' })}
      </Text>
      <Text variant="bodySmall" color="secondary" className="text-center mb-4" style={{ color: midnightEmber.map.text.secondary }}>
        {phase === 'pickup'
          ? t('trip.pickup_photo_desc', { defaultValue: 'Toma una foto del paquete al recogerlo' })
          : t('trip.delivery_photo_desc', { defaultValue: 'Toma una foto del paquete entregado como comprobante' })}
      </Text>

      {/* The server refused the photo for good: say why, without offering to try again */}
      {refusal && (
        <View className="mb-2 bg-orange-900/15 rounded-lg p-3 flex-row items-start">
          <Ionicons name="information-circle" size={16} color="#F97316" style={{ marginTop: 1 }} />
          <Text variant="bodySmall" color="inverse" className="ml-2 flex-1">
            {refusal === 'step_changed'
              ? t('trip.delivery_photo_step_changed', {
                  defaultValue: 'El viaje cambió de paso y esta foto ya no hace falta.',
                })
              : t('trip.delivery_photo_not_yours', { defaultValue: 'Este viaje ya no está asignado a ti.' })}
          </Text>
        </View>
      )}

      {/* OTP step (delivery only) */}
      {requiresOtp && !otpValidated && !refusal && (
        <View className="mb-4 bg-orange-900/15 rounded-lg p-3">
          <View className="flex-row items-center mb-2">
            <Ionicons name="keypad" size={16} color="#F97316" />
            <Text variant="bodySmall" color="inverse" className="ml-2 font-semibold">
              {t('trip.otp_request_title', { defaultValue: 'Pide el código al destinatario' })}
            </Text>
          </View>
          <Text variant="caption" color="secondary" className="mb-3 opacity-80" style={{ color: midnightEmber.map.text.secondary }}>
            {t('trip.otp_request_desc', { defaultValue: 'El cliente le compartió un código de 4 dígitos al destinatario. Pídeselo para confirmar la entrega.' })}
          </Text>
          <Input
            variant="dark"
            placeholder="0000"
            value={otp}
            onChangeText={(text) => {
              const digits = text.replace(/\D/g, '').slice(0, 4);
              setOtp(digits);
              if (otpError) setOtpError(null);
            }}
            keyboardType="number-pad"
            maxLength={4}
            error={otpError ?? undefined}
            className="mb-2"
            accessibilityLabel={t('trip.otp_input_a11y', { defaultValue: 'OTP de 4 dígitos' })}
          />
          <Button
            title={
              otpLocked
                ? t('trip.otp_retry_in', { defaultValue: 'Reintenta en {{time}}', time: lockLabel })
                : validatingOtp
                  ? t('trip.validating_otp', { defaultValue: 'Validando...' })
                  : t('trip.validate_otp', { defaultValue: 'Validar código' })
            }
            size="lg"
            fullWidth
            onPress={validateOtp}
            loading={validatingOtp}
            forceDark
            disabled={validatingOtp || otpLocked || otp.length !== 4}
            disabledReason={otpLocked
              ? t('trip.otp_wait_to_retry')
              : otp.length !== 4 ? t('trip.otp_must_be_4_digits') : ''}
          />
        </View>
      )}

      {/* Photo controls — gated on OTP for delivery phase */}
      {canShowPhotoControls && (
        <>
          {otpValidated && isDelivery && (
            <View className="flex-row items-center justify-center mb-2 bg-green-900/15 rounded-lg p-2">
              <Ionicons name="checkmark-circle" size={14} color="#22C55E" />
              <Text variant="caption" color="inverse" className="ml-2 opacity-90">
                {t('trip.otp_validated', { defaultValue: 'Código verificado' })}
              </Text>
            </View>
          )}

          {photoUri ? (
            <View className="items-center mb-4">
              <Image
                source={{ uri: photoUri }}
                style={{ width: 240, height: 240, borderRadius: 12 }}
                resizeMode="cover"
                accessibilityLabel={
                  phase === 'pickup'
                    ? t('trip.pickup_photo_preview', { defaultValue: 'Vista previa de la foto de recogida' })
                    : t('trip.delivery_photo_preview', { defaultValue: 'Vista previa de la foto de entrega' })
                }
              />
              <Button
                title={t('trip.retake_photo', { defaultValue: 'Repetir foto' })}
                variant="outline"
                size="sm"
                forceDark
                onPress={takePhoto}
                className="mt-2"
              />
            </View>
          ) : (
            <Button
              title={t('trip.take_delivery_photo', { defaultValue: 'Tomar foto' })}
              size="lg"
              fullWidth
              onPress={takePhoto}
              className="mb-2"
            />
          )}

          {canConfirm && (
            <Button
              title={
                uploading
                  ? t('trip.uploading', { defaultValue: 'Subiendo...' })
                  : phase === 'pickup'
                    ? t('trip.confirm_pickup_photo', { defaultValue: 'Confirmar foto' })
                    : t('trip.confirm_delivery', { defaultValue: 'Confirmar entrega' })
              }
              size="lg"
              fullWidth
              onPress={uploadAndConfirm}
              loading={uploading}
              disabled={uploading}
              style={{ backgroundColor: '#22C55E' }}
            />
          )}
        </>
      )}
    </Card>
  );
}
