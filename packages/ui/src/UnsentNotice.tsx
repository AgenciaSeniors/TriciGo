// ============================================================
// TriciGo — "We could not send this" (TG-334)
//
// Work kept without a connection (a rating, a support ticket) that the server
// then rejected for good. It is no longer pending, so the offline banner has
// nothing to show for it: this notice stays, online and after a restart, until
// the person sends it again or discards it. It never shows what they wrote.
// ============================================================

import React, { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  discardFailedMutation,
  getFailedMutations,
  onQueueChange,
  retryFailedMutation,
  type QueuedMutation,
} from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { getOfflineUnsentKey } from '@tricigo/utils/offlineLabels';
import { Text } from './Text';

// The amber of the offline banner with its dark ink (5.9:1), in both themes: the phone's clock
// sits on it with either ink.
const AMBER = '#ca8a04';
const INK = '#1a1a1a';

export interface UnsentNoticeProps {
  /** Room for the phone's status bar when nothing above the notice leaves it. */
  topInset?: number;
}

export function UnsentNotice({ topInset = 0 }: UnsentNoticeProps) {
  const { t } = useTranslation('common');
  const [failed, setFailed] = useState<QueuedMutation[]>(getFailedMutations);

  useEffect(() => {
    // The stored queue can load between the first draw and this effect.
    setFailed(getFailedMutations());
    return onQueueChange((_waiting, _status, now = []) => setFailed(now));
  }, []);

  if (failed.length === 0) return null;

  return (
    <View style={{ backgroundColor: AMBER, paddingTop: topInset }} accessibilityLiveRegion="polite">
      {failed.map((mutation) => (
        <View key={mutation.id} style={{ paddingHorizontal: 16, paddingTop: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Ionicons name="alert-circle-outline" size={18} color={INK} />
            <Text variant="bodySmall" className="font-semibold" style={{ color: INK, flex: 1 }}>
              {t(getOfflineUnsentKey(mutation.action))}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 24 }}>
            <Pressable
              onPress={() => { void discardFailedMutation(mutation.id); }}
              accessibilityRole="button"
              style={{ minHeight: 44, justifyContent: 'center' }}
            >
              <Text variant="bodySmall" style={{ color: INK }}>{t('offline_banner.discard')}</Text>
            </Pressable>
            <Pressable
              onPress={() => { void retryFailedMutation(mutation.id); }}
              accessibilityRole="button"
              style={{ minHeight: 44, justifyContent: 'center' }}
            >
              <Text variant="bodySmall" className="font-semibold" style={{ color: INK }}>{t('retry')}</Text>
            </Pressable>
          </View>
        </View>
      ))}
    </View>
  );
}
