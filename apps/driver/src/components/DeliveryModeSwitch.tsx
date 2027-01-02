import React from 'react';
import { Pressable, View } from 'react-native';
import { PlainText as RNText } from '@tricigo/ui/PlainText';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '@tricigo/theme';
import { triggerSelection } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import type { DeliveryMode } from '@/hooks/useDeliveryMode';

/** The part of cubanLight / cubanDark it uses. */
interface Palette {
  bg: { elev1: string };
  ink: { primary: string; secondary: string };
}

interface DeliveryModeSwitchProps {
  mode: DeliveryMode;
  saving: boolean;
  palette: Palette;
  onChange: (deliveriesOnly: boolean) => void;
  /** Where cargo is turned on, for a driver who only gets rides. */
  onOpenCargoSettings: () => void;
}

/** "Viajes y mensajería" / "Solo mensajería" (TG-4). It shows what the server has, never the tap. */
export function DeliveryModeSwitch({ mode, saving, palette, onChange, onOpenCargoSettings }: DeliveryModeSwitchProps) {
  const { t } = useTranslation('driver');

  if (mode === 'rides') {
    return (
      <Pressable onPress={onOpenCargoSettings} accessibilityRole="button" style={{ marginBottom: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Ionicons name="cube-outline" size={18} color={palette.ink.secondary} />
          <RNText style={{ flex: 1, marginLeft: 8, fontSize: 13, color: palette.ink.secondary }}>
            {t('home.delivery_mode_rides_only')}
          </RNText>
          <Ionicons name="chevron-forward" size={16} color={palette.ink.secondary} />
        </View>
      </Pressable>
    );
  }

  const deliveriesOnly = mode !== 'both';
  const options = [
    { on: false, label: t('home.delivery_mode_both') },
    { on: true, label: t('home.delivery_mode_only') },
  ];

  return (
    <View style={{ marginBottom: 16 }}>
      {mode !== 'bicycle' && (
        <View
          accessibilityRole="radiogroup"
          style={{ flexDirection: 'row', padding: 4, borderRadius: 14, backgroundColor: palette.bg.elev1, opacity: saving ? 0.6 : 1 }}
        >
          {options.map(({ on, label }) => {
            const selected = on === deliveriesOnly;
            return (
              <Pressable
                key={label}
                onPress={() => {
                  if (selected) return;
                  triggerSelection();
                  onChange(on);
                }}
                disabled={saving}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected, disabled: saving }}
                accessibilityLabel={label}
                style={{ flex: 1 }}
              >
                <View
                  style={{
                    minHeight: 44,
                    alignItems: 'center',
                    justifyContent: 'center',
                    paddingHorizontal: 6,
                    borderRadius: 10,
                    borderWidth: 1.5,
                    borderColor: selected ? colors.brand.orange : 'transparent',
                  }}
                >
                  <RNText
                    style={{
                      fontSize: 13,
                      textAlign: 'center',
                      fontFamily: selected ? 'Inter_700Bold' : undefined,
                      color: selected ? palette.ink.primary : palette.ink.secondary,
                    }}
                  >
                    {label}
                  </RNText>
                </View>
              </Pressable>
            );
          })}
        </View>
      )}
      {deliveriesOnly && (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginTop: 8 }}>
          <Ionicons name="cube" size={15} color={colors.brand.orange} />
          <RNText style={{ marginLeft: 6, fontSize: 13, color: palette.ink.secondary }}>
            {t('home.delivery_mode_active')}
          </RNText>
        </View>
      )}
    </View>
  );
}
