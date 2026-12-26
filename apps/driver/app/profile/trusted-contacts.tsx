import React, { useState, useCallback, useRef } from 'react';
import { View, Pressable, Alert, ScrollView, RefreshControl } from 'react-native';
import { usePageScheme } from '@/hooks/usePageScheme';
import { Switch } from '@tricigo/ui/Switch';
import Toast from 'react-native-toast-message';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { EmptyState } from '@tricigo/ui/EmptyState';
import { SkeletonListItem } from '@tricigo/ui/Skeleton';
import { ErrorState } from '@tricigo/ui/ErrorState';
import { ProfileScreenHeader } from '@tricigo/ui/ProfileScreenHeader';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber, cubanLight, cubanDark, colors, SCREEN_GUTTER } from '@tricigo/theme';
import { StaggeredList } from '@tricigo/ui/AnimatedCard';
import { trustedContactService } from '@tricigo/api';
import { formatPhoneForDisplay, readErrorKey } from '@tricigo/utils';
import { signedInUserId, useAuthStore } from '@/stores/auth.store';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { AddContactSheet } from '@/components/AddContactSheet';
import type { TrustedContact } from '@tricigo/types';

const MAX_CONTACTS = 5;

/** One list per account: with another one signed in, nothing of the one before is left (TG-481). */
export default function TrustedContactsScreen() {
  const userId = useAuthStore(signedInUserId);
  return <ContactList key={userId} userId={userId} />;
}

function ContactList({ userId }: { userId?: string }) {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('common');
  const colorScheme = usePageScheme();
  const isDark = colorScheme === 'dark';
  const palette = isDark ? cubanDark : cubanLight;
  const [contacts, setContacts] = useState<TrustedContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [showAddSheet, setShowAddSheet] = useState(false);

  // Only the newest read writes the screen: one that ends later, with rows or
  // with a failure, is from before (TG-390).
  const latestRead = useRef(0);
  const lastRead = useRef<'pending' | 'ok' | 'failed'>('pending');
  const hasList = useRef(false);
  /** quiet: nobody asked for it, so its failure does not take away the list that is there. */
  const loadContacts = useCallback(async (quiet = false) => {
    if (!userId) return;
    const read = ++latestRead.current;
    lastRead.current = 'pending';
    try {
      const data = await trustedContactService.getContacts(userId);
      if (read !== latestRead.current) return;
      lastRead.current = 'ok';
      hasList.current = true;
      setContacts(data);
      setError(null);
    } catch (err) {
      if (read !== latestRead.current) return;
      lastRead.current = 'failed';
      if (!(quiet && hasList.current)) setError(readErrorKey(err, 'driver/trusted_contacts'));
    } finally {
      if (read === latestRead.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [userId]);

  // On arrival, and each time the screen or the app comes back.
  useRefreshOnFocus(() => { void loadContacts(true); });

  const handleRefresh = useCallback(() => {
    if (!userId) return;
    setRefreshing(true);
    void loadContacts();
  }, [userId, loadContacts]);

  // TG-481: a write waits for the server, and its question for a tap. By then another account can be
  // signed in: nothing of this one is sent, shown or said.
  const signedIn = () => signedInUserId(useAuthStore.getState()) === userId;

  // A change the server confirmed. A read that started before it holds the old list: it is dropped,
  // and asked again, because it can also bring what this change does not (TG-390, TG-481).
  const applyWrite = (change: (now: TrustedContact[]) => TrustedContact[]) => {
    if (!signedIn()) return;
    setContacts(change);
    if (lastRead.current !== 'ok') void loadContacts(true);
  };

  // The order of getContacts: the emergency ones first, then the oldest.
  const handleAdded = (added: TrustedContact) => applyWrite((now) =>
    [...now.filter((c) => c.id !== added.id), added].sort((a, b) => Number(b.is_emergency) - Number(a.is_emergency)));

  const handleToggleAutoShare = async (contact: TrustedContact) => {
    try {
      const updated = await trustedContactService.updateContact(contact.id, {
        auto_share: !contact.auto_share,
      });
      applyWrite((now) => now.map((c) => (c.id === contact.id ? updated : c)));
    } catch {
      if (signedIn()) Toast.show({ type: 'error', text1: t('errors.contacts_load_failed') });
    }
  };

  const handleDelete = (contact: TrustedContact) => {
    Alert.alert(
      t('trusted_contacts.delete_contact'),
      t('trusted_contacts.delete_confirm', { name: contact.name }),
      [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('delete'),
          style: 'destructive',
          onPress: async () => {
            if (!signedIn()) return;
            try {
              await trustedContactService.deleteContact(contact.id);
              applyWrite((now) => now.filter((c) => c.id !== contact.id));
            } catch {
              if (signedIn()) Toast.show({ type: 'error', text1: t('errors.contacts_load_failed') });
            }
          },
        },
      ],
    );
  };

  // TG-329: a failed first read keeps the screen and its header, so Back stays.
  if (error) {
    return (
      <Screen bg="cuban" statusBarStyle={isDark ? 'light-content' : 'dark-content'} padded={false} edges={SCREEN_EDGES_NO_BOTTOM}>
        <View style={{ flex: 1, backgroundColor: palette.bg.paper, paddingHorizontal: SCREEN_GUTTER, paddingBottom: insets.bottom }} className="pt-4">
          <ProfileScreenHeader
            title={t('trusted_contacts.title')}
            onBack={() => router.back()}
            backAccessibilityLabel={t('back', { defaultValue: 'Volver' })}
            marginBottom={14}
          />
          <ErrorState title={t('errors.generic_title', { defaultValue: 'Error' })} description={t(error)} onRetry={() => { setError(null); setLoading(true); loadContacts(); }} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen bg="cuban" statusBarStyle={isDark ? 'light-content' : 'dark-content'} padded={false} edges={SCREEN_EDGES_NO_BOTTOM}>
      <View style={{ flex: 1, backgroundColor: palette.bg.paper, paddingHorizontal: SCREEN_GUTTER }}>
      <ScrollView
        contentContainerStyle={{ flexGrow: 1, paddingBottom: insets.bottom }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={colors.brand.orange} />}
      >
        <View className="pt-4 pb-8">
          <ProfileScreenHeader
            title={t('trusted_contacts.title')}
            onBack={() => router.back()}
            backAccessibilityLabel={t('back', { defaultValue: 'Volver' })}
            marginBottom={14}
          />

          <Text variant="bodySmall" color="secondary" className="mb-4">
            {t('trusted_contacts.desc_driver')}
          </Text>

          {loading && contacts.length === 0 && (
            <View className="gap-3 mb-4">
              <SkeletonListItem />
              <SkeletonListItem />
            </View>
          )}

          {contacts.length > 0 && (
            <StaggeredList staggerDelay={80}>
              {contacts.map((contact) => (
                <View
                  key={contact.id}
                  className="rounded-2xl p-4 mb-3"
                  style={{ backgroundColor: midnightEmber.screen.bg.surface, borderWidth: 1, borderColor: midnightEmber.screen.line.default }}
                >
                  <View className="flex-row items-start">
                    <View className="w-10 h-10 rounded-full items-center justify-center mr-3 mt-1" style={{ backgroundColor: `${midnightEmber.accent[500]}20` }}>
                      <Ionicons name="person-outline" size={20} color={midnightEmber.accent[500]} />
                    </View>
                    <View className="flex-1">
                      <View className="flex-row items-center">
                        <Text variant="body" color="primary" className="font-semibold flex-1">
                          {contact.name}
                        </Text>
                        {contact.is_emergency && (
                          <View className="bg-error px-2 py-0.5 rounded-full ml-2">
                            <Text variant="caption" color="primary" className="text-xs">
                              {t('trusted_contacts.emergency_badge')}
                            </Text>
                          </View>
                        )}
                      </View>
                      <Text variant="caption" color="secondary">{formatPhoneForDisplay(contact.phone)}</Text>
                      {contact.relationship && (
                        <Text variant="caption" color="secondary">{contact.relationship}</Text>
                      )}

                      <View className="flex-row items-center justify-between mt-2 pt-2 border-t" style={{ borderTopColor: midnightEmber.screen.line.default }}>
                        <Text variant="caption" color="secondary">
                          {t('trusted_contacts.auto_share')}
                        </Text>
                        <Switch
                          value={contact.auto_share}
                          accessibilityLabel={`${t('trusted_contacts.auto_share')}, ${contact.name}`}
                          onValueChange={() => handleToggleAutoShare(contact)}
                        />
                      </View>
                    </View>

                    <Pressable
                      className="ml-2 p-2"
                      onPress={() => handleDelete(contact)}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={`${t('delete')}, ${contact.name}`}
                    >
                      <Ionicons name="trash-outline" size={18} color={midnightEmber.screen.text.tertiary} />
                    </Pressable>
                  </View>
                </View>
              ))}
            </StaggeredList>
          )}

          {!loading && contacts.length === 0 && (
            <EmptyState
              icon="people-outline"
              title={t('trusted_contacts.no_contacts')}
              description={t('trusted_contacts.no_contacts_desc')}
            />
          )}

          {userId && contacts.length < MAX_CONTACTS && (
            <Button
              title={t('trusted_contacts.add_contact')}
              variant="outline"
              size="lg"
              fullWidth
              onPress={() => setShowAddSheet(true)}
            />
          )}
        </View>
      </ScrollView>

      {/* Parity port: same AddContactSheet shape as the rider's, themed
          for Midnight Ember. Closes the "Próximamente" stub. */}
      {userId && (
        <AddContactSheet
          visible={showAddSheet}
          onClose={() => setShowAddSheet(false)}
          userId={userId}
          onAdded={handleAdded}
        />
      )}
      </View>
    </Screen>
  );
}
