import React, { useState, useEffect, useCallback, useRef } from 'react';
import { View, Pressable, FlatList, RefreshControl, Linking } from 'react-native';
import Toast from 'react-native-toast-message';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { BottomSheet } from '@tricigo/ui/BottomSheet';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { StatusBadge } from '@tricigo/ui/StatusBadge';
import { Input } from '@tricigo/ui/Input';
import { EmptyState } from '@tricigo/ui/EmptyState';
import { useTokens } from '@/hooks/useTokens';
import { useShownAddress } from '@/lib/useShownAddress';
import { useThemeStore } from '@/stores/theme.store';
import { useTranslation } from '@tricigo/i18n';
import { onQueuedWorkSent, rideService, sendTicketOrQueue, supportFaqService, supportService, useSupportPhones } from '@tricigo/api';
import { logger, triggerHaptic, formatTimestamp, formatPhoneForDisplay, orderSupportPhones, stripAccents, primarySupportPhone, supportWhatsAppUrl, readErrorKey } from '@tricigo/utils';
import { SkeletonListItem } from '@tricigo/ui/Skeleton';
import { useAuthStore } from '@/stores/auth.store';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { useSupportPhone } from '@/hooks/useSupportPhone';
import { ErrorState } from '@tricigo/ui/ErrorState';
import type { AssistantLocale, Ride, SupportFaq, SupportTicket, TicketCategory } from '@tricigo/types';
import { ticketAsksForRide, ticketRideLabel, TICKET_RIDE_CHOICES } from '@tricigo/utils/supportTicketForm';
import { helpTicketPreset } from '@/lib/helpTicketPreset';
import { AssistantEntry } from '@/components/assistant/AssistantEntry';

// Same e-mail support.tsx links to. The WhatsApp numbers: the operator on shift
// (useSupportPhone, 00683) first, then platform_config's list (useSupportPhones, 00682).
const SUPPORT_EMAIL = 'soporte@tricigo.com';

// Each contact row is a 44 dp touch area, with 4 dp between neighbours (TG-336).
const CONTACT_TOUCH = { minHeight: 44, justifyContent: 'center', marginBottom: 4 } as const;

// The questions of the app itself, for when the ones of the team cannot be read.
const FAQ_KEYS = [
  'faq_q1', 'faq_q2', 'faq_q3', 'faq_q4', 'faq_q5',
  'faq_q6', 'faq_q7', 'faq_q8', 'faq_q9', 'faq_q10',
] as const;

const CATEGORY_KEYS: { value: TicketCategory; key: string }[] = [
  { value: 'ride_issue', key: 'profile.help_category_ride_issue' },
  { value: 'payment_issue', key: 'profile.help_category_payment_issue' },
  { value: 'driver_complaint', key: 'profile.help_category_driver_complaint' },
  { value: 'account_issue', key: 'profile.help_category_account_issue' },
  { value: 'app_bug', key: 'profile.help_category_app_bug' },
  { value: 'other', key: 'profile.help_category_other' },
];

const STATUS_COLORS: Record<string, { bg: string; text: string; key: string }> = {
  open: { bg: 'bg-yellow-100', text: 'text-yellow-700', key: 'profile.help_status_open' },
  in_progress: { bg: 'bg-blue-100', text: 'text-blue-700', key: 'profile.help_status_in_progress' },
  waiting_user: { bg: 'bg-orange-100', text: 'text-orange-700', key: 'profile.help_status_waiting_response' },
  resolved: { bg: 'bg-green-100', text: 'text-green-700', key: 'profile.help_status_resolved' },
  closed: { bg: 'bg-neutral-100', text: 'text-neutral-600', key: 'profile.help_status_closed' },
};

/**
 * The questions that the team publishes in the panel (support_faqs, 00886), which are also what the
 * assistant answers with. null: they were never there, or cannot be read. Empty: the team withdrew them
 * all, and the ones of the app do not come back in their place.
 */
function usePublishedFaqs(locale: AssistantLocale): SupportFaq[] | null {
  const [read, setRead] = useState<{ locale: AssistantLocale; faqs: SupportFaq[] | null } | null>(null);
  const reads = useRef(0);
  useRefreshOnFocus(useCallback(() => {
    const mine = ++reads.current;
    supportFaqService.getRiderFaqs(locale).then((faqs) => { if (mine === reads.current) setRead({ locale, faqs }); }, () => {});
  }, [locale]));
  return read?.locale === locale ? read.faqs : null;
}

export default function HelpScreen() {
  const insets = useSafeAreaInsets();
  const { t, i18n } = useTranslation('common');
  const { newTicket, rideId: linkedRideId } = useLocalSearchParams<{ newTicket?: string; rideId?: string }>();
  const { shownAddress } = useShownAddress();
  const tokens = useTokens();
  const isDark = useThemeStore((s) => s.resolvedScheme) === 'dark';
  const CARD_SHADOW = {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: isDark ? 0.4 : 0.06,
    shadowRadius: 8,
    elevation: 2,
  };
  const userId = useAuthStore((s) => s.user?.id);
  const { phone: contactPhone } = useSupportPhone();
  const configPhones = useSupportPhones();
  const supportPhones = orderSupportPhones(contactPhone, configPhones);
  const primaryPhoneLabel = formatPhoneForDisplay(primarySupportPhone(supportPhones));
  const published = usePublishedFaqs(i18n.language.startsWith('en') ? 'en' : i18n.language.startsWith('pt') ? 'pt' : 'es');
  const faqs = published ?? FAQ_KEYS.map((key) => ({
    question: t(`profile.${key}`),
    answer: t(`profile.${key.replace('_q', '_a')}`, { phone: primaryPhoneLabel }),
  }));
  // The open question, by its words: an index into the filtered list points at another question
  // once a pending search narrows it (R1 of #1789), and the published ones take the place of ours.
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [faqSearch, setFaqSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  // Bugfix: `NodeJS.Timeout` isn't available in React-Native's global
  // type surface, which made tsc fail here. `setTimeout`'s return type
  // portably covers both RN and Node, and `clearTimeout` needs an arg
  // when called — passing `undefined` is a no-op under the spec and the
  // real runtime, so wrap the call so the ref's first-render `null`
  // doesn't throw in strict mode.
  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleSearchChange = (text: string) => {
    setFaqSearch(text);
    setExpandedKey(null);
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    searchTimeoutRef.current = setTimeout(() => setDebouncedSearch(text), 300);
  };

  // Tickets state
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loadingTickets, setLoadingTickets] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [refreshing, setRefreshing] = useState(false);

  // Create ticket state
  const [sheetVisible, setSheetVisible] = useState(false);
  const [category, setCategory] = useState<TicketCategory>('ride_issue');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // The ride the problem is about (TG-94): the last rides, offered for ride, payment and complaint
  // tickets. Optional; loaded when the form opens.
  const [recentRides, setRecentRides] = useState<Ride[]>([]);
  const [rideId, setRideId] = useState<string | null>(null);

  // Only a first read that fails is told, in the place of the list (TG-329). Later, without a
  // connection, the tickets already read stay: covered by "Error", one just written looked lost (TG-334).
  const readFor = useRef<string | null>(null);
  // Only the newest read writes the screen: one that ends later, with rows or
  // with a failure, is from before (TG-390).
  const latestRead = useRef(0);
  const fetchTickets = useCallback(async () => {
    if (!userId) return;
    const read = ++latestRead.current;
    setLoadingTickets(true);
    try {
      const data = await supportService.getUserTickets(userId);
      if (read !== latestRead.current) return;
      readFor.current = userId;
      setTickets(data);
      setError(null);
    } catch (err) {
      if (read !== latestRead.current) return;
      const cause = readErrorKey(err, 'rider.help_tickets');
      if (readFor.current !== userId) setError(cause);
    } finally {
      if (read === latestRead.current) setLoadingTickets(false);
    }
  }, [userId]);

  // Again on every return to the screen and to the app: support changes a ticket's status from
  // the panel, and a list loaded once kept saying "Abierto" (TG-94).
  useRefreshOnFocus(fetchTickets);
  // One that waited for a connection shows up when it goes out.
  useEffect(() => onQueuedWorkSent('support.createTicket', fetchTickets), [fetchTickets]);

  useEffect(() => {
    if (!sheetVisible || !userId) return;
    let cancelled = false;
    rideService
      .getRideHistory(userId, 0, TICKET_RIDE_CHOICES)
      .then((rides) => {
        if (!cancelled) setRecentRides(rides);
      })
      .catch((err) => {
        logger.warn('[Help] Failed to load recent rides', { error: String(err) });
        if (!cancelled) setRecentRides([]);
      });
    return () => {
      cancelled = true;
    };
  }, [sheetVisible, userId]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchTickets();
    setRefreshing(false);
  }, [fetchTickets]);

  // The Safety Center links here with ?newTicket=safety: open the ticket form
  // with the subject written, instead of the FAQ that sent the rider back (QA R4-06).
  const presetOpenedRef = useRef<string | null>(null);
  useEffect(() => {
    const preset = helpTicketPreset(newTicket);
    const presetId = `${newTicket}:${linkedRideId ?? ''}`;
    if (!preset || presetOpenedRef.current === presetId) return;
    presetOpenedRef.current = presetId;
    setCategory(preset.category);
    setSubject(t(preset.subjectKey));
    setRideId(linkedRideId ?? null);
    setDescription('');
    setSheetVisible(true);
  }, [newTicket, linkedRideId, t]);

  const handleCreateTicket = () => {
    triggerHaptic('light');
    setCategory('ride_issue');
    setSubject('');
    setDescription('');
    setRideId(null);
    setSheetVisible(true);
  };

  const submitTicket = async () => {
    if (!userId) return;
    // UX: silent return when subject was empty left the Submit button
    // feeling unresponsive. Nudge the user toward the required field
    // with a warning haptic + info toast, matching the edit.tsx pattern.
    if (!subject.trim()) {
      triggerHaptic('warning');
      Toast.show({
        type: 'info',
        text1: t('profile.help_subject_required', { defaultValue: 'Ingresa un asunto para tu ticket' }),
      });
      return;
    }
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
      Toast.show(delivery === 'sent'
        ? { type: 'success', text1: t('profile.help_ticket_created') }
        : { type: 'info', text1: t('offline_banner.ticket_queued'), text2: t('offline_banner.queued_note') });
      triggerHaptic('success');
      if (delivery === 'sent') fetchTickets();
    } catch (err) {
      logger.warn('[Help] Failed to create ticket', { error: String(err) });
      Toast.show({ type: 'error', text1: t('profile.help_ticket_error') });
    } finally {
      setSubmitting(false);
    }
  };

  const renderTicket = ({ item }: { item: SupportTicket }) => {
    const status = STATUS_COLORS[item.status] ?? { bg: 'bg-yellow-100', text: 'text-yellow-700', key: 'profile.help_status_open' };
    return (
      <Pressable onPress={() => router.push(`/profile/ticket-detail?ticketId=${item.id}`)}>
        <View style={{ backgroundColor: tokens.bg.elev1, borderRadius: 14, padding: 14, marginBottom: 8, ...CARD_SHADOW }}>
          <View className="flex-row items-start justify-between">
            <View className="flex-1 mr-2">
              <Text variant="body" className="font-semibold" numberOfLines={1} style={{ color: tokens.ink.primary }}>
                {item.subject}
              </Text>
              {/* TG-399: ink.subtle is 4.29:1 on the dark card; secondary passes. Light keeps subtle (5.5:1). */}
              <Text variant="caption" style={{ color: isDark ? tokens.ink.secondary : tokens.ink.subtle, marginTop: 2 }}>
                {formatTimestamp(item.created_at, 'short')}
              </Text>
            </View>
            <StatusBadge
              label={t(status.key)}
              variant={item.status === 'resolved' ? 'success' : item.status === 'closed' ? 'neutral' : item.status === 'in_progress' ? 'info' : item.status === 'waiting_user' ? 'warning' : 'warning'}
            />
          </View>
        </View>
      </Pressable>
    );
  };

  return (
    <Screen bg="cuban" padded edges={SCREEN_EDGES_NO_BOTTOM}>
      <View className="pt-4 flex-1">
        <ScreenHeader title={t('profile.help_title')} onBack={() => router.back()} />

        <FlatList
          data={tickets}
          contentContainerStyle={{ paddingBottom: insets.bottom }}
          keyExtractor={(item) => item.id}
          // TG-326: a first tap on a FAQ opens it with the keyboard open.
          keyboardShouldPersistTaps="handled"
          renderItem={renderTicket}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={tokens.accent.orange} />
          }
          ListHeaderComponent={
            <View>
              <AssistantEntry style={{ marginBottom: 24, ...CARD_SHADOW }} />

              {/* FAQ Section, with its search: only when there is a question */}
              {faqs.length > 0 && <Text variant="h4" className="mb-3">{t('profile.help_faq_title')}</Text>}
              {faqs.length > 0 && (
                <Input
                  placeholder={t('profile.help_search_faqs')}
                  value={faqSearch}
                  onChangeText={handleSearchChange}
                  className="mb-3"
                />
              )}

              {faqs.length > 0 && (() => {
                // Fold accents and case on each side separately (TG-266), like the web Help page.
                const fold = (value: string) => stripAccents(value).toLowerCase();
                const query = fold(debouncedSearch.trim());
                const filtered = faqs.filter(({ question, answer }) => !query || fold(question).includes(query) || fold(answer).includes(query));

                if (filtered.length === 0) {
                  return (
                    <View className="py-4 items-center">
                      <Text variant="bodySmall" color="tertiary">{t('profile.help_no_faq_results')}</Text>
                    </View>
                  );
                }

                return filtered.map(({ question, answer }) => {
                  const isExpanded = expandedKey === question;
                  // TG-336: the whole card toggles, not only its 21 dp question row.
                  // A plain style object: a style function can lose the box on the phone.
                  return (
                    <Pressable
                      key={question}
                      onPress={() => setExpandedKey(isExpanded ? null : question)}
                      accessibilityRole="button"
                      accessibilityState={{ expanded: isExpanded }}
                      style={{ backgroundColor: tokens.bg.elev1, borderRadius: 14, padding: 14, marginBottom: 12, minHeight: 44, justifyContent: 'center', ...CARD_SHADOW }}
                    >
                      <View className="flex-row items-center justify-between">
                        <Text variant="body" className="flex-1 mr-2" style={{ color: tokens.ink.primary }}>
                          {question}
                        </Text>
                        <Ionicons
                          name={isExpanded ? 'chevron-up' : 'chevron-down'}
                          size={20}
                          color={tokens.ink.subtle}
                        />
                      </View>
                      {isExpanded && (
                        <Text variant="bodySmall" style={{ color: tokens.ink.secondary, marginTop: 8 }}>
                          {answer}
                        </Text>
                      )}
                    </Pressable>
                  );
                });
              })()}

              {/* Contact info */}
              <View style={{ backgroundColor: tokens.bg.elev1, borderRadius: 16, padding: 16, marginTop: 4, marginBottom: 24, ...CARD_SHADOW }}>
                <Text variant="body" className="font-semibold mb-2" style={{ color: tokens.ink.primary }}>{t('profile.help_contact')}</Text>
                {/* Both rows were plain <Text>: the contact details were
                    shown but could not be tapped, so reaching support meant
                    copying them by hand. Same targets support.tsx uses. */}
                {/* TG-336: minHeight inside a style function was lost on the phone
                    (18.5 dp rows, the two phones touching). The 44 dp box is a
                    plain style; the pressed opacity goes on the inner row. */}
                <Pressable
                  onPress={() => Linking.openURL(`mailto:${SUPPORT_EMAIL}?subject=Soporte%20TriciGo`)}
                  accessibilityRole="link"
                  accessibilityLabel={SUPPORT_EMAIL}
                  style={CONTACT_TOUCH}
                >
                  {({ pressed }) => (
                    <View className="flex-row items-center" style={{ opacity: pressed ? 0.6 : 1 }}>
                      <Ionicons name="mail-outline" size={18} color={tokens.ink.secondary} />
                      <Text variant="bodySmall" style={{ color: tokens.ink.secondary, marginLeft: 8 }}>{SUPPORT_EMAIL}</Text>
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
                        <Ionicons name="logo-whatsapp" size={18} color={tokens.ink.secondary} />
                        <Text variant="bodySmall" style={{ color: tokens.ink.secondary, marginLeft: 8 }}>{formatPhoneForDisplay(phone)}</Text>
                      </View>
                    )}
                  </Pressable>
                ))}
              </View>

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
                <Text variant="h4" className="mb-3">{t('profile.help_my_tickets')}</Text>
              )}
            </View>
          }
          ListEmptyComponent={
            loadingTickets ? (
              <View>
                <SkeletonListItem />
                <SkeletonListItem />
                <SkeletonListItem />
              </View>
            ) : error ? (
              // The rest of Help stays: a ticket can be written without a connection.
              <ErrorState title={t('errors.generic_title', { defaultValue: 'Error' })} description={t(error)} onRetry={() => { setError(null); fetchTickets(); }} />
            ) : (
              <EmptyState
                icon="chatbubble-ellipses-outline"
                title={t('profile.help_no_tickets')}
              />
            )
          }
        />
      </View>

      {/* Create Ticket BottomSheet */}
      <BottomSheet avoidKeyboard visible={sheetVisible} onClose={() => setSheetVisible(false)}>
        <View className="px-4 pb-6">
          <Text variant="h4" className="mb-4">{t('profile.help_new_ticket')}</Text>
          <Text variant="bodySmall" color="secondary" className="mb-4">{t('profile.help_reply_delivery')}</Text>

          {/* Category picker */}
          <Text variant="bodySmall" color="secondary" className="mb-2">{t('profile.help_category_label')}</Text>
          <View className="flex-row flex-wrap gap-2 mb-4">
            {CATEGORY_KEYS.map((cat) => {
              const active = category === cat.value;
              return (
                <Pressable
                  key={cat.value}
                  onPress={() => setCategory(cat.value)}
                  style={{
                    paddingHorizontal: 12,
                    minHeight: 44,
                    justifyContent: 'center',
                    borderRadius: 999,
                    backgroundColor: active ? tokens.accent.orange : tokens.bg.elev2,
                  }}
                >
                  <Text variant="caption" style={{ fontWeight: '600', color: active ? '#FFFFFF' : tokens.ink.secondary }}>
                    {t(cat.key)}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* The ride the problem is about */}
          {ticketAsksForRide(category) && rideId && !recentRides.some((ride) => ride.id === rideId) && (
            <Pressable onPress={() => setRideId(null)} accessibilityRole="button">
              <Text variant="bodySmall" className="mb-2">{t('profile.help_linked_ride', { id: rideId.substring(0, 8) })}</Text>
            </Pressable>
          )}
          {ticketAsksForRide(category) && recentRides.length > 0 && (
            <>
              <Text variant="bodySmall" color="secondary" className="mb-2">{t('profile.help_ride_label')}</Text>
              <View className="flex-row flex-wrap gap-2 mb-4">
                {recentRides.map((ride) => {
                  const active = rideId === ride.id;
                  const label = ticketRideLabel(ride.created_at, shownAddress(ride.dropoff_address), i18n.language);
                  return (
                    <Pressable
                      key={ride.id}
                      onPress={() => setRideId(active ? null : ride.id)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      accessibilityLabel={label}
                      style={{
                        paddingHorizontal: 12,
                        minHeight: 44,
                        justifyContent: 'center',
                        borderRadius: 999,
                        backgroundColor: active ? tokens.accent.orange : tokens.bg.elev2,
                      }}
                    >
                      <Text variant="caption" style={{ fontWeight: '600', color: active ? '#FFFFFF' : tokens.ink.secondary }}>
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
          <Input
            placeholder={t('profile.help_subject_placeholder')}
            value={subject}
            onChangeText={setSubject}
            maxLength={100}
          />

          {/* Description */}
          <Text variant="bodySmall" color="secondary" className="mb-2">{t('profile.help_description_label')}</Text>
          <Input
            placeholder={t('profile.help_description_placeholder')}
            value={description}
            onChangeText={setDescription}
            multiline
            numberOfLines={4}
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
    </Screen>
  );
}
