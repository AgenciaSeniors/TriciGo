import React, { useState, useCallback, useRef } from 'react';
import { View, Pressable, Alert, ScrollView, RefreshControl, Image } from 'react-native';
import Toast from 'react-native-toast-message';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { Card } from '@tricigo/ui/Card';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { EmptyState } from '@tricigo/ui/EmptyState';
import { SkeletonListItem } from '@tricigo/ui/Skeleton';
import { ErrorState } from '@tricigo/ui/ErrorState';
import { useTranslation } from '@tricigo/i18n';
import { colors, darkColors } from '@tricigo/theme';
import { blockService } from '@tricigo/api';
import { logger } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { useThemeStore } from '@/stores/theme.store';
import type { BlockedUser } from '@tricigo/types';

// TG-336: the one-line labels gave a 33.5 dp first touch (17.5 + 8 + 8).
// A minimum, not a height, so a wrapped label at large text sizes still fits.
const TOUCH_TARGET = { minHeight: 44, justifyContent: 'center' } as const;

export default function BlockedUsersScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('common');
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const isDark = resolvedScheme === 'dark';
  const user = useAuthStore((s) => s.user);
  const [blocked, setBlocked] = useState<BlockedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // True once the server answered a read: from then on a failed read keeps the
  // list (or the empty state) on screen and only adds the error with Retry.
  const [confirmed, setConfirmed] = useState(false);
  // Reads can overlap (opening, focus, return to the app, pull, Retry). Only the
  // newest one may change the screen; an older answer is dropped (TG-244).
  const readSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++readSeq.current;
    if (!user) { setLoading(false); return; }
    try {
      const list = await blockService.getBlockedUsers();
      if (seq !== readSeq.current) return;
      setBlocked(list);
      setConfirmed(true);
      setError(null);
    } catch (err) {
      if (seq !== readSeq.current) return;
      // The service throws the server's error as it came (TG-18): its text is
      // English or technical ("canceling statement due to statement timeout"),
      // so the screen says it in the person's language and logs the cause.
      logger.warn('[BlockedUsers] load failed', { error: String((err as { message?: unknown })?.message ?? err) });
      setError(t('errors.generic'));
    } finally {
      if (seq === readSeq.current) setLoading(false);
    }
  }, [user, t]);

  // Reads on opening, on coming back to the screen and on returning to the app
  // (TG-243): someone may have been blocked or unblocked elsewhere meanwhile.
  useRefreshOnFocus(load);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const handleUnblock = (item: BlockedUser) => {
    Alert.alert(
      t('block.unblock_title', { defaultValue: 'Desbloquear usuario' }),
      t('block.unblock_confirm', {
        name: item.full_name || t('rider:block.this_user_in_sentence', { defaultValue: 'este usuario' }),
        defaultValue: 'Volverás a poder emparejarte con {{name}}.',
      }),
      [
        { text: t('cancel', { defaultValue: 'Cancelar' }), style: 'cancel' },
        {
          text: t('block.unblock', { defaultValue: 'Desbloquear' }),
          onPress: async () => {
            try {
              await blockService.unblockUser(item.blocked_id);
              // A read that started before this unblock could bring the row back.
              readSeq.current++;
              setBlocked((prev) => prev.filter((u) => u.blocked_id !== item.blocked_id));
              Toast.show({ type: 'success', text1: t('block.unblocked_ok', { defaultValue: 'Usuario desbloqueado' }) });
            } catch {
              Toast.show({ type: 'error', text1: t('errors.generic') });
            }
          },
        },
      ],
    );
  };

  const retry = () => { setError(null); setLoading(true); load(); };

  const header = (
    <ScreenHeader title={t('block.blocked_users', { defaultValue: 'Usuarios bloqueados' })} onBack={() => router.back()} />
  );

  // TG-329: a failed first read keeps the screen and its header, so Back stays.
  if (error && !confirmed) {
    return (
      <Screen bg="cuban" padded edges={SCREEN_EDGES_NO_BOTTOM}>
        <View className="pt-4 flex-1" style={{ paddingBottom: insets.bottom }}>
          {header}
          <ErrorState title={t('errors.generic_title', { defaultValue: 'Error' })} description={error} onRetry={retry} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen bg="cuban" padded edges={SCREEN_EDGES_NO_BOTTOM}>
      <ScrollView
        contentContainerStyle={{ flexGrow: 1, paddingBottom: insets.bottom }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor="#FF4D00" />}
      >
        <View className="pt-4">
          {header}

          <Text variant="bodySmall" color="secondary" className="mb-4">
            {t('block.blocked_users_desc', { defaultValue: 'No volverás a emparejarte con las personas que bloquees.' })}
          </Text>

          {error && (
            <Card variant="outlined" padding="md" className="mb-4">
              <View className="flex-row items-center">
                <Text variant="bodySmall" color="secondary" className="flex-1">{error}</Text>
                <Pressable className="ml-2" style={TOUCH_TARGET} onPress={retry} hitSlop={8} accessibilityRole="button">
                  <Text variant="bodySmall" className="font-semibold" style={{ color: colors.primary[500] }}>
                    {t('retry', { defaultValue: 'Reintentar' })}
                  </Text>
                </Pressable>
              </View>
            </Card>
          )}

          {loading && !confirmed && blocked.length === 0 && (
            <View className="gap-3 mb-4">
              <SkeletonListItem />
              <SkeletonListItem />
            </View>
          )}

          {blocked.map((item) => (
            <Card key={item.blocked_id} variant="outlined" padding="md" className="mb-3">
              <View className="flex-row items-center">
                {item.avatar_url ? (
                  <Image
                    source={{ uri: item.avatar_url }}
                    style={{ width: 40, height: 40, borderRadius: 20, marginRight: 12 }}
                  />
                ) : (
                  <View className="w-10 h-10 rounded-full bg-primary-100 items-center justify-center mr-3">
                    <Ionicons name="person-outline" size={20} color={isDark ? colors.primary[400] : colors.primary[500]} />
                  </View>
                )}
                <View className="flex-1">
                  <Text variant="body" className="font-semibold">
                    {item.full_name || t('block.this_user', { defaultValue: 'Usuario' })}
                  </Text>
                  {item.reason ? (
                    <Text variant="caption" color="secondary" className="mt-0.5">{item.reason}</Text>
                  ) : null}
                </View>
                <Pressable
                  className="ml-2"
                  style={TOUCH_TARGET}
                  onPress={() => handleUnblock(item)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={t('block.unblock', { defaultValue: 'Desbloquear' })}
                >
                  <Text variant="bodySmall" className="font-semibold" style={{ color: colors.primary[500] }}>
                    {t('block.unblock', { defaultValue: 'Desbloquear' })}
                  </Text>
                </Pressable>
              </View>
            </Card>
          ))}

          {confirmed && blocked.length === 0 && (
            <EmptyState
              icon="ban-outline"
              title={t('block.no_blocked', { defaultValue: 'No bloqueaste a nadie' })}
              description={t('block.no_blocked_desc', { defaultValue: 'Las personas que bloquees aparecerán aquí.' })}
            />
          )}
        </View>
      </ScrollView>
    </Screen>
  );
}
