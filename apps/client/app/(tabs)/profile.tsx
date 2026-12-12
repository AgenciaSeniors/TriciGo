import React, { useState, useCallback } from 'react';
import { View, Pressable, ScrollView, RefreshControl, StyleSheet, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { Card } from '@tricigo/ui/Card';
import { Avatar } from '@tricigo/ui/Avatar';
import { MenuRow } from '@tricigo/ui/MenuRow';
import { useTranslation } from '@tricigo/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { removePushTokenBeforeLogout, restorePushRegistrationAfterLogoutFailure } from '@/hooks/useNotifications';
import { authService, useFeatureFlag } from '@tricigo/api';
import { realEmail, triggerHaptic } from '@tricigo/utils';
import Toast from 'react-native-toast-message';
import { useEmailConfirmation } from '@/hooks/useEmailConfirmation';
import { EmailConfirmRow } from '@/components/EmailConfirmRow';
import { router } from 'expo-router';
import type { UserLevel } from '@tricigo/types';
import { StatusBadge } from '@tricigo/ui/StatusBadge';
import { SkeletonCard } from '@tricigo/ui/Skeleton';
import { AnimatedCard } from '@tricigo/ui/AnimatedCard';
import { Platform } from 'react-native';
import { colors, type ThemeMode } from '@tricigo/theme';
import { useThemeStore, setThemeMode } from '@/stores/theme.store';
import { useTokens } from '@/hooks/useTokens';
import { ProfileSection } from '@/components/profile/ProfileSection';
import { ProfileRow } from '@/components/profile/ProfileRow';
import { LinearGradient } from 'expo-linear-gradient';

// Loyalty tier badge styling per level (bronce -> diamante). Color is paired with
// an icon so the tier is never conveyed by color alone (a11y). Kept intentionally
// light; richer visuals (progress to next tier) can be layered later.
const TIER_BADGE: Record<
  UserLevel,
  { variant: React.ComponentProps<typeof StatusBadge>['variant']; icon: React.ComponentProps<typeof Ionicons>['name'] }
> = {
  bronce: { variant: 'warning', icon: 'medal-outline' },
  plata: { variant: 'neutral', icon: 'medal-outline' },
  oro: { variant: 'warning', icon: 'medal' },
  platino: { variant: 'info', icon: 'trophy' },
  diamante: { variant: 'success', icon: 'diamond' },
};

// Appearance options. `system` follows the phone (Appearance), and is listed
// first: it is the one a rider who changed it by mistake wants back.
const THEME_OPTIONS: { mode: ThemeMode; labelKey: string; defaultLabel: string }[] = [
  { mode: 'system', labelKey: 'profile.theme_auto', defaultLabel: 'Automático' },
  { mode: 'light', labelKey: 'profile.theme_light', defaultLabel: 'Claro' },
  { mode: 'dark', labelKey: 'profile.theme_dark', defaultLabel: 'Oscuro' },
];

// Web profile: uses real user data from auth store
function WebProfileScreen() {
  const { t } = useTranslation('common');
  const user = useAuthStore((s) => s.user);
  const reset = useAuthStore((s) => s.reset);
  const [loggingOut, setLoggingOut] = useState(false);

  const doLogout = async () => {
    setLoggingOut(true);
    try {
      await removePushTokenBeforeLogout(useAuthStore.getState().user?.id);
      await authService.signOut();
      await AsyncStorage.multiRemove([
        '@tricigo/sms_enabled',
        '@tricigo/notification_pref_ride_updates', '@tricigo/notification_pref_promotions',
        '@tricigo/notification_pref_chat', '@tricigo/notification_pref_payment',
        '@tricigo/notification_permission_shown', '@tricigo/recent_addresses',
        '@tricigo/prediction_cache',
      ]).catch(() => {});
      reset();
    } catch {
      restorePushRegistrationAfterLogoutFailure(useAuthStore.getState().user?.id);
      setLoggingOut(false);
    }
  };

  // Ask first, like the driver app (TG-74). RN's Alert is a no-op on web.
  const handleLogout = () => {
    const ok = typeof window !== 'undefined' && typeof window.confirm === 'function'
      ? window.confirm(t('profile.logout_confirm_msg', { defaultValue: '¿Seguro que quieres cerrar sesión?' }))
      : true;
    if (ok) void doLogout();
  };

  const menuSections = [
    {
      title: t('profile.section_account', { defaultValue: 'Cuenta' }),
      items: [
        { icon: 'person-outline' as const, label: t('profile.edit_profile'), href: '/profile/edit', iconBg: 'primary' as const },
        { icon: 'settings-outline' as const, label: t('profile.settings', { defaultValue: 'Configuración' }), href: '/profile/settings', iconBg: 'neutral' as const },
        { icon: 'location-outline' as const, label: t('profile.saved_locations'), href: '/profile/saved-locations', iconBg: 'info' as const },
      ],
    },
    {
      title: t('profile.section_safety', { defaultValue: 'Seguridad' }),
      items: [
        { icon: 'shield-checkmark-outline' as const, label: t('profile.safety', { defaultValue: 'Seguridad' }), href: '/profile/safety', iconBg: 'success' as const },
        { icon: 'people-outline' as const, label: t('profile.trusted_contacts', { defaultValue: 'Contactos de confianza' }), href: '/profile/trusted-contacts', iconBg: 'info' as const },
        { icon: 'phone-portrait-outline' as const, label: t('devices.title', { defaultValue: 'Tus dispositivos' }), href: '/profile/devices', iconBg: 'neutral' as const },
      ],
    },
    {
      title: t('profile.section_business', { defaultValue: 'Negocios' }),
      items: [
        { icon: 'business-outline' as const, label: t('profile.corporate', { defaultValue: 'Corporativo' }), href: '/profile/corporate', iconBg: 'neutral' as const },
      ],
    },
    {
      title: t('profile.section_more', { defaultValue: 'Más' }),
      items: [
        { icon: 'gift-outline' as const, label: t('profile.referral_title'), href: '/profile/referral', iconBg: 'warning' as const },
        { icon: 'chatbubble-outline' as const, label: t('profile.support', { defaultValue: 'Soporte' }), href: '/support', iconBg: 'primary' as const },
        { icon: 'help-circle-outline' as const, label: t('profile.help'), href: '/profile/help', iconBg: 'neutral' as const },
        { icon: 'information-circle-outline' as const, label: t('profile.about'), href: '/profile/about', iconBg: 'neutral' as const },
        { icon: 'newspaper-outline' as const, label: t('profile.blog', { defaultValue: 'Blog' }), href: '/profile/blog', iconBg: 'info' as const },
      ],
    },
  ];

  return (
    <Screen scroll bg="cuban" padded>
      <View className="pt-4">
        <Text variant="h4" className="mb-6">{t('profile.title', { defaultValue: 'Perfil' })}</Text>
        <Card variant="filled" padding="md" className="mb-6 flex-row items-center">
          <View className="mr-4">
            <View style={{
              background: 'linear-gradient(135deg, #FF4D00, #FF8A5C)',
              borderRadius: 32, padding: 3,
            } as any}>
              <View style={{ borderRadius: 29, overflow: 'hidden' }}>
                <Avatar
                  uri={user?.avatar_url}
                  name={user?.full_name ?? 'U'}
                  size={56}
                  onPress={() => router.push('/profile/edit')}
                  showEditBadge
                />
              </View>
            </View>
          </View>
          <View className="flex-1">
            <Text variant="h4">{user?.full_name ?? t('no_name', { defaultValue: 'Sin nombre' })}</Text>
            <Text variant="caption" color="secondary">{realEmail(user?.email) ?? user?.phone ?? ''}</Text>
          </View>
        </Card>

        {menuSections.map((section) => (
          <View key={section.title}>
            <Text variant="captionMono" color="tertiary" className="mt-5 mb-2">
              {section.title}
            </Text>
            {section.items.map((item, i) => (
              <MenuRow
                key={i}
                icon={item.icon}
                label={item.label}
                iconBg={item.iconBg}
                onPress={() => router.push(item.href as string)}
                showBorder={i < section.items.length - 1}
              />
            ))}
          </View>
        ))}

        <View className="mt-8 mb-4">
          <MenuRow
            icon="log-out-outline"
            label={loggingOut ? t('processing') : t('profile.logout', { defaultValue: 'Cerrar sesión' })}
            onPress={handleLogout}
            destructive
            showChevron={false}
            showBorder={false}
            disabled={loggingOut}
          />
        </View>
      </View>
    </Screen>
  );
}

function NativeProfileScreen() {
  const { t } = useTranslation('common');
  const user = useAuthStore((s) => s.user);
  const isLoading = useAuthStore((s) => s.isLoading);
  const reset = useAuthStore((s) => s.reset);
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const themeMode = useThemeStore((s) => s.mode);
  const isDark = resolvedScheme === 'dark';
  const tokens = useTokens();
  const recurringRidesEnabled = useFeatureFlag('recurring_rides_enabled');
  const setUser = useAuthStore((s) => s.setUser);
  const [loggingOut, setLoggingOut] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // "Confirma tu correo" (00643): shown under the phone while the address is
  // unconfirmed. Not dismissible: since 00635 receipts only reach a proven address.
  const emailConfirm = useEmailConfirmation(user?.id);
  const refreshEmailStatus = emailConfirm.refresh;
  const resendEmailLink = async () => {
    const result = await emailConfirm.resend();
    if (result.status === 'sent') {
      triggerHaptic('success');
      Toast.show({ type: 'success', text1: t('email_notice.sent_short', { defaultValue: 'Enlace enviado' }) });
    } else if (result.status === 'failed') {
      Toast.show({ type: 'error', text1: t(result.errorKey) });
    }
  };

  // Cuban Modern shadows (mirror driver profile).
  const HERO_SHADOW = {
    shadowColor: '#FF4D00',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: isDark ? 0.28 : 0.16,
    shadowRadius: 24,
    elevation: 12,
  };
  const CARD_SHADOW = {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: isDark ? 0.4 : 0.06,
    shadowRadius: 8,
    elevation: 2,
  };
  const GLOW_DANGER = {
    shadowColor: '#EF4444',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.45,
    shadowRadius: 18,
    elevation: 10,
  };
  const tintFor = (bg?: string): string => {
    switch (bg) {
      case 'primary': return '#FF4D00';
      case 'info': return '#3B82F6';
      case 'success': return '#22C55E';
      case 'warning': return '#F59E0B';
      case 'error': return '#EF4444';
      default: return tokens.ink.secondary;
    }
  };

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const freshUser = await authService.getCurrentUser();
      if (freshUser) setUser(freshUser);
    } catch { /* best effort */ }
    refreshEmailStatus();
    setRefreshing(false);
  }, [setUser, refreshEmailStatus]);

  if (isLoading) {
    return (
      <Screen scroll bg="cuban" padded>
        <View className="pt-4">
          <SkeletonCard lines={2} />
          <SkeletonCard lines={3} />
        </View>
      </Screen>
    );
  }

  const doLogout = async () => {
    setLoggingOut(true);
    try {
      await removePushTokenBeforeLogout(useAuthStore.getState().user?.id);
      await authService.signOut();
      // Clear sensitive data from AsyncStorage
      const keysToRemove = [
        '@tricigo/sms_enabled',
        '@tricigo/notification_pref_ride_updates',
        '@tricigo/notification_pref_promotions',
        '@tricigo/notification_pref_chat',
        '@tricigo/notification_pref_payment',
        '@tricigo/notification_permission_shown',
        '@tricigo/recent_addresses',
        '@tricigo/prediction_cache',
      ];
      await AsyncStorage.multiRemove(keysToRemove).catch(() => {});
      reset();
      // Auth guard handles redirect
    } catch {
      restorePushRegistrationAfterLogoutFailure(useAuthStore.getState().user?.id);
      setLoggingOut(false);
    }
  };

  // Ask first, like the driver app (TG-74): the button sits at the end of a
  // long scroll and a stray tap used to end the session on the spot.
  const handleLogout = () => {
    triggerHaptic('warning');
    Alert.alert(
      t('profile.logout_confirm_title', { defaultValue: 'Cerrar sesión' }),
      t('profile.logout_confirm_msg', { defaultValue: '¿Seguro que quieres cerrar sesión?' }),
      [
        { text: t('cancel'), style: 'cancel' },
        { text: t('profile.logout', { defaultValue: 'Cerrar sesión' }), style: 'destructive', onPress: () => { void doLogout(); } },
      ],
    );
  };

  const menuSections = [
    {
      title: t('profile.section_account', { defaultValue: 'Cuenta' }),
      items: [
        { icon: 'person-outline' as const, label: t('profile.edit_profile'), onPress: () => router.push('/profile/edit'), iconBg: 'primary' as const },
        { icon: 'location-outline' as const, label: t('profile.saved_locations'), onPress: () => router.push('/profile/saved-locations'), iconBg: 'info' as const },
      ],
    },
    {
      title: t('profile.section_safety', { defaultValue: 'Seguridad' }),
      items: [
        { icon: 'people-outline' as const, label: t('trusted_contacts.title'), onPress: () => router.push('/profile/trusted-contacts'), iconBg: 'info' as const },
        { icon: 'shield-checkmark-outline' as const, label: t('safety.title'), onPress: () => router.push('/profile/safety'), iconBg: 'success' as const },
        { icon: 'phone-portrait-outline' as const, label: t('devices.title', { defaultValue: 'Tus dispositivos' }), onPress: () => router.push('/profile/devices'), iconBg: 'neutral' as const },
      ],
    },
    {
      title: t('profile.section_activity', { defaultValue: 'Actividad' }),
      items: [
        // PASS2: the recurring-rides screen existed but no menu linked to it
        // (orphan since the feature shipped) — the web hub already lists it.
        // TG-93: only while `recurring_rides_enabled` is on. The screen
        // behind it says "no disponible" when the flag is off, so the entry
        // promised a feature the rider could not use.
        ...(recurringRidesEnabled
          ? [{ icon: 'repeat-outline' as const, label: t('recurring.title', { ns: 'rider', defaultValue: 'Viajes recurrentes' }), onPress: () => router.push('/profile/recurring-rides'), iconBg: 'primary' as const }]
          : []),
        { icon: 'business-outline' as const, label: t('profile.corporate', { defaultValue: 'Corporativo' }), onPress: () => router.push('/profile/corporate'), iconBg: 'neutral' as const },
      ],
    },
    {
      title: t('profile.section_more', { defaultValue: 'Más' }),
      items: [
        { icon: 'settings-outline' as const, label: t('profile.settings', { defaultValue: 'Configuración' }), onPress: () => router.push('/profile/settings'), iconBg: 'neutral' as const },
        { icon: 'gift-outline' as const, label: t('profile.referral_title'), onPress: () => router.push('/profile/referral'), iconBg: 'warning' as const },
        { icon: 'help-circle-outline' as const, label: t('profile.help'), onPress: () => router.push('/profile/help'), iconBg: 'neutral' as const },
        { icon: 'newspaper-outline' as const, label: t('profile.blog', { defaultValue: 'Blog' }), onPress: () => router.push('/profile/blog'), iconBg: 'info' as const },
        { icon: 'information-circle-outline' as const, label: t('profile.about'), onPress: () => router.push('/profile/about'), iconBg: 'neutral' as const },
      ],
    },
  ];

  return (
    <Screen bg="cuban" padded={false}>
      <ScrollView
        contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16 }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.brand.orange}
            colors={[colors.brand.orange]}
          />
        }
      >
        <View
          className="pt-4"
          style={{ backgroundColor: tokens.bg.paper, flex: 1 }}
        >
          <View className="flex-row items-center justify-between mb-4">
            <Text style={{ color: tokens.ink.primary, fontSize: 28, fontWeight: '800', letterSpacing: -0.5 }}>
              {t('profile.title')}
            </Text>
          </View>

          {/* Identity hero — 3-layer (gradient base + orange glow), driver
              parity, no stats row. Avatar keeps its photo + gradient ring. */}
          <AnimatedCard delay={0}>
            <View style={{ borderRadius: 24, marginBottom: 12, ...HERO_SHADOW }}>
              <View style={{ borderRadius: 24, overflow: 'hidden' }}>
                <LinearGradient
                  colors={isDark ? ['#11172A', '#18203A'] : ['#FFFFFF', '#FFFBF5']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={StyleSheet.absoluteFillObject}
                />
                <LinearGradient
                  colors={[tokens.accent.orangeGlow, 'transparent']}
                  start={{ x: 1, y: 0 }}
                  end={{ x: 0.3, y: 0.7 }}
                  style={{ position: 'absolute', top: 0, right: 0, width: 180, height: 180 }}
                  pointerEvents="none"
                />
                <View style={{ padding: 20, flexDirection: 'row', alignItems: 'center' }}>
                  <View style={{ marginRight: 16 }}>
                    <LinearGradient
                      colors={[colors.primary[500], colors.primary[300]]}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 1 }}
                      style={{ borderRadius: 35.5, padding: 2.5 }}
                    >
                      <View style={{ borderRadius: 33, overflow: 'hidden' }}>
                        <Avatar
                          uri={user?.avatar_url}
                          name={user?.full_name ?? 'U'}
                          size={62}
                          onPress={() => router.push('/profile/edit')}
                          showEditBadge
                        />
                      </View>
                    </LinearGradient>
                  </View>
                  <View style={{ flex: 1 }}>
                    {/* Name owns its own line(s): it no longer shares a row with
                        the tier badge, so a long name + a long tier label like
                        "Diamante" can't squeeze it. Wraps to 2 lines before any
                        ellipsis (prefer wrap over truncation). */}
                    <Text
                      style={{ color: tokens.ink.primary, fontFamily: 'Montserrat_700Bold', fontSize: 20, letterSpacing: -0.4 }}
                      numberOfLines={2}
                    >
                      {user?.full_name ?? t('profile.name_missing', { defaultValue: 'Usuario' })}
                    </Text>
                    <Text style={{ color: tokens.ink.secondary, fontSize: 13, marginTop: 3 }}>
                      {user?.phone ?? t('profile.phone_missing_hint', { defaultValue: '+53 5XXXXXXX o 6XXXXXXX' })}
                    </Text>
                    {emailConfirm.status?.status === 'unconfirmed' && emailConfirm.status.email && (
                      <EmailConfirmRow
                        email={emailConfirm.status.email}
                        linkSent={emailConfirm.linkSent}
                        resending={emailConfirm.resending}
                        onResend={resendEmailLink}
                        isDark={isDark}
                      />
                    )}
                    {/* Tier badge sits below (own row, hugs content) — driver parity. */}
                    {user?.level && (
                      <View style={{ alignSelf: 'flex-start', marginTop: 8 }}>
                        <StatusBadge
                          label={t(`profile.level_${user.level}`)}
                          variant={(TIER_BADGE[user.level] ?? TIER_BADGE.bronce).variant}
                          icon={(TIER_BADGE[user.level] ?? TIER_BADGE.bronce).icon}
                        />
                      </View>
                    )}
                  </View>
                  <Pressable
                    onPress={() => router.push('/profile/edit')}
                    style={({ pressed }) => [
                      {
                        width: 40,
                        height: 40,
                        borderRadius: 12,
                        backgroundColor: tokens.bg.elev2,
                        alignItems: 'center',
                        justifyContent: 'center',
                      },
                      pressed && { transform: [{ scale: 0.94 }] },
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={t('profile.edit_profile')}
                  >
                    <Ionicons name="pencil" size={16} color={tokens.ink.secondary} />
                  </Pressable>
                </View>
              </View>
            </View>
          </AnimatedCard>

          {/* Appearance: light, dark or automatic (follows the phone). The old
              switch only offered light or dark, so whoever touched it could
              never get back to following the system. */}
          <AnimatedCard delay={60}>
            <View
              style={{
                backgroundColor: tokens.bg.elev1,
                borderRadius: 16,
                paddingVertical: 12,
                paddingHorizontal: 16,
                marginBottom: 8,
                ...CARD_SHADOW,
              }}
            >
              <View className="flex-row items-center gap-2 mb-2">
                <Ionicons name={isDark ? 'moon' : 'sunny-outline'} size={18} color={tokens.accent.orange} />
                <Text variant="bodySmall" style={{ color: tokens.ink.primary }}>
                  {t('profile.appearance', { defaultValue: 'Apariencia' })}
                </Text>
              </View>
              <View
                accessibilityRole="radiogroup"
                accessibilityLabel={t('profile.appearance', { defaultValue: 'Apariencia' })}
                style={{ flexDirection: 'row', gap: 8 }}
              >
                {THEME_OPTIONS.map((option) => {
                  const selected = themeMode === option.mode;
                  const label = t(option.labelKey, { defaultValue: option.defaultLabel });
                  return (
                    <Pressable
                      key={option.mode}
                      onPress={() => {
                        if (!selected) setThemeMode(option.mode);
                      }}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: selected }}
                      aria-checked={selected}
                      accessibilityLabel={label}
                      style={{
                        flex: 1,
                        minHeight: 40,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: 10,
                        borderWidth: 1,
                        borderColor: selected ? tokens.accent.orange : tokens.line,
                        backgroundColor: selected ? tokens.bg.elev2 : 'transparent',
                      }}
                    >
                      <Text
                        variant="bodySmall"
                        style={{ color: selected ? tokens.accent.orange : tokens.ink.secondary, fontWeight: selected ? '600' : '400' }}
                      >
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </AnimatedCard>

          {/* Menu sections — Cuban cards with tinted icon-box rows. */}
          {menuSections.map((section) => (
            <ProfileSection key={section.title} title={section.title}>
              {section.items.map((item, idx) => (
                <ProfileRow
                  key={item.label}
                  icon={item.icon}
                  tint={tintFor(item.iconBg)}
                  label={item.label}
                  onPress={item.onPress}
                  isLast={idx === section.items.length - 1}
                />
              ))}
            </ProfileSection>
          ))}

          {/* Logout — red gradient glow CTA (driver parity). */}
          <View style={{ marginTop: 8, marginBottom: 24, ...GLOW_DANGER }}>
            <Pressable
              onPress={handleLogout}
              disabled={loggingOut}
              accessibilityRole="button"
              accessibilityLabel={t('auth.logout')}
              style={({ pressed }) => [
                { borderRadius: 20, overflow: 'hidden', opacity: loggingOut ? 0.7 : 1 },
                pressed && { transform: [{ scale: 0.97 }], opacity: 0.95 },
              ]}
            >
              <LinearGradient
                colors={['#EF4444', '#F87171']}
                start={{ x: 0, y: 0.5 }}
                end={{ x: 1, y: 0.5 }}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingVertical: 16,
                  paddingHorizontal: 24,
                  minHeight: 56,
                }}
              >
                <Ionicons name="log-out-outline" size={22} color="#FFFFFF" />
                <Text style={{ color: '#FFFFFF', fontFamily: 'Montserrat_700Bold', fontSize: 16, marginLeft: 10, letterSpacing: 0.3 }}>
                  {loggingOut ? t('auth.logging_out') : t('auth.logout')}
                </Text>
              </LinearGradient>
            </Pressable>
          </View>
        </View>
      </ScrollView>
    </Screen>
  );
}

export default function ProfileScreen() {
  if (Platform.OS === 'web') return <WebProfileScreen />;
  return <NativeProfileScreen />;
}
