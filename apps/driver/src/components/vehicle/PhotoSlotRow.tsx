import React from 'react';
import { View, Pressable, Image } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { colors, midnightEmber } from '@tricigo/theme';
import type { PhotoSlot } from './usePhotoSlots';

/** One photo of a vehicle form: its thumbnail, its label and where it stands. */
export function PhotoSlotRow({
  label,
  icon,
  slot,
  optional = false,
  onPress,
}: {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  slot: PhotoSlot;
  /** The operating license: the vehicle can go to review without it. */
  optional?: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation('driver');
  // Failed and pending uploads keep the local thumbnail so the driver can retry.
  const confirmed = slot.uploaded && !slot.uploading && !slot.error;
  const indicator = slot.error
    ? 'alert-circle'
    : slot.uploading
      ? 'cloud-upload-outline'
      : confirmed
        ? 'checkmark-circle'
        : slot.uri ? 'create-outline' : 'add-circle-outline';
  const color = slot.error
    ? midnightEmber.state.danger
    : confirmed ? midnightEmber.state.success : midnightEmber.screen.text.tertiary;
  const status = slot.uploading
    ? t('trip.uploading')
    : confirmed
      ? t('profile.photo_uploaded', { defaultValue: 'Foto subida' })
      : slot.uri
        ? t('profile.change_photo_label', { defaultValue: 'Cambiar' })
        : optional
          ? t('vehicles.doc_optional', { defaultValue: 'Opcional' })
          : t('profile.photo_required', { defaultValue: 'Foto requerida' });

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityValue={{ text: slot.error || status }}
      accessibilityState={{ busy: slot.uploading }}
      className="flex-row items-center p-3 rounded-xl mb-3"
      style={{ backgroundColor: midnightEmber.screen.bg.sunken }}
    >
      {slot.uri ? (
        <Image source={{ uri: slot.uri }} style={{ width: 48, height: 48, borderRadius: 8, marginRight: 12 }} resizeMode="cover" />
      ) : (
        <View
          className="w-12 h-12 rounded-lg items-center justify-center mr-3"
          style={{ backgroundColor: midnightEmber.screen.line.default }}
        >
          <Ionicons name={icon} size={20} color={midnightEmber.screen.text.tertiary} />
        </View>
      )}
      <View className="flex-1">
        <Text variant="body" style={{ color: midnightEmber.screen.text.primary }}>{label}</Text>
        <Text variant="caption" style={{ color: midnightEmber.screen.text.secondary }}>{status}</Text>
        {slot.error ? (
          <Text variant="caption" style={{ color: colors.error.dark }}>{slot.error}</Text>
        ) : null}
      </View>
      <Ionicons name={indicator} size={24} color={color} />
    </Pressable>
  );
}
