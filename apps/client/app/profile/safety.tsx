import React, { useState, useEffect, useCallback } from 'react';
import { View, Pressable, Linking, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { i18n, useTranslation } from '@tricigo/i18n';
import { colors } from '@tricigo/theme';
import { rideService, trustedContactService, useIncidentHistory } from '@tricigo/api';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { useTokens } from '@/hooks/useTokens';
import { EMERGENCY_RED } from '@/lib/emergencyRed';
import { logger, cubaTimeZone } from '@tricigo/utils';
import { shareRideLink } from '@/lib/sharedTrip';
import { rideShareDeps } from '@/lib/rideShareDeps';
import { rememberRideShareToken } from '@/lib/rideShareToken';
import Toast from 'react-native-toast-message';
import { SkeletonListItem } from '@tricigo/ui/Skeleton';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { useThemeStore } from '@/stores/theme.store';

const SAFETY_TIPS = ['tip_1', 'tip_2', 'tip_3', 'tip_4', 'tip_5'] as const;

export default function SafetyCenterScreen() {
  const { t } = useTranslation('common');
  // The theme of the app, the one `tokens` follows: the phone's can be another.
  const isDark = useThemeStore((s) => s.resolvedScheme) === 'dark';
  const tokens = useTokens();
  const CARD_SHADOW = {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: isDark ? 0.4 : 0.06,
    shadowRadius: 8,
    elevation: 2,
  };
  const user = useAuthStore((s) => s.user);
  const dual = useRideStore((s) => s.guestRidesEnabled || s.trackingRideSlots);
  const activeRidesById = useRideStore((s) => s.activeRidesById);
  const selectedRide = useRideStore((s) => s.activeRide);
  const [shareRideId, setShareRideId] = useState<string | null>(null);
  const shareableRides = Object.values(activeRidesById).filter((ride) => ride.customer_id === user?.id);
  const activeRide = dual ? shareableRides.find((ride) => ride.id === shareRideId) ?? shareableRides[0] : selectedRide;
  // null until the list loads: a failed load must not read as "no contacts".
  const [trustedCount, setTrustedCount] = useState<number | null>(null);
  const history = useIncidentHistory(user?.id);
  const historyError = history.status === 'failed' ? history.error : undefined;
  // Support resolves a report while the screen stays open.
  useRefreshOnFocus(history.refresh);
  const [tipsExpanded, setTipsExpanded] = useState(false);
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    if (history.status !== 'failed') return;
    logger.error('Error loading incidents', { error: String(historyError) });
    Toast.show({ type: 'error', text1: i18n.t('errors.safety_load_failed', { ns: 'common' }) });
  }, [history.status, historyError]);

  // On focus too: the contacts are edited in the next screen of the stack.
  const loadTrustedCount = useCallback(() => {
    if (!user) return;
    trustedContactService.getContacts(user.id).then((contacts) => setTrustedCount(contacts.length)).catch((err) => {
      logger.error('Error loading trusted contacts', { error: String(err) });
      Toast.show({ type: 'error', text1: t('errors.contacts_load_failed', { ns: 'common' }) });
    });
  }, [user, t]);
  useRefreshOnFocus(loadTrustedCount);

  const handleShareTrip = async () => {
    if (!activeRide) return;
    setSharing(true);
    try {
      let token = await rideService.getShareTokenForRide(activeRide.id);
      if (!token) {
        token = await rideService.generateShareToken(activeRide.id);
      }
      // The ride screen shows "Dejar de compartir" only with the token in the store.
      rememberRideShareToken(activeRide.id, token);
      const url = `https://tricigo.com/track/share/${token}`;
      // Stores the mark; the ride screen reads it when it gets the focus back (R2-06).
      await shareRideLink(activeRide.id, { message: t('safety.share_trip_message', { url }) }, rideShareDeps());
    } catch (err: unknown) {
      // Share.share rejects on iOS when the rider cancels: that is not an error.
      const message = err instanceof Error ? err.message : '';
      if (message !== 'User did not share') {
        Toast.show({ type: 'error', text1: t('ride.share_failed', { ns: 'rider' }) });
      }
    } finally {
      setSharing(false);
    }
  };

  const getReportTypeLabel = (type: string) => {
    const key = `safety.report_type_${type}` as const;
    return t(key, { defaultValue: type });
  };

  // The report still open calls; green says it is closed. Orange is for the main button.
  const reportStatusStyle = (status: string) =>
    status === 'resolved' ? { color: isDark ? colors.success.DEFAULT : colors.success.dark }
    : status === 'dismissed' ? { color: tokens.ink.secondary }
    : { color: tokens.ink.primary, fontWeight: '700' as const };

  const getReportStatusLabel = (status: string) => {
    const key = `safety.report_status_${status}` as const;
    return t(key, { defaultValue: status });
  };

  return (
    <Screen scroll bg="cuban" padded>
      <View className="pt-4">
        <ScreenHeader title={t('safety.title')} onBack={() => router.back()} />

        <Text variant="bodySmall" style={{ color: tokens.ink.secondary, marginTop: 8, marginBottom: 16 }}>
          {t('safety.desc')}
        </Text>

        {/* Emergency Services */}
        <View style={{ backgroundColor: tokens.bg.elev1, borderRadius: 16, padding: 16, marginBottom: 12, ...CARD_SHADOW }}>
          <View className="flex-row items-center mb-3">
            <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: EMERGENCY_RED, alignItems: 'center', justifyContent: 'center', marginRight: 12 }}>
              <Ionicons name="warning" size={20} color="#FFFFFF" />
            </View>
            <View className="flex-1">
              <Text variant="body" className="font-semibold" style={{ color: tokens.ink.primary }}>{t('safety.emergency_call')}</Text>
              <Text variant="caption" style={{ color: tokens.ink.secondary }}>{t('safety.emergency_call_desc')}</Text>
            </View>
          </View>
          <View style={{ gap: 8 }}>
            <Button title={t('safety.police_number')} variant="danger" fullWidth onPress={() => Linking.openURL('tel:106')} />
            <Button title={t('safety.ambulance_number')} variant="danger" fullWidth onPress={() => Linking.openURL('tel:104')} />
            <Button title={t('safety.fire_number')} variant="danger" fullWidth onPress={() => Linking.openURL('tel:105')} />
          </View>
        </View>

        {/* Trusted Contacts */}
        <View style={{ backgroundColor: tokens.bg.elev1, borderRadius: 16, padding: 16, marginBottom: 12, ...CARD_SHADOW }}>
          <Pressable
            className="flex-row items-center"
            onPress={() => router.push('/profile/trusted-contacts')}
            accessibilityRole="button"
            accessibilityLabel={t('trusted_contacts.title')}
          >
            <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: '#FF4D001A', alignItems: 'center', justifyContent: 'center', marginRight: 12 }}>
              <Ionicons name="people-outline" size={20} color="#FF4D00" />
            </View>
            <View className="flex-1">
              <Text variant="body" className="font-semibold" style={{ color: tokens.ink.primary }}>{t('trusted_contacts.title')}</Text>
              {trustedCount !== null && (
                <Text variant="caption" style={{ color: tokens.ink.secondary }}>
                  {trustedCount > 0
                    ? t('safety.trusted_contacts_count', { count: trustedCount })
                    : t('trusted_contacts.no_contacts_desc')}
                </Text>
              )}
            </View>
            <Ionicons name="chevron-forward" size={20} color={tokens.ink.subtle} />
          </Pressable>
        </View>

        {/* Share My Trip */}
        <View style={{ backgroundColor: tokens.bg.elev1, borderRadius: 16, padding: 16, marginBottom: 12, ...CARD_SHADOW }}>
          <View className="flex-row items-center mb-2">
            <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: '#3B82F61A', alignItems: 'center', justifyContent: 'center', marginRight: 12 }}>
              <Ionicons name="share-outline" size={20} color="#3B82F6" />
            </View>
            <View className="flex-1">
              <Text variant="body" className="font-semibold" style={{ color: tokens.ink.primary }}>{t('safety.share_trip')}</Text>
              <Text variant="caption" style={{ color: tokens.ink.secondary }}>{t('safety.share_trip_desc')}</Text>
            </View>
          </View>
          {dual && shareableRides.length > 1 && shareableRides.map((ride) => (
            <Button key={ride.id} variant={activeRide?.id === ride.id ? 'primary' : 'outline'}
              disabled={sharing}
              title={t(ride.requester_rides_along === false ? 'guest_ride.guest_ride' : 'guest_ride.own_ride', { ns: 'rider' })}
              onPress={() => setShareRideId(ride.id)} />
          ))}
          {activeRide ? (
            <Button
              title={sharing ? t('safety.share_trip_sharing') : t('safety.share_now')}
              variant="primary"
              size="md"
              fullWidth
              onPress={handleShareTrip}
              loading={sharing}
            />
          ) : (
            <Text variant="caption" style={{ color: tokens.ink.secondary, textAlign: 'center', paddingVertical: 4 }}>
              {t('safety.share_trip_inactive')}
            </Text>
          )}
        </View>

        {/* Report Safety Issue */}
        <View style={{ backgroundColor: tokens.bg.elev1, borderRadius: 16, padding: 16, marginBottom: 12, ...CARD_SHADOW }}>
          <Pressable
            className="flex-row items-center"
            onPress={() => router.push('/profile/help?newTicket=safety')}
          >
            <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: '#F59E0B1A', alignItems: 'center', justifyContent: 'center', marginRight: 12 }}>
              <Ionicons name="flag-outline" size={20} color="#F59E0B" />
            </View>
            <View className="flex-1">
              <Text variant="body" className="font-semibold" style={{ color: tokens.ink.primary }}>{t('safety.report')}</Text>
              <Text variant="caption" style={{ color: tokens.ink.secondary }}>{t('safety.report_desc')}</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={tokens.ink.subtle} />
          </Pressable>
        </View>

        {/* Safety Tips */}
        <View style={{ backgroundColor: tokens.bg.elev1, borderRadius: 16, padding: 16, marginBottom: 12, ...CARD_SHADOW }}>
          <Pressable
            className="flex-row items-center"
            onPress={() => setTipsExpanded(!tipsExpanded)}
          >
            <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: '#22C55E1A', alignItems: 'center', justifyContent: 'center', marginRight: 12 }}>
              <Ionicons name="bulb-outline" size={20} color="#22C55E" />
            </View>
            {/* TG-480: takes what is left and goes down a line, or large text pushes the arrow out of the card. */}
            <Text variant="body" className="font-semibold" style={{ flex: 1, color: tokens.ink.primary }}>{t('safety.tips_title')}</Text>
            <Ionicons
              name={tipsExpanded ? 'chevron-up' : 'chevron-down'}
              size={20}
              color={tokens.ink.subtle}
            />
          </Pressable>
          {tipsExpanded && (
            <View style={{ marginTop: 12, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tokens.line }}>
              {SAFETY_TIPS.map((tipKey, idx) => (
                <View key={tipKey} className="flex-row items-start mb-2">
                  <Text variant="caption" style={{ color: tokens.ink.secondary, marginRight: 8 }}>{idx + 1}.</Text>
                  <Text variant="bodySmall" className="flex-1" style={{ color: tokens.ink.primary }}>{t(`safety.${tipKey}`)}</Text>
                </View>
              ))}
            </View>
          )}
        </View>

        {/* My Safety Reports */}
        <View style={{ backgroundColor: tokens.bg.elev1, borderRadius: 16, padding: 16, marginBottom: 24, ...CARD_SHADOW }}>
          <View className="flex-row items-center mb-3">
            <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: `${tokens.ink.secondary}1A`, alignItems: 'center', justifyContent: 'center', marginRight: 12 }}>
              <Ionicons name="document-text-outline" size={20} color={tokens.ink.secondary} />
            </View>
            <Text variant="body" className="font-semibold" style={{ flex: 1, color: tokens.ink.primary }}>{t('safety.my_reports')}</Text>
          </View>
          {history.status === 'loading' && <SkeletonListItem />}
          {history.status === 'failed' && (
            <View className="gap-2 py-2">
              <Text variant="bodySmall" accessibilityRole="alert" style={{ color: tokens.ink.secondary }}>{t('errors.safety_load_failed')}</Text>
              <Button title={t('retry')} variant="outline" size="sm" onPress={history.retry} />
            </View>
          )}
          {history.status === 'loaded' && (history.rows.length === 0 ? (
            <Text variant="caption" style={{ color: tokens.ink.secondary, textAlign: 'center', paddingVertical: 8 }}>
              {t('safety.no_reports')}
            </Text>
          ) : (
            history.rows.slice(0, 5).map((incident) => (
              <View key={incident.id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tokens.line }}>
                <View className="flex-1">
                  <Text variant="bodySmall" style={{ color: tokens.ink.primary }}>{getReportTypeLabel(incident.type)}</Text>
                  <Text variant="caption" style={{ color: tokens.ink.secondary }}>
                    {new Date(incident.created_at).toLocaleDateString('es-CU', { timeZone: cubaTimeZone(incident.created_at) })}
                  </Text>
                </View>
                <Text variant="caption" style={reportStatusStyle(incident.status)}>
                  {getReportStatusLabel(incident.status)}
                </Text>
              </View>
            ))
          ))}
        </View>
      </View>
    </Screen>
  );
}
