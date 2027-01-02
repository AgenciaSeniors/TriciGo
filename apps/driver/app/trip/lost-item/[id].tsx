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
import { useAuthStore } from '@/stores/auth.store';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { TintedCard } from '@tricigo/ui/TintedCard';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '@tricigo/theme';
import { formatCUP } from '@tricigo/utils';
import type { LostItem } from '@tricigo/types';
import { oneLineText } from '@tricigo/ui/oneLineText';

/** `py-3` and its border. */
const oneLine = oneLineText(23);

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

const STATUS_ORDER: Record<LostItem['status'], number> = {
  reported: 0,
  driver_notified: 1,
  found: 2,
  not_found: 2,
  return_arranged: 3,
  returned: 4,
  closed: 4,
};

// Postgres can distinguish updates within the same millisecond.
function timestampMicros(value: string): number {
  if (!value) return 0;
  const fraction = value.match(/\.(\d+)/)?.[1] ?? '';
  const wholeSecondMs = Date.parse(value.replace(/\.\d+/, ''));
  return wholeSecondMs * 1000 + Number(fraction.padEnd(6, '0').slice(0, 6));
}

function shouldShowReport(shown: LostItem, next: LostItem): boolean {
  if (shown.id !== next.id) {
    if (!shown.created_at || !next.created_at) return true;
    return timestampMicros(next.created_at) > timestampMicros(shown.created_at);
  }
  if (NO_ANSWER_STATUSES.has(shown.status) && !NO_ANSWER_STATUSES.has(next.status)) return false;
  const delta = timestampMicros(next.updated_at) - timestampMicros(shown.updated_at);
  if (delta) return delta > 0;
  return STATUS_ORDER[next.status] >= STATUS_ORDER[shown.status];
}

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
// The page follows the theme, like its texts and the shared header: on the
// fixed light page (lightPrimary) a saved dark theme drew them light on light.
function Frame({ title, scroll, children }: { title: string; scroll?: boolean; children: React.ReactNode }) {
  return (
    <Screen scroll={scroll} bg="cuban" padded>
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
        <Text variant="body" color="secondary">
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
  const reading = useRef(true);
  const mounted = useRef(true);
  // Only empty responses, errors and the pending flag depend on request order.
  const seq = useRef(0);

  // Response form
  const [response, setResponse] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Return arrangement form
  const [returnFee, setReturnFee] = useState('');
  const [returnLocation, setReturnLocation] = useState('');
  const [returnNotes, setReturnNotes] = useState('');

  // The drafts belong to one report. A trip can have a closed report and a
  // newer one (00041 only keeps one open per trip), so a read on focus can
  // bring another report: its drafts start empty, in the same update that
  // shows it, and nothing typed for the first report can be sent to the second.
  const draftsOf = useRef<string | null>(null);
  const shown = useRef<LostItem | null>(null);
  const showReport = useCallback((next: LostItem | null) => {
    if (shown.current && next && !shouldShowReport(shown.current, next)) return false;
    shown.current = next;
    const nextId = next?.id ?? null;
    if (nextId !== draftsOf.current) {
      draftsOf.current = nextId;
      setResponse('');
      setReturnFee('');
      setReturnLocation('');
      setReturnNotes('');
    }
    setItem(next);
    return true;
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // One read at a time. `refresh` keeps what is shown when it fails: only a
  // first read or a retry says the read failed.
  const read = useCallback(async (mode: 'show' | 'refresh') => {
    const mine = ++seq.current;
    reading.current = true;
    try {
      const data = await lostItemService.getLostItemByRide(rideId);
      if (!mounted.current) return;
      if (!data && mine !== seq.current) return;
      showReport(data);
      setReadState('ready');
    } catch (err) {
      console.error('Error loading lost item for ride', rideId, err);
      if (mounted.current && mine === seq.current && mode === 'show' && !shown.current) {
        setReadState('failed');
      }
    } finally {
      if (mine === seq.current) reading.current = false;
    }
  }, [rideId, showReport]);

  useEffect(() => {
    read('show');
  }, [read]);

  // Reads the same trip again. Only one read at a time, and never a write.
  const retry = useCallback(() => {
    if (reading.current) return;
    reading.current = true;
    setReadState('loading');
    read('show');
  }, [read]);

  // Support can close the report while the driver is elsewhere: read it again
  // on focus and on return to the foreground, unless a read is under way.
  const refresh = useCallback(() => {
    if (reading.current) return;
    read('refresh');
  }, [read]);
  useRefreshOnFocus(refresh);

  // A pending read may still bring a newer row, but its empty result or
  // failure must never clear a confirmed write. The answer belongs to the
  // report it was written to: only a read brings another report of the trip,
  // and only a newer one, so once it is on screen the late answer is dropped,
  // whatever its dates say. For the report on screen it goes through the same
  // comparison as a read: an answer older than what is shown is dropped too.
  const showWritten = (updated: LostItem) => {
    if (shown.current && shown.current.id !== updated.id) return;
    if (!showReport(updated)) return;
    seq.current += 1;
    reading.current = false;
    setReadState('ready');
  };

  const handleRespond = async (found: boolean) => {
    const target = item?.id;
    setSubmitting(true);
    try {
      const updated = await answerLostItem(item, user?.id, found, response);
      if (updated && mounted.current) showWritten(updated);
    } catch {
      // A failure that arrives after the screen left (another trip, Back,
      // another report of the trip) says nothing on the screen now shown.
      if (mounted.current && shown.current?.id === target) {
        Alert.alert(t('common.error'), t('lost_found.submission_failed'));
      }
    } finally {
      if (mounted.current) setSubmitting(false);
    }
  };

  const handleArrangeReturn = async () => {
    if (!item) return;
    const target = item.id;
    setSubmitting(true);
    try {
      const updated = await lostItemService.arrangeReturn(item.id, {
        return_fee_cup: returnFee ? parseInt(returnFee, 10) : undefined,
        return_location: returnLocation.trim() || undefined,
        return_notes: returnNotes.trim() || undefined,
      });
      if (mounted.current) showWritten(updated);
    } catch {
      // A failure that arrives after the screen left (another trip, Back,
      // another report of the trip) says nothing on the screen now shown.
      if (mounted.current && shown.current?.id === target) {
        Alert.alert(t('common.error'), t('lost_found.submission_failed'));
      }
    } finally {
      if (mounted.current) setSubmitting(false);
    }
  };

  const handleMarkReturned = async () => {
    if (!item || !user?.id) return;
    const target = item.id;
    setSubmitting(true);
    try {
      const updated = await lostItemService.markReturned(item.id, user.id);
      if (mounted.current) showWritten(updated);
    } catch {
      // A failure that arrives after the screen left (another trip, Back,
      // another report of the trip) says nothing on the screen now shown.
      if (mounted.current && shown.current?.id === target) {
        Alert.alert(t('common.error'), t('lost_found.submission_failed'));
      }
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
        <Text variant="body" color="secondary" className="mb-4">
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
        <Text variant="body" color="secondary">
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

  const category = Object.prototype.hasOwnProperty.call(CATEGORY_ICONS, item.category) ? item.category : 'other';

  return (
    <Frame title={t('lost_found.title')} scroll>

      {/* Item info */}
      <Card variant="outlined" padding="md" className="mb-4">
        <View className="flex-row items-center mb-3">
          <View className="w-10 h-10 rounded-full bg-amber-100 items-center justify-center mr-3">
            <Ionicons
              name={CATEGORY_ICONS[category] ?? 'help-circle-outline'}
              size={20}
              color={colors.warning.DEFAULT}
            />
          </View>
          <View className="flex-1">
            <Text variant="label" color="primary">
              {t('lost_found.item_category')}{': '}
              {t(`lost_found.category_${category}`, { ns: 'rider' })}
            </Text>
            <Text variant="bodySmall" color="secondary">
              {t(`lost_found.status_${item.status}`)}
            </Text>
          </View>
        </View>

        <Text variant="caption" color="secondary" className="mb-1">
          {t('lost_found.item_description')}
        </Text>
        <Text variant="body" color="primary">{item.description}</Text>
      </Card>

      {/* Driver response section (not yet responded) */}
      {showAnswerForm && (
        <Card variant="outlined" padding="md" className="mb-4">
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
        <Card variant="outlined" padding="md" className="mb-4">
          <Text variant="label" color="primary" className="mb-3">
            {t('lost_found.arrange_return')}
          </Text>

          <Text variant="caption" color="secondary" className="mb-1">
            {t('lost_found.return_fee_label')}
          </Text>
          <TextInput
            className={`border border-[#E2E8F0] rounded-xl px-4 py-3 ${oneLine.className} mb-3 text-neutral-900 bg-white`}
            style={oneLine.style}
            placeholder="0"
            placeholderTextColor="#666"
            value={returnFee}
            // Whole CUP, as in a gift: "1,500" was read as 1.
            onChangeText={(v) => setReturnFee(v.replace(/[^0-9]/g, ''))}
            keyboardType="numeric"
          />

          <Text variant="caption" color="secondary" className="mb-1">
            {t('lost_found.return_location_label')}
          </Text>
          <TextInput
            className={`border border-[#E2E8F0] rounded-xl px-4 py-3 ${oneLine.className} mb-3 text-neutral-900 bg-white`}
            style={oneLine.style}
            placeholder={t('lost_found.return_location_label')}
            placeholderTextColor="#666"
            value={returnLocation}
            onChangeText={setReturnLocation}
          />

          <Text variant="caption" color="secondary" className="mb-1">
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
        <Card variant="outlined" padding="md" className="mb-4">
          {item.return_location && (
            <View className="mb-3">
              <Text variant="caption" color="secondary">
                {t('lost_found.return_location_label')}
              </Text>
              <Text variant="body" color="primary">{item.return_location}</Text>
            </View>
          )}
          {item.return_fee_cup != null && item.return_fee_cup > 0 && (
            <View className="mb-3">
              <Text variant="caption" color="secondary">
                {t('lost_found.return_fee_label')}
              </Text>
              <Text variant="body" color="primary">{formatCUP(item.return_fee_cup)}</Text>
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
        <TintedCard className="bg-green-50 border border-green-200 dark:bg-green-950 dark:border-green-800 shadow-sm mb-4">
          <Text variant="body" color="primary" className="font-semibold">
            ✓ {t(`lost_found.status_${item.status}`)}
          </Text>
        </TintedCard>
      )}
    </Frame>
  );
}
