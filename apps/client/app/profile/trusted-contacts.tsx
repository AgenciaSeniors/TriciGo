import React, { useState, useEffect, useCallback } from 'react';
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
import { useAuthStore } from '@/stores/auth.store';
import { useThemeStore } from '@/stores/theme.store';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { AddContactSheet } from '@/components/AddContactSheet';
import { ErrorState } from '@tricigo/ui/ErrorState';
import type { TrustedContact } from '@tricigo/types';

const MAX_CONTACTS = 5;

export default function TrustedContactsScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('common');
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const isDark = resolvedScheme === 'dark';
  const user = useAuthStore((s) => s.user);
  const [contacts, setContacts] = useState<TrustedContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [addSheetVisible, setAddSheetVisible] = useState(false);

  const loadContacts = useCallback(async () => {
    if (!user) { setLoading(false); return; }
    try {
      const data = await trustedContactService.getContacts(user.id);
      setContacts(data);
    } catch (err) {
      setError(readErrorKey(err, 'rider.trusted_contacts'));
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadContacts();
  }, [loadContacts]);

  // Stale-on-mount: refetch contacts on focus / app foreground.
  useRefreshOnFocus(loadContacts);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadContacts();
    setRefreshing(false);
  }, [loadContacts]);

  const handleToggleAutoShare = async (contact: TrustedContact) => {
    try {
      const updated = await trustedContactService.updateContact(contact.id, {
        auto_share: !contact.auto_share,
      });
      setContacts((prev) =>
        prev.map((c) => (c.id === contact.id ? updated : c)),
      );
    } catch {
      Toast.show({ type: 'error', text1: t('errors.contacts_load_failed') });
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
            try {
              await trustedContactService.deleteContact(contact.id);
              setContacts((prev) => prev.filter((c) => c.id !== contact.id));
            } catch {
              Toast.show({ type: 'error', text1: t('errors.contacts_load_failed') });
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
                    <View className="bg-error px-2 py-0.5 rounded-full ml-2">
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
                <View className="flex-row items-center justify-between mt-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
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
                accessibilityLabel={t('delete')}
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
        {contacts.length < MAX_CONTACTS && (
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

      {user && (
        <AddContactSheet
          visible={addSheetVisible}
          onClose={() => setAddSheetVisible(false)}
          userId={user.id}
          onAdded={loadContacts}
        />
      )}
    </Screen>
  );
}
