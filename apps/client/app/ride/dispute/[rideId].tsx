import React, { useRef, useState } from 'react';
import { View, TextInput, Pressable, Alert, ScrollView } from 'react-native';
import { Image } from 'expo-image';
import { useLocalSearchParams, router } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { Card } from '@tricigo/ui/Card';
import { Button } from '@tricigo/ui/Button';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { useTranslation } from '@tricigo/i18n';
import { disputeService, DISPUTE_DESCRIPTION_MIN, DISPUTE_DESCRIPTION_MAX } from '@tricigo/api';
import { getErrorMessage, isUnreadablePickedPhoto } from '@tricigo/utils';
import { compressImage } from '@/lib/compressImage';
import { uploadDisputeEvidence } from '@/lib/disputeEvidence';
import { useFeatureFlag } from '@tricigo/api/hooks/useFeatureFlag';
import { useAuth } from '@/lib/useAuth';
import { colors, cubanDark, darkColors } from '@tricigo/theme';
import { useThemeStore } from '@/stores/theme.store';
import { useTokens } from '@/hooks/useTokens';
import { Ionicons } from '@expo/vector-icons';
import type { DisputeReason } from '@tricigo/types';

const REASONS: DisputeReason[] = [
  'wrong_fare',
  'wrong_route',
  'driver_behavior',
  'vehicle_condition',
  'safety_issue',
  'unauthorized_charge',
  'service_not_rendered',
  'excessive_wait',
  'lost_item',
  'other',
];

const MAX_EVIDENCE_PHOTOS = 4;

const EVIDENCE_PHOTO = 80;
/** The photo and the room its button takes over the top and the right side. */
const EVIDENCE_TILE = { width: EVIDENCE_PHOTO + 12, height: EVIDENCE_PHOTO + 12, paddingTop: 12, paddingRight: 12 } as const;
/** 44 dp to touch; the circle drawn in its centre is over the corner of the photo. */
const EVIDENCE_REMOVE = { position: 'absolute', top: 0, right: 0, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' } as const;

export default function DisputeFormScreen() {
  const { rideId } = useLocalSearchParams<{ rideId: string }>();
  const { t } = useTranslation('rider');
  const { userId } = useAuth();
  const disputesEnabled = useFeatureFlag('formal_disputes_enabled');
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const isDark = resolvedScheme === 'dark';
  const tokens = useTokens();

  const [reason, setReason] = useState<DisputeReason | null>(null);
  const [description, setDescription] = useState('');
  const [evidenceUris, setEvidenceUris] = useState<string[]>([]);
  const sending = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  if (!disputesEnabled) {
    return (
      <Screen bg="cuban" padded>
        <View className="pt-4">
          <ScreenHeader title={t('ride.report_issue')} onBack={() => router.back()} />
          <Text variant="body" color="tertiary">
            {t('common:errors.feature_unavailable', { defaultValue: 'Esta función todavía no está disponible.' })}
          </Text>
          <Button
            title={t('ride.after_ride_support')}
            onPress={() => router.push({ pathname: '/profile/help', params: { newTicket: 'ride_issue', rideId } })}
            className="mt-4"
          />
        </View>
      </Screen>
    );
  }

  const pickImage = async () => {
    if (evidenceUris.length >= MAX_EVIDENCE_PHOTOS) return;

    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert(
        t('dispute.permission_title', { defaultValue: 'Permiso requerido' }),
        t('dispute.permission_gallery', { defaultValue: 'Necesitamos acceso a tu galería para adjuntar evidencia.' }),
      );
      return;
    }

    // The picker can reject (on iPhone, a photo in iCloud the phone cannot download:
    // Sentry TRICIGO-MOBILE-14). The button runs this without awaiting it, so an uncaught
    // rejection would close the picker and show nothing.
    let result: ImagePicker.ImagePickerResult;
    try {
      result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsMultipleSelection: true,
        selectionLimit: MAX_EVIDENCE_PHOTOS - evidenceUris.length,
        quality: 0.7,
      });
    } catch (err) {
      Alert.alert(
        t('common:errors.generic_title', { defaultValue: 'Error' }),
        isUnreadablePickedPhoto(err) ? t('common:errors.photo_unreadable') : t('common:errors.photo_picker_failed'),
      );
      return;
    }

    if (!result.canceled && result.assets.length > 0) {
      // PASS #3 UPLOAD-DISPUTE: compress each image before keeping it. Gallery
      // photos are 4–12 MP; uploading several raw over a Cuban 3G link times out
      // and kills the whole submission. ~1600px / q0.7 JPEG → ~150–400 KB each
      // (also normalizes iOS HEIC → JPEG so the upload MIME matches the bytes).
      //
      // Compress SEQUENTIALLY, not with Promise.all: each manipulate decodes the
      // full-res bitmap (48–430 MB for a 12–108 MP photo), so decoding up to 4 at
      // once multiplies the peak and OOM-kills the app on low-RAM Android.
      const compressed: string[] = [];
      for (const a of result.assets) {
        const r = await compressImage(a.uri);
        compressed.push(r.uri);
      }
      setEvidenceUris((prev) => [...prev, ...compressed].slice(0, MAX_EVIDENCE_PHOTOS));
    }
  };

  const removeEvidence = (index: number) => {
    setEvidenceUris((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async () => {
    const text = description.trim();
    if (sending.current || !reason || !text || !rideId || !userId) return;
    if (text.length < DISPUTE_DESCRIPTION_MIN || text.length > DISPUTE_DESCRIPTION_MAX) {
      const message = text.length < DISPUTE_DESCRIPTION_MIN
        ? t('dispute.description_short', { limit: DISPUTE_DESCRIPTION_MIN })
        : t('dispute.description_long', { limit: DISPUTE_DESCRIPTION_MAX });
      Alert.alert(t('common.error'), message);
      return;
    }
    sending.current = true;

    setSubmitting(true);
    try {
      const evidenceUrls = await uploadDisputeEvidence(rideId, userId, evidenceUris);

      await disputeService.createDispute({
        ride_id: rideId,
        opened_by: userId,
        reason,
        description: text,
        evidence_urls: evidenceUrls,
      });
      setSubmitted(true);
    } catch (err: unknown) {
      Alert.alert(t('common.error'), getErrorMessage(err));
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <Screen bg="cuban" padded>
        <View className="pt-4 flex-1 items-center justify-center px-6">
          <View className="w-16 h-16 rounded-full bg-green-100 items-center justify-center mb-4">
            <Text variant="h2">✓</Text>
          </View>
          <Text variant="h3" className="text-center mb-2">{t('dispute.submitted')}</Text>
          <Text variant="body" color="secondary" className="text-center mb-8">
            {t('dispute.submitted_description')}
          </Text>
          <Button
            title={t('ride.done')}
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
    <Screen scroll bg="cuban" padded>
      <View className="pt-4 pb-8">
        <ScreenHeader
          title={t('dispute.title')}
          onBack={() => router.back()}
        />

        {/* Reason picker */}
        <Text variant="label" className="mb-2 mt-4">{t('dispute.reason_label')}</Text>
        <Card variant="outlined" padding="sm" className="mb-4">
          {REASONS.map((r) => (
            <Pressable
              key={r}
              onPress={() => setReason(r)}
              className={`px-4 py-3 flex-row items-center border-b border-neutral-100 dark:border-cuban-dark-border ${
                reason === r ? 'bg-primary-500/10' : ''
              }`}
            >
              <View
                className={`w-5 h-5 rounded-full border-2 mr-3 items-center justify-center ${
                  reason === r ? 'border-primary-500 bg-primary-500' : 'border-neutral-300'
                }`}
              >
                {/* eslint-disable-next-line tricigo/require-dark-variant -- white dot sits on the primary-500 fill of the selected radio in both themes */}
                {reason === r && <View className="w-2 h-2 rounded-full bg-white" />}
              </View>
              <Text variant="body" className={reason === r ? 'font-semibold' : ''}>
                {t(`dispute.reason_${r}`)}
              </Text>
            </Pressable>
          ))}
        </Card>

        {/* Description */}
        <Text variant="label" className="mb-2">{t('dispute.description_label')}</Text>
        <TextInput
          className="border border-neutral-200 dark:border-cuban-dark-border rounded-xl px-4 py-3 text-base min-h-[120px] mb-4"
          placeholder={t('dispute.description_placeholder')}
          placeholderTextColor={isDark ? darkColors.text.secondary : colors.neutral[600]}
          style={isDark ? { color: darkColors.text.primary, backgroundColor: cubanDark.bg.elev1 } : undefined}
          value={description}
          onChangeText={setDescription}
          multiline
          textAlignVertical="top"
        />

        {/* Evidence photos */}
        <Text variant="label" className="mb-2">
          {t('dispute.evidence_label', { defaultValue: 'Evidencia (opcional)' })}
        </Text>
        <Text variant="caption" color="secondary" className="mb-3">
          {t('dispute.evidence_hint', { defaultValue: 'Adjunta capturas o fotos como evidencia (máx. {{max}})', max: MAX_EVIDENCE_PHOTOS })}
        </Text>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" className="mb-6">
          <View className="flex-row">
            {evidenceUris.map((uri, index) => (
              // The list cuts what is outside of it, so the room for the button is inside the tile.
              <View key={uri} testID="evidence-tile" style={EVIDENCE_TILE}>
                <Image
                  source={{ uri }}
                  transition={200}
                  style={{ width: EVIDENCE_PHOTO, height: EVIDENCE_PHOTO, borderRadius: 8 }}
                  contentFit="cover"
                  accessibilityLabel={t('dispute.evidence_photo', { defaultValue: 'Foto de evidencia {{n}}', n: index + 1 })}
                />
                <Pressable
                  onPress={() => removeEvidence(index)}
                  style={EVIDENCE_REMOVE}
                  accessibilityRole="button"
                  accessibilityLabel={`${t('common.delete', { defaultValue: 'Eliminar' })}: ${t('dispute.evidence_photo', { defaultValue: 'Foto de evidencia {{n}}', n: index + 1 })}`}
                >
                  <View style={{ width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: tokens.bg.paper, backgroundColor: tokens.ink.primary, alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name="close" size={16} color={tokens.bg.paper} />
                  </View>
                </Pressable>
              </View>
            ))}

            {evidenceUris.length < MAX_EVIDENCE_PHOTOS && (
              <Pressable
                onPress={pickImage}
                style={{ width: EVIDENCE_PHOTO, height: EVIDENCE_PHOTO, marginTop: evidenceUris.length > 0 ? EVIDENCE_TILE.paddingTop : 0 }}
                className="rounded-lg border-2 border-dashed border-neutral-300 dark:border-cuban-dark-border items-center justify-center bg-neutral-50 dark:bg-cuban-dark-elev1"
                accessibilityRole="button"
                accessibilityLabel={t('dispute.add_photo', { defaultValue: 'Agregar foto' })}
              >
                <Ionicons name="camera-outline" size={24} color={isDark ? darkColors.text.secondary : colors.neutral[400]} />
                <Text variant="caption" color="secondary" className="mt-1 text-[10px]">
                  {t('dispute.add_photo', { defaultValue: 'Agregar foto' })}
                </Text>
              </Pressable>
            )}
          </View>
        </ScrollView>

        {/* Submit */}
        <Button
          title={submitting ? t('dispute.submitting') : t('dispute.submit')}
          variant="primary"
          size="lg"
          fullWidth
          onPress={handleSubmit}
          disabled={!reason || !description.trim() || submitting}
        />
      </View>
    </Screen>
  );
}
