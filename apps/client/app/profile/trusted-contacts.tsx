import React, { useState, useEffect, useCallback, useRef } from 'react';
import { View, Pressable, Alert, ScrollView, RefreshControl } from 'react-native';
import { Switch } from '@tricigo/ui/Switch';
import Toast from 'react-native-toast-message';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { Card } from '@tricigo/ui/Card';
import { Button } from '@tricigo/ui/Button';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { EmptyState } from '@tricigo/ui/EmptyState';
import { SkeletonListItem } from '@tricigo/ui/Skeleton';
import { useTranslation } from '@tricigo/i18n';
import { colors, darkColors } from '@tricigo/theme';
import { trustedContactService } from '@tricigo/api';
import { formatPhoneForDisplay, readErrorKey } from '@tricigo/utils';
import { signedInUserId, useAuthStore } from '@/stores/auth.store';
import { useThemeStore } from '@/stores/theme.store';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { AddContactSheet } from '@/components/AddContactSheet';
import { EMERGENCY_RED } from '@/lib/emergencyRed';
import { ErrorState } from '@tricigo/ui/ErrorState';
import type { TrustedContact } from '@tricigo/types';

const MAX_CONTACTS = 5;

export default function TrustedContactsScreen() {
  const userId = useAuthStore(signedInUserId);
  return <ContactList key={userId} userId={userId} />;
}

function ContactList({ userId }: { userId?: string }) {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('common');
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const isDark = resolvedScheme === 'dark';
  const latest = useRef(0);
  const lastRead = useRef<'pending' | 'ok' | 'failed'>('pending');
  const [contacts, setContacts] = useState<TrustedContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [addSheetVisible, setAddSheetVisible] = useState(false);

  const loadContacts = useCallback(async () => {
    if (!userId) return;
    const read = ++latest.current;
    lastRead.current = 'pending';
    try {
      const data = await trustedContactService.getContacts(userId);
      if (read !== latest.current) return;
      lastRead.current = 'ok';
      setContacts(data);
      setError(null);
    } catch (err) {
      if (read !== latest.current) return;
      lastRead.current = 'failed';
      setError(readErrorKey(err, 'rider.trusted_contacts'));
    } finally {
      if (read === latest.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [userId]);

  useEffect(() => {
    const reads = latest;
    void loadContacts();
    return () => { reads.current++; };
  }, [loadContacts]);

  useRefreshOnFocus(loadContacts);

  const handleRefresh = useCallback(() => {
    if (!userId) return;
    setRefreshing(true);
    void loadContacts();
  }, [userId, loadContacts]);

  // TG-481: a write waits for the server, and its question for a tap. By then another account can be
  // signed in: nothing of this one is sent, shown or said.
  const signedIn = () => signedInUserId(useAuthStore.getState()) === userId;

  // A change the server confirmed. A read that started before it holds the old list: it is dropped,
  // and asked again, because it can also bring what this change does not (TG-171, TG-481).
  const applyWrite = (change: (now: TrustedContact[]) => TrustedContact[]) => {
    if (!signedIn()) return;
    setContacts(change);
    if (lastRead.current !== 'ok') void loadContacts();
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
      <Screen bg="cuban" padded edges={SCREEN_EDGES_NO_BOTTOM}>
        <View className="pt-4 flex-1" style={{ paddingBottom: insets.bottom }}>
          <ScreenHeader title={t('trusted_contacts.title')} onBack={() => router.back()} />
          <ErrorState title={t('errors.generic_title', { defaultValue: 'Error' })} description={t(error)} onRetry={() => { setError(null); loadContacts(); }} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen bg="cuban" padded edges={SCREEN_EDGES_NO_BOTTOM}>
      <ScrollView
        contentContainerStyle={{ flexGrow: 1, paddingBottom: insets.bottom }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor="#FF4D00" />
        }
      >
      <View className="pt-4">
        <ScreenHeader title={t('trusted_contacts.title')} onBack={() => router.back()} />

        <Text variant="bodySmall" color="secondary" className="mb-4">
          {t('trusted_contacts.desc')}
        </Text>

        {/* Loading skeleton */}
        {loading && contacts.length === 0 && (
          <View className="gap-3 mb-4">
            <SkeletonListItem />
            <SkeletonListItem />
            <SkeletonListItem />
          </View>
        )}

        {/* Contact List */}
        {contacts.map((contact) => (
          <Card key={contact.id} variant="outlined" padding="md" className="mb-3">
            <View className="flex-row items-start">
              <View className="w-10 h-10 rounded-full bg-primary-100 items-center justify-center mr-3 mt-1">
                <Ionicons name="person-outline" size={20} color={isDark ? colors.primary[400] : colors.primary[500]} />
              </View>
              <View className="flex-1">
                <View className="flex-row items-center">
                  <Text variant="body" className="font-semibold flex-1">
                    {contact.name}
                  </Text>
                  {contact.is_emergency && (
                    <View className="px-2 py-0.5 rounded-full ml-2" style={{ backgroundColor: EMERGENCY_RED }}>
                      <Text variant="caption" color="inverse" className="text-xs">
                        {t('trusted_contacts.emergency_badge')}
                      </Text>
                    </View>
                  )}
                </View>
                <Text variant="caption" color="secondary">{formatPhoneForDisplay(contact.phone)}</Text>
                {contact.relationship ? (
                  <Text variant="caption" color="secondary">{contact.relationship}</Text>
                ) : null}

                {/* Auto-share toggle with description */}
                <View className="flex-row items-center justify-between mt-2 pt-2 border-t border-neutral-100 dark:border-cuban-dark-border">
                  <View className="flex-1 mr-3">
                    <Text variant="caption" color="secondary">
                      {t('trusted_contacts.auto_share')}
                    </Text>
                    <Text variant="caption" color="secondary" style={{ fontSize: 11, opacity: 0.7, marginTop: 2 }}>
                      {t('trusted_contacts.auto_share_desc')}
                    </Text>
                  </View>
                  <Switch
                    value={contact.auto_share}
                    accessibilityLabel={`${t('trusted_contacts.auto_share')}, ${contact.name}`}
                    onValueChange={() => handleToggleAutoShare(contact)}
                  />
                </View>
              </View>

              {/* Delete button */}
              <Pressable
                className="ml-2 p-2"
                onPress={() => handleDelete(contact)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={`${t('delete')}, ${contact.name}`}
              >
                <Ionicons name="trash-outline" size={18} color={isDark ? darkColors.text.secondary : colors.neutral[400]} />
              </Pressable>
            </View>
          </Card>
        ))}

        {/* Empty state */}
        {!loading && contacts.length === 0 && (
          <EmptyState
            icon="people-outline"
            title={t('trusted_contacts.no_contacts')}
            description={t('trusted_contacts.no_contacts_desc')}
            action={{ label: t('trusted_contacts.add_contact'), onPress: () => setAddSheetVisible(true) }}
          />
        )}

        {/* Add button */}
        {userId && contacts.length < MAX_CONTACTS && (
          <Button
            // Bugfix: ButtonProps doesn't accept `icon` — the prop was
            // silently dropped at runtime. Prepended a glyph to the
            // title instead so the affordance survives without widening
            // the shared component API.
            title={`＋ ${t('trusted_contacts.add_contact')}`}
            variant="outline"
            size="lg"
            fullWidth
            onPress={() => setAddSheetVisible(true)}
          />
        )}

        {contacts.length >= MAX_CONTACTS && (
          <Text variant="caption" color="secondary" className="text-center mt-2">
            {t('trusted_contacts.max_reached')}
          </Text>
        )}
      </View>

      </ScrollView>

      {userId && (
        <AddContactSheet
          visible={addSheetVisible}
          onClose={() => setAddSheetVisible(false)}
          userId={userId}
          onAdded={handleAdded}
        />
      )}
    </Screen>
  );
}
