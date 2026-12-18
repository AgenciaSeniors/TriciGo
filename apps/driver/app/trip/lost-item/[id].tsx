import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, TextInput, ActivityIndicator, Alert } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { Card } from '@tricigo/ui/Card';
import { Button } from '@tricigo/ui/Button';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { useTranslation } from '@tricigo/i18n';
import { lostItemService } from '@tricigo/api';
import { useDriverStore } from '@/stores/driver.store';
import { useAuthStore } from '@/stores/auth.store';
import { TintedCard } from '@tricigo/ui/TintedCard';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '@tricigo/theme';
import { formatCUP } from '@tricigo/utils';
import type { LostItem } from '@tricigo/types';

const CATEGORY_ICONS: Record<string, keyof typeof Ionicons.glyphMap> = {
  phone: 'phone-portrait-outline',
  wallet: 'wallet-outline',
  bag: 'bag-handle-outline',
  clothing: 'shirt-outline',
  electronics: 'laptop-outline',
  documents: 'document-text-outline',
  keys: 'key-outline',
  other: 'help-circle-outline',
};

// A ride id is a uuid. Anything else is a broken link: nothing is read.
const RIDE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A report the support team closed, or one already returned, takes no answer,
// even if the driver never answered it (00673 closes without one).
const NO_ANSWER_STATUSES: ReadonlySet<LostItem['status']> = new Set(['returned', 'closed']);

function canAnswer(item: LostItem): boolean {
  return item.driver_found === null && !NO_ANSWER_STATUSES.has(item.status);
}

type ReadState = 'loading' | 'failed' | 'ready';

/**
 * The driver's answer to a report. Writes only while the report takes an
 * answer: a closed or returned report, or one already answered, is never
 * written, whatever the screen drew. Returns the updated report, or null when
 * nothing was written.
 */
export async function answerLostItem(
  item: LostItem | null,
  userId: string | null | undefined,
  found: boolean,
  response: string,
): Promise<LostItem | null> {
  if (!item || !userId || !canAnswer(item)) return null;
  return lostItemService.driverRespond(item.id, userId, found, response.trim() || undefined);
}

// Every state of the screen keeps the header, so Back works while a read is
// pending, after it fails and on a retry.
function Frame({ title, scroll, children }: { title: string; scroll?: boolean; children: React.ReactNode }) {
  return (
    <Screen scroll={scroll} bg="lightPrimary" statusBarStyle="dark-content" padded>
      <View className="pt-4 pb-8">
        <ScreenHeader title={title} onBack={() => router.back()} />
        {children}
      </View>
    </Screen>
  );
}

export default function DriverLostItemScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation('driver');
  const rideId = typeof id === 'string' && RIDE_ID_RE.test(id) ? id : null;

  if (!rideId) {
    return (
      <Frame title="">
        <Text variant="body" color="primary" className="opacity-50">
          {t('lost_found.invalid_trip')}
        </Text>
      </Frame>
    );
  }

  // Keyed by trip: a screen kept mounted while the trip changes starts empty,
  // without the previous report, draft or return details.
  return <LostItemDetail key={rideId} rideId={rideId} />;
}

function LostItemDetail({ rideId }: { rideId: string }) {
  const { t } = useTranslation('driver');
  const user = useAuthStore((s) => s.user);

  const [item, setItem] = useState<LostItem | null>(null);
  const [readState, setReadState] = useState<ReadState>('loading');
  const [attempt, setAttempt] = useState(0);
  const reading = useRef(true);
  const mounted = useRef(true);

  // Response form
  const [response, setResponse] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Return arrangement form
  const [returnFee, setReturnFee] = useState('');
  const [returnLocation, setReturnLocation] = useState('');
  const [returnNotes, setReturnNotes] = useState('');

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    reading.current = true;

    async function load() {
      try {
        const data = await lostItemService.getLostItemByRide(rideId);
        if (cancelled) return;
        setItem(data);
        setReadState('ready');
      } catch (err) {
        console.error('Error loading lost item for ride', rideId, err);
        if (!cancelled) setReadState('failed');
      } finally {
        if (!cancelled) reading.current = false;
      }
    }

    load();
    return () => { cancelled = true; };
  }, [rideId, attempt]);

  // Reads the same trip again. Only one read at a time, and never a write.
  const retry = useCallback(() => {
    if (reading.current) return;
    reading.current = true;
    setReadState('loading');
    setAttempt((n) => n + 1);
  }, []);

  const handleRespond = async (found: boolean) => {
    setSubmitting(true);
    try {
      const updated = await answerLostItem(item, user?.id, found, response);
      if (updated && mounted.current) setItem(updated);
    } catch (err: any) {
      Alert.alert(t('common.error'), err?.message ?? t('common.error', { defaultValue: 'Error' }));
    } finally {
      if (mounted.current) setSubmitting(false);
    }
  };

  const handleArrangeReturn = async () => {
    if (!item) return;
    setSubmitting(true);
    try {
      const updated = await lostItemService.arrangeReturn(item.id, {
        return_fee_cup: returnFee ? parseInt(returnFee, 10) : undefined,
        return_location: returnLocation.trim() || undefined,
        return_notes: returnNotes.trim() || undefined,
      });
      if (mounted.current) setItem(updated);
    } catch (err: any) {
      Alert.alert(t('common.error'), err?.message ?? t('common.error', { defaultValue: 'Error' }));
    } finally {
      if (mounted.current) setSubmitting(false);
    }
  };

  const handleMarkReturned = async () => {
    if (!item || !user?.id) return;
    setSubmitting(true);
    try {
      const updated = await lostItemService.markReturned(item.id, user.id);
      if (mounted.current) setItem(updated);
    } catch (err: any) {
      Alert.alert(t('common.error'), err?.message ?? t('common.error', { defaultValue: 'Error' }));
    } finally {
      if (mounted.current) setSubmitting(false);
    }
  };

  if (readState === 'loading') {
    return (
      <Frame title="">
        <View className="items-center justify-center py-20">
          <ActivityIndicator size="large" color={colors.brand.orange} />
        </View>
      </Frame>
    );
  }

  if (readState === 'failed') {
    return (
      <Frame title="">
        <Text variant="body" color="primary" className="opacity-50 mb-4">
          {t('lost_found.load_error')}
        </Text>
        <Button
          title={t('common:retry')}
          variant="primary"
          size="md"
          fullWidth
          onPress={retry}
        />
      </Frame>
    );
  }

  if (!item) {
    return (
      <Frame title="">
        <Text variant="body" color="primary" className="opacity-50">
          {t('lost_found.no_items')}
        </Text>
      </Frame>
    );
  }

  const showAnswerForm = canAnswer(item);
  const isFound = item.driver_found === true;
  const canArrangeReturn = isFound && item.status === 'found';
  const canMarkReturned = item.status === 'return_arranged';
  const isResolved = item.status === 'returned' || item.status === 'closed';

  return (
    <Frame title={t('lost_found.title')} scroll>

      {/* Item info */}
      <Card theme="light" variant="filled" padding="md" className="bg-white mb-4">
        <View className="flex-row items-center mb-3">
          <View className="w-10 h-10 rounded-full bg-amber-100 items-center justify-center mr-3">
            <Ionicons
              name={CATEGORY_ICONS[item.category] ?? 'help-circle-outline'}
              size={20}
              color={colors.warning.DEFAULT}
            />
          </View>
          <View className="flex-1">
            <Text variant="label" color="primary">{t(`lost_found.item_category`)}</Text>
            <Text variant="bodySmall" color="primary" className="opacity-70">
              {t(`lost_found.status_${item.status}`)}
            </Text>
          </View>
        </View>

        <Text variant="caption" color="primary" className="opacity-50 mb-1">
          {t('lost_found.item_description')}
        </Text>
        <Text variant="body" color="primary">{item.description}</Text>
      </Card>

      {/* Driver response section (not yet responded) */}
      {showAnswerForm && (
        <Card theme="light" variant="filled" padding="md" className="bg-white mb-4">
          <Text variant="label" color="primary" className="mb-3">
            {t('lost_found.respond')}
          </Text>

          <TextInput
            className="border border-[#E2E8F0] rounded-xl px-4 py-3 text-base min-h-[80px] mb-4 text-neutral-900 bg-white"
            placeholder={t('lost_found.response_placeholder')}
            placeholderTextColor="#666"
            value={response}
            onChangeText={setResponse}
            multiline
            textAlignVertical="top"
          />

          <View className="flex-row gap-3">
            <View className="flex-1">
              <Button
                title={t('lost_found.found_item')}
                variant="primary"
                size="md"
                fullWidth
                onPress={() => handleRespond(true)}
                disabled={submitting}
              />
            </View>
            <View className="flex-1">
              <Button
                title={t('lost_found.not_found_item')}
                variant="outline"
                size="md"
                fullWidth
                onPress={() => handleRespond(false)}
                disabled={submitting}
              />
            </View>
          </View>
        </Card>
      )}

      {/* Arrange return (item found, not yet arranged) */}
      {canArrangeReturn && (
        <Card theme="light" variant="filled" padding="md" className="bg-white mb-4">
          <Text variant="label" color="primary" className="mb-3">
            {t('lost_found.arrange_return')}
          </Text>

          <Text variant="caption" color="primary" className="opacity-50 mb-1">
            {t('lost_found.return_fee_label')}
          </Text>
          <TextInput
            className="border border-[#E2E8F0] rounded-xl px-4 py-3 text-base mb-3 text-neutral-900 bg-white"
            placeholder="0"
            placeholderTextColor="#666"
            value={returnFee}
            onChangeText={setReturnFee}
            keyboardType="numeric"
          />

          <Text variant="caption" color="primary" className="opacity-50 mb-1">
            {t('lost_found.return_location_label')}
          </Text>
          <TextInput
            className="border border-[#E2E8F0] rounded-xl px-4 py-3 text-base mb-3 text-neutral-900 bg-white"
            placeholder={t('lost_found.return_location_label')}
            placeholderTextColor="#666"
            value={returnLocation}
            onChangeText={setReturnLocation}
          />

          <Text variant="caption" color="primary" className="opacity-50 mb-1">
            {t('lost_found.return_notes_label')}
          </Text>
          <TextInput
            className="border border-[#E2E8F0] rounded-xl px-4 py-3 text-base min-h-[60px] mb-4 text-neutral-900 bg-white"
            placeholder={t('lost_found.return_notes_label')}
            placeholderTextColor="#666"
            value={returnNotes}
            onChangeText={setReturnNotes}
            multiline
            textAlignVertical="top"
          />

          <Button
            title={t('lost_found.arrange_return')}
            variant="primary"
            size="lg"
            fullWidth
            onPress={handleArrangeReturn}
            disabled={submitting}
          />
        </Card>
      )}

      {/* Mark returned button */}
      {canMarkReturned && (
        <Card theme="light" variant="filled" padding="md" className="bg-white mb-4">
          {item.return_location && (
            <View className="mb-3">
              <Text variant="caption" color="primary" className="opacity-50">
                {t('lost_found.return_location_label')}
              </Text>
              <Text variant="body" color="primary">{item.return_location}</Text>
            </View>
          )}
          {item.return_fee_cup != null && item.return_fee_cup > 0 && (
            <View className="mb-3">
              <Text variant="caption" color="primary" className="opacity-50">
                {t('lost_found.return_fee_label')}
              </Text>
              <Text variant="body" color="accent">{formatCUP(item.return_fee_cup)}</Text>
            </View>
          )}
          <Button
            title={t('lost_found.mark_returned')}
            variant="primary"
            size="lg"
            fullWidth
            onPress={handleMarkReturned}
            disabled={submitting}
          />
        </Card>
      )}

      {/* Resolved status */}
      {isResolved && (
        <TintedCard className="bg-green-50 border border-green-200 shadow-sm mb-4">
          <Text variant="body" color="primary" className="font-semibold">
            ✓ {t(`lost_found.status_${item.status}`)}
          </Text>
        </TintedCard>
      )}
    </Frame>
  );
}
