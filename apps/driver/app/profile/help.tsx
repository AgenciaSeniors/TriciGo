import Constants from 'expo-constants';
import React, { useState, useCallback, useEffect } from 'react';
import { View, Pressable, FlatList, Alert, TextInput, Linking } from 'react-native';
import { usePageScheme } from '@/hooks/usePageScheme';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { Card } from '@tricigo/ui/Card';
import { Button } from '@tricigo/ui/Button';
import { BottomSheet } from '@tricigo/ui/BottomSheet';
import { ErrorState } from '@tricigo/ui/ErrorState';
import { ProfileScreenHeader } from '@tricigo/ui/ProfileScreenHeader';
import { useTranslation } from '@tricigo/i18n';
import { colors, midnightEmber, cubanLight, cubanDark, SCREEN_GUTTER } from '@tricigo/theme';
import { driverService, supportService, useSupportPhones, onQueuedWorkSent, sendTicketOrQueue } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { useSupportPhone } from '@/hooks/useSupportPhone';
import type { Ride, SupportTicket, TicketCategory } from '@tricigo/types';
import { ticketAsksForRide, ticketRideLabel, TICKET_RIDE_CHOICES } from '@tricigo/utils/supportTicketForm';
import { cubaTimeZone, formatPhoneForDisplay, orderSupportPhones, readErrorKey, supportWhatsAppUrl } from '@tricigo/utils';

// The WhatsApp numbers: the operator on shift (useSupportPhone, 00683) first, then the ones
// set in platform_config (useSupportPhones, 00682). The onboarding screen opens the first one.
const SUPPORT_EMAIL = 'soporte@tricigo.com';

/** A contact row: 44 points in a plain style. From a style function, iOS dropped them (19 points tall). */
const CONTACT_TOUCH = { minHeight: 44, justifyContent: 'center' } as const;

const FAQ_KEYS = ['faq_q1', 'faq_q2', 'faq_q3'] as const;

const CATEGORY_KEYS: { value: TicketCategory; key: string }[] = [
  { value: 'ride_issue', key: 'profile.help_category_ride_issue' },
  { value: 'payment_issue', key: 'profile.help_category_payment_issue' },
  { value: 'passenger_complaint', key: 'profile.help_category_passenger_complaint' },
  { value: 'account_issue', key: 'profile.help_category_account_issue' },
  { value: 'app_bug', key: 'profile.help_category_app_bug' },
  { value: 'other', key: 'profile.help_category_other' },
];

const STATUS_COLORS: Record<string, { bg: string; text: string; key: string }> = {
  open: { bg: `${midnightEmber.state.warning}1F`, text: midnightEmber.state.warning, key: 'profile.help_status_open' },
  in_progress: { bg: `${midnightEmber.state.info}1F`, text: midnightEmber.state.info, key: 'profile.help_status_in_progress' },
  waiting_user: { bg: `${midnightEmber.accent[500]}1F`, text: midnightEmber.accent[600], key: 'profile.help_status_waiting_response' },
  resolved: { bg: `${midnightEmber.state.success}1F`, text: midnightEmber.state.success, key: 'profile.help_status_resolved' },
  closed: { bg: midnightEmber.screen.bg.sunken, text: midnightEmber.screen.text.secondary, key: 'profile.help_status_closed' },
};

export default function DriverHelpScreen() {
  const insets = useSafeAreaInsets();
  const { t, i18n } = useTranslation('common');
  const colorScheme = usePageScheme();
  const isDark = colorScheme === 'dark';
  const palette = isDark ? cubanDark : cubanLight;
  const userId = useAuthStore((s) => s.user?.id);
  const { phone: contactPhone } = useSupportPhone();
  const configPhones = useSupportPhones();
  const supportPhones = orderSupportPhones(contactPhone, configPhones);
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);

  // Tickets state
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loadingTickets, setLoadingTickets] = useState(false);
  // The key of why the list could not be read. The rest of Help stays: a ticket can be written
  // without a connection (TG-334).
  const [readError, setReadError] = useState<string | null>(null);

  // Create ticket state
  const [sheetVisible, setSheetVisible] = useState(false);
  const [category, setCategory] = useState<TicketCategory>('ride_issue');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // The trip the problem is about (TG-94): the last trips, offered for ride, payment and complaint
  // tickets. Optional; loaded when the form opens.
  const driverProfileId = useDriverStore((s) => s.profile?.id);
  const [recentRides, setRecentRides] = useState<Ride[]>([]);
  const [rideId, setRideId] = useState<string | null>(null);

  const fetchTickets = useCallback(async () => {
    if (!userId) return;
    setLoadingTickets(true);
    try {
      const data = await supportService.getUserTickets(userId);
      setTickets(data);
      setReadError(null);
    } catch (err) {
      setReadError(readErrorKey(err, 'driver/help tickets'));
    } finally {
      setLoadingTickets(false);
    }
  }, [userId]);

  // Again on every return to the screen and to the app: support changes a ticket's status from
  // the panel, and a list loaded once kept saying "Abierto" (TG-94).
  useRefreshOnFocus(fetchTickets);
  // One that waited for a connection shows up when it goes out (TG-334).
  useEffect(() => onQueuedWorkSent('support.createTicket', fetchTickets), [fetchTickets]);

  useEffect(() => {
    if (!sheetVisible || !driverProfileId) return;
    let cancelled = false;
    setRideId(null);
    driverService
      .getTripHistory(driverProfileId, 0, TICKET_RIDE_CHOICES)
      .then((rides) => {
        if (!cancelled) setRecentRides(rides);
      })
      .catch((err) => {
        console.warn('[Help] Failed to load recent trips:', err);
        if (!cancelled) setRecentRides([]);
      });
    return () => {
      cancelled = true;
    };
  }, [sheetVisible, driverProfileId]);

  const handleCreateTicket = () => {
    setCategory('ride_issue');
    setSubject('');
    setDescription('');
    setSheetVisible(true);
  };

  const submitTicket = async () => {
    if (!userId || !subject.trim()) return;
    setSubmitting(true);
    try {
      const delivery = await sendTicketOrQueue({
        user_id: userId,
        ride_id: ticketAsksForRide(category) ? rideId ?? undefined : undefined,
        category,
        subject: subject.trim(),
        description: description.trim() || undefined,
      });
      setSheetVisible(false);
      if (delivery === 'sent') {
        Alert.alert(t('profile.help_title'), t('profile.help_ticket_created'));
        fetchTickets();
      } else {
        Alert.alert(t('offline_banner.ticket_queued'), t('offline_banner.queued_note'));
      }
    } catch (err) {
      console.warn('[Help] Failed to create ticket:', err);
      Alert.alert(t('error'), t('profile.help_ticket_error'));
    } finally {
      setSubmitting(false);
    }
  };

  const renderTicket = ({ item }: { item: SupportTicket }) => {
    const status = STATUS_COLORS[item.status] ?? { bg: `${midnightEmber.state.warning}1F`, text: midnightEmber.state.warning, key: 'profile.help_status_open' };
    return (
      <Pressable onPress={() => router.push(`/profile/ticket-detail?ticketId=${item.id}`)}>
        <Card variant="outlined" padding="md" className="mb-2">
          <View className="flex-row items-start justify-between">
            <View className="flex-1 mr-2">
              <Text variant="body" color="primary" className="font-semibold" numberOfLines={1}>
                {item.subject}
              </Text>
              <Text variant="caption" color="primary" className="mt-0.5 opacity-50">
                {new Date(item.created_at).toLocaleDateString('es-CU', {
                  day: 'numeric',
                  month: 'short',
                  timeZone: cubaTimeZone(item.created_at),
                })}
              </Text>
            </View>
            <View className="px-2 py-0.5 rounded-full" style={{ backgroundColor: status.bg }}>
              <Text className="text-xs font-medium" style={{ color: status.text }}>
                {t(status.key)}
              </Text>
            </View>
          </View>
        </Card>
      </Pressable>
    );
  };

  return (
    <Screen bg="cuban" statusBarStyle={isDark ? 'light-content' : 'dark-content'} padded={false} edges={SCREEN_EDGES_NO_BOTTOM}>
      <View style={{ flex: 1, backgroundColor: palette.bg.paper, paddingHorizontal: SCREEN_GUTTER }}>
      <View className="pt-4 flex-1">
        <ProfileScreenHeader
          title={t('profile.help_title')}
          onBack={() => router.back()}
        />

        <FlatList
          contentContainerStyle={{ paddingBottom: insets.bottom }}
          data={tickets}
          keyExtractor={(item) => item.id}
          renderItem={renderTicket}
          ListHeaderComponent={
            <View>
              {/* FAQ Section */}
              {FAQ_KEYS.map((key, idx) => {
                const answerKey = key.replace('_q', '_a') as `faq_a${1 | 2 | 3}`;
                const isExpanded = expandedIdx === idx;
                return (
                  // The card follows the theme like its text. It is not one element for a screen
                  // reader: the question is a button that says if it is open, and then the answer.
                  <Card key={key} variant="outlined" padding="md" className="mb-3">
                    <Pressable
                      onPress={() => setExpandedIdx(isExpanded ? null : idx)}
                      accessibilityRole="button"
                      accessibilityState={{ expanded: isExpanded }}
                      className="flex-row items-center justify-between"
                      style={{ minHeight: 44 }}
                    >
                      <Text variant="body" color="primary" className="flex-1 mr-2">
                        {t(`profile.${key}`)}
                      </Text>
                      <Ionicons
                        name={isExpanded ? 'chevron-up' : 'chevron-down'}
                        size={20}
                        color={palette.ink.secondary}
                      />
                    </Pressable>
                    {isExpanded && (
                      <Text variant="bodySmall" color="primary" className="mt-2 opacity-60">
                        {t(`profile.${answerKey}`)}
                      </Text>
                    )}
                  </Card>
                );
              })}

              {/* Contact info */}
              <Card variant="outlined" padding="md" className="mt-1 mb-6">
                <Text variant="body" color="primary" className="font-semibold mb-2">{t('profile.help_contact')}</Text>
                {/* Both rows were plain <Text>: the contact details were
                    shown but could not be tapped, so reaching support meant
                    copying them by hand. */}
                <Pressable
                  onPress={() => Linking.openURL(`mailto:${SUPPORT_EMAIL}?subject=Soporte%20TriciGo`)}
                  accessibilityRole="link"
                  accessibilityLabel={SUPPORT_EMAIL}
                  style={CONTACT_TOUCH}
                >
                  {({ pressed }) => (
                    <View className="flex-row items-center" style={{ opacity: pressed ? 0.6 : 1 }}>
                      <Ionicons name="mail-outline" size={18} color={midnightEmber.screen.text.tertiary} />
                      <Text variant="bodySmall" color="primary" className="ml-2 opacity-60">{SUPPORT_EMAIL}</Text>
                    </View>
                  )}
                </Pressable>
                {supportPhones.map((phone) => (
                  <Pressable
                    key={phone}
                    onPress={() => Linking.openURL(supportWhatsAppUrl(phone))}
                    accessibilityRole="link"
                    accessibilityLabel={formatPhoneForDisplay(phone)}
                    style={CONTACT_TOUCH}
                  >
                    {({ pressed }) => (
                      <View className="flex-row items-center" style={{ opacity: pressed ? 0.6 : 1 }}>
                        <Ionicons name="logo-whatsapp" size={18} color={midnightEmber.screen.text.tertiary} />
                        <Text variant="bodySmall" color="primary" className="ml-2 opacity-60">{formatPhoneForDisplay(phone)}</Text>
                      </View>
                    )}
                  </Pressable>
                ))}
              </Card>

              {/* Create ticket button */}
              <Button
                title={t('profile.help_create_ticket')}
                variant="primary"
                size="lg"
                fullWidth
                onPress={handleCreateTicket}
                className="mb-6"
              />

              {/* Tickets header */}
              {tickets.length > 0 && (
                <Text variant="h4" color="primary" className="mb-3">{t('profile.help_my_tickets')}</Text>
              )}
            </View>
          }
          ListFooterComponent={
            <Text variant="caption" color="secondary" className="text-center py-4">
              {t('profile.version', { version: Constants.expoConfig?.version ?? '—' })}
            </Text>
          }
          ListEmptyComponent={
            readError ? (
              <ErrorState description={t(readError)} onRetry={fetchTickets} retrying={loadingTickets} />
            ) : !loadingTickets ? (
              <View className="items-center py-6">
                <Text variant="bodySmall" color="primary" className="opacity-50">
                  {t('profile.help_no_tickets')}
                </Text>
              </View>
            ) : null
          }
        />
      </View>

      {/* Create Ticket BottomSheet */}
      <BottomSheet avoidKeyboard visible={sheetVisible} onClose={() => setSheetVisible(false)}>
        <View className="px-4 pb-6">
          <Text variant="h4" className="mb-4">{t('profile.help_new_ticket')}</Text>

          {/* Category picker */}
          <Text variant="bodySmall" color="secondary" className="mb-2">{t('profile.help_category_label')}</Text>
          <View className="flex-row flex-wrap gap-2 mb-4">
            {CATEGORY_KEYS.map((cat) => (
              <Pressable
                key={cat.value}
                onPress={() => setCategory(cat.value)}
                accessibilityRole="button"
                accessibilityState={{ selected: category === cat.value }}
                className="justify-center px-4 rounded-full"
                style={{ minHeight: 44, backgroundColor: category === cat.value ? midnightEmber.accent[500] : midnightEmber.screen.bg.sunken }}
              >
                <Text
                  variant="caption"
                  className="font-medium"
                  style={{ color: category === cat.value ? colors.brand.black : midnightEmber.screen.text.secondary }}
                >
                  {t(cat.key)}
                </Text>
              </Pressable>
            ))}
          </View>

          {/* The trip the problem is about */}
          {ticketAsksForRide(category) && recentRides.length > 0 && (
            <>
              <Text variant="bodySmall" color="secondary" className="mb-2">{t('profile.help_ride_label')}</Text>
              <View className="flex-row flex-wrap gap-2 mb-4">
                {recentRides.map((ride) => {
                  const active = rideId === ride.id;
                  const label = ticketRideLabel(ride.created_at, ride.dropoff_address, i18n.language);
                  return (
                    <Pressable
                      key={ride.id}
                      onPress={() => setRideId(active ? null : ride.id)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      accessibilityLabel={label}
                      className="justify-center px-4 rounded-full"
                      style={{ minHeight: 44, backgroundColor: active ? midnightEmber.accent[500] : midnightEmber.screen.bg.sunken }}
                    >
                      <Text
                        variant="caption"
                        className="font-medium"
                        style={{ color: active ? colors.brand.black : midnightEmber.screen.text.secondary }}
                      >
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          )}

          {/* Subject */}
          <Text variant="bodySmall" color="secondary" className="mb-2">{t('profile.help_subject_label')}</Text>
          <TextInput
            className="border border-neutral-200 rounded-lg p-3 mb-3 text-neutral-900"
            placeholder={t('profile.help_subject_placeholder')}
            value={subject}
            onChangeText={setSubject}
            maxLength={100}
          />

          {/* Description */}
          <Text variant="bodySmall" color="secondary" className="mb-2">{t('profile.help_description_label')}</Text>
          <TextInput
            className="border border-neutral-200 rounded-lg p-3 mb-4 text-neutral-900"
            placeholder={t('profile.help_description_placeholder')}
            value={description}
            onChangeText={setDescription}
            multiline
            numberOfLines={4}
            textAlignVertical="top"
            // createTicketSchema caps description at 5000 and createTicket now
            // enforces it, so the field must not accept more than it can send.
            maxLength={5000}
            style={{ minHeight: 100 }}
          />

          <Button
            title={t('profile.help_submit_ticket')}
            variant="primary"
            size="lg"
            fullWidth
            onPress={submitTicket}
            loading={submitting}
            disabled={!subject.trim() || submitting}
          />
        </View>
      </BottomSheet>
      </View>
    </Screen>
  );
}
