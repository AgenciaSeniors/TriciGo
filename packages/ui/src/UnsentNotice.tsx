// ============================================================
// TriciGo — "We could not send this" (TG-334)
//
// Work kept without a connection (a rating, a support ticket) that the server
// then rejected for good. It is no longer pending, so the offline banner has
// nothing to show for it: this notice stays, online and after a restart, until
// the person sends it again or discards it. It never shows what they wrote.
// ============================================================

import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  discardFailedMutation,
  getFailedMutations,
  onQueueChange,
  retryFailedMutation,
  type QueuedMutation,
} from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { colors } from '@tricigo/theme';
import { getOfflineUnsentKey } from '@tricigo/utils/offlineLabels';
import { formatTimestamp } from '@tricigo/utils/date';
import { Text } from './Text';

// The brand surface of the toasts and of the arrival banner (TG-103), in both themes: Trici Black
// with a Go Orange leading bar and icon. It follows the toast that said "Ticket guardado", so it
// looks like it. On #111111: title 18.9:1, "Descartar" 14.9:1, "Reintentar" 5.7:1.
const SURFACE = colors.brand.black;
const ACCENT = colors.brand.orange;
const TITLE = colors.brand.white;
const QUIET = colors.neutral[200];
// Behind the phone's clock where each screen picks its own ink. Android draws the dark icons at 60 %
// black: on #757575 they were 2.91:1 on the phone. No gray gives both inks more than this one, 3.45:1.
const ANY_INK = '#8A8A8A';

// Several failures scroll inside this much of the screen, and the page below stays usable. One fits
// whole here with the largest letter, unless it also says that it could not be discarded.
const MAX_SCREEN_SHARE = 0.4;
const ONE_NOTICE = 198;

export interface UnsentNoticeProps {
  /** Room for the phone's status bar when nothing above the notice leaves it. */
  topInset?: number;
  /** What is painted there. By default, a gray the clock reads on in black or white. */
  insetColor?: string;
}

export function UnsentNotice({ topInset = 0, insetColor = ANY_INK }: UnsentNoticeProps) {
  const { t } = useTranslation('common');
  const [failed, setFailed] = useState<QueuedMutation[]>(getFailedMutations);
  const { height } = useWindowDimensions();
  // The phone could not take this one out: the notice stays, and says it.
  const [kept, setKept] = useState<string | null>(null);

  useEffect(() => {
    // The stored queue can load between the first draw and this effect.
    setFailed(getFailedMutations());
    return onQueueChange((_waiting, _status, now = []) => setFailed(now));
  }, []);

  if (failed.length === 0) return null;

  return (
    <View style={{ backgroundColor: insetColor, paddingTop: topInset }} accessibilityLiveRegion="polite">
      <ScrollView
        testID="unsent-work"
        style={{ maxHeight: Math.max(ONE_NOTICE, Math.round(height * MAX_SCREEN_SHARE)), flexGrow: 0 }}
        // The first tap reaches the button also with the keyboard open.
        keyboardShouldPersistTaps="handled"
        // It says there is more below without having to touch it.
        persistentScrollbar
        indicatorStyle="white"
      >
        {failed.map((mutation, index) => (
          <View
            key={mutation.id}
            style={{
              backgroundColor: SURFACE, borderLeftWidth: 4, borderLeftColor: ACCENT, paddingLeft: 12, paddingRight: 16, paddingTop: 8,
              ...(index > 0 && { borderTopWidth: 1, borderTopColor: colors.border.default }),
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Ionicons name="alert-circle" size={18} color={ACCENT} />
              <Text variant="bodySmall" className="font-semibold" style={{ color: TITLE, flex: 1 }}>
                {t(getOfflineUnsentKey(mutation.action))}
              </Text>
            </View>
            {/* Several can be of the same kind: this tells them apart without showing what was written. */}
            <Text variant="bodySmall" style={{ color: QUIET, marginLeft: 26 }}>
              {t('offline_banner.unsent_written', { date: formatTimestamp(new Date(mutation.timestamp), 'absolute') })}
            </Text>
            {kept === mutation.id && (
              <Text variant="bodySmall" style={{ color: QUIET, marginLeft: 26 }}>{t('offline_banner.discard_failed')}</Text>
            )}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', columnGap: 24 }}>
              <Pressable
                onPress={() => {
                  void discardFailedMutation(mutation.id).then((discarded) => setKept(discarded ? null : mutation.id));
                }}
                accessibilityRole="button"
                style={{ minHeight: 44, justifyContent: 'center' }}
              >
                <Text variant="bodySmall" style={{ color: QUIET }}>{t('offline_banner.discard')}</Text>
              </Pressable>
              <Pressable
                onPress={() => { void retryFailedMutation(mutation.id); }}
                accessibilityRole="button"
                style={{ minHeight: 44, justifyContent: 'center' }}
              >
                <Text variant="bodySmall" className="font-semibold" style={{ color: ACCENT }}>{t('retry')}</Text>
              </Pressable>
            </View>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}
