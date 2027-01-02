import React, { useState, useCallback } from 'react';
import { Keyboard, Pressable, View, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTranslation } from '@tricigo/i18n';
import { BottomSheet } from '@tricigo/ui/BottomSheet';
import { Text } from '@tricigo/ui/Text';
import { colors, cubanDark, midnightEmberScreen } from '@tricigo/theme';
import { usePhoneScheme } from '@/stores/theme.store';
import { useCoverHome } from '@/stores/homeCover.store';

const LANGUAGES = [
  { code: 'es', label: 'ES' },
  { code: 'en', label: 'EN' },
  { code: 'pt', label: 'PT' },
] as const;

interface LanguageSwitcherProps {
  /** 'pill' = login, 'compact' = onboarding header, 'round' = over the map, next to the bell */
  variant?: 'pill' | 'compact' | 'round';
}

export function LanguageSwitcher({ variant = 'compact' }: LanguageSwitcherProps) {
  const { i18n, t } = useTranslation('driver');
  const [showPicker, setShowPicker] = useState(false);
  // The app keeps NativeWind light for its fixed white screens (TG-358).
  // The picker is a separate modal, so change its surface and ink together.
  const dark = usePhoneScheme() === 'dark';
  const ink = dark ? cubanDark.ink.primary : midnightEmberScreen.text.primary;
  const currentLang = i18n.language || 'es';
  // Over the home it hides "Quedarme aquí": the auto-navigation does not count under it (TG-110).
  useCoverHome('language', showPicker);

  const handleChange = useCallback(
    (code: string) => {
      i18n.changeLanguage(code);
      AsyncStorage.setItem('tricigo_language', code);
      setShowPicker(false);
    },
    [i18n],
  );

  const isPill = variant !== 'compact';
  const isRound = variant === 'round';

  return (
    <View>
      <Pressable
        onPress={() => {
          Keyboard.dismiss();
          setShowPicker(true);
        }}
        style={[s.trigger, isPill ? s.triggerPill : s.triggerCompact, isRound && s.triggerRound]}
        accessibilityRole="button"
        accessibilityLabel={`${t('onboarding.language')}, ${currentLang.toUpperCase()}`}
        accessibilityState={{ expanded: showPicker }}
      >
        <Ionicons name="globe-outline" size={isPill ? 15 : 14} color={colors.brand.orange} />
        <Text
          variant="caption"
          maxFontSizeMultiplier={isRound ? 1.2 : undefined}
          style={[{ color: colors.link.onDark, fontWeight: '700', fontSize: isPill ? 12 : 11 }, isRound && s.roundText]}
        >
          {currentLang.toUpperCase()}
        </Text>
        {!isRound && <Ionicons name="chevron-down" size={12} color="rgba(255,255,255,0.7)" />}
      </Pressable>

      {/* A window of its own. Hanging from the button it was outside the box of its parent, and
          Android gives TalkBack only the part of a view that is inside. */}
      <BottomSheet
        visible={showPicker}
        onClose={() => setShowPicker(false)}
        panelColor={dark ? cubanDark.bg.paper : midnightEmberScreen.bg.surface}
      >
        <Text variant="h4" accessibilityRole="header" className="mb-2" style={{ color: ink }}>{t('onboarding.language')}</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel={t('onboarding.language')}>
          {LANGUAGES.map((lang) => {
            const isActive = currentLang === lang.code;
            const name = t(`onboarding.lang_${lang.code}`, { defaultValue: lang.label });
            return (
              <Pressable
                key={lang.code}
                onPress={() => handleChange(lang.code)}
                accessibilityRole="radio"
                accessibilityLabel={name}
                aria-checked={isActive}
                style={s.option}
              >
                <Text variant="body" style={{ color: ink, flexShrink: 1, fontWeight: isActive ? '700' : '400' }}>
                  {name}
                </Text>
                {isActive && <Ionicons name="checkmark" size={22} color={dark ? colors.link.onDark : colors.link.onLight} />}
              </Pressable>
            );
          })}
        </View>
      </BottomSheet>
    </View>
  );
}

const s = StyleSheet.create({
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  triggerPill: {
    // Almost solid: over the light map the orange on a 70 % black was 2.2:1.
    backgroundColor: 'rgba(10,14,26,0.94)',
    borderRadius: 20,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  // The bell's shape and size. As a pill of 77 it covered the logo at 360 points of width.
  triggerRound: {
    flexDirection: 'column',
    justifyContent: 'center',
    gap: 0,
    width: 44,
    height: 44,
    borderRadius: 22,
    paddingHorizontal: 0,
    paddingVertical: 0,
  },
  roundText: {
    fontSize: 11,
    lineHeight: 13,
  },
  triggerCompact: {
    backgroundColor: cubanDark.bg.elev1,
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  option: {
    minHeight: 52,
    gap: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
