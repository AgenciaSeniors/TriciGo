import React from 'react';
import { View, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { colors } from '@tricigo/theme';
import type { VehicleSportStatus } from '@tricigo/types';

export interface SportMotoFieldProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** The mark the server has for this moto (editing), to say where its review stands. */
  savedStatus?: VehicleSportStatus | null;
  savedReason?: string | null;
  variant: 'light' | 'dark';
}

/**
 * 00856: "Es una moto deportiva". The mark goes to review; meanwhile the moto works as a regular
 * moto, and once approved it gets Moto Deportiva requests besides the moto ones. Only for a moto.
 */
export function SportMotoField({ checked, onChange, savedStatus, savedReason, variant }: SportMotoFieldProps) {
  const { t } = useTranslation('driver');
  const label = t('vehicles.sport_checkbox', { defaultValue: 'Es una moto deportiva' });
  const muted = variant === 'dark' ? '#A3A3A3' : '#737373';
  const textColor = variant === 'dark' ? '#D4D4D4' : '#404040';
  const status = checked ? savedStatus ?? null : null;
  const statusText = status === 'approved'
    ? t('vehicles.sport_status_approved', { defaultValue: 'Aprobada: recibe pedidos de Moto Deportiva además de los de moto.' })
    : status === 'rejected'
      ? savedReason
        ? t('vehicles.sport_status_rejected', { defaultValue: 'No aprobada: {{reason}}. Guarda de nuevo para pedir otra revisión.', reason: savedReason })
        : t('vehicles.sport_status_rejected_no_reason', { defaultValue: 'No aprobada. Guarda de nuevo para pedir otra revisión.' })
      : status === 'pending'
        ? t('vehicles.sport_status_pending', { defaultValue: 'En revisión. Mientras tanto recibe pedidos de moto.' })
        : null;

  return (
    <View style={{ marginBottom: 16 }}>
      <Pressable
        onPress={() => onChange(!checked)}
        accessibilityRole="checkbox"
        accessibilityState={{ checked }}
        accessibilityLabel={label}
        hitSlop={6}
        style={{ flexDirection: 'row', alignItems: 'center' }}
      >
        <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={22} color={checked ? colors.brand.orange : muted} />
        <Text style={{ marginLeft: 8, fontSize: 14, color: textColor, fontWeight: '600' }}>{label}</Text>
      </Pressable>
      <Text style={{ marginTop: 4, marginLeft: 30, fontSize: 12, color: muted }}>
        {t('vehicles.sport_hint', {
          defaultValue: 'La revisamos con la foto. Aprobada, recibes además los pedidos de Moto Deportiva.',
        })}
      </Text>
      {statusText ? (
        <Text testID="sport-status" style={{ marginTop: 4, marginLeft: 30, fontSize: 12, color: textColor }}>{statusText}</Text>
      ) : null}
    </View>
  );
}

/** What a save sends for the mark: asked (an approved one stays approved on the server) or off. */
export function sportPayload(type: string | null | undefined, checked: boolean): { sport_status: 'pending' | null } {
  return { sport_status: type === 'moto' && checked ? 'pending' : null };
}
