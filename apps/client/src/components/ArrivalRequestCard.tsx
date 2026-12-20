// TG-160: the driver asks the booking customer to confirm an arrival the GPS places 100 to
// 500 m away. The answer is bound to the request's UUID (00783); a saved "No lo veo" stays on
// screen until the rider explicitly reverses it. Without 00783 only the old "Sí" works, and a
// "No" is never presented as saved.
import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Toast from 'react-native-toast-message';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { rideService } from '@tricigo/api';
import type { Ride } from '@tricigo/types';
import { riderArrivalPrompt, riderArrivalPromptKey, rideWithArrivalAnswer } from '@tricigo/utils';
import { useRideStore } from '@/stores/ride.store';

const STALE_CODES = new Set(['ARRIVAL_REQUEST_CHANGED', 'ARRIVAL_REFUSAL_CHANGED', 'ARRIVAL_REQUEST_ALREADY_ANSWERED']);

interface Props {
  ride: Ride;
  userId: string | null | undefined;
  driverName: string | null | undefined;
  isDark: boolean;
}

export function ArrivalRequestCard({ ride, userId, driverName, isDark }: Props) {
  const { t } = useTranslation('rider');
  const prompt = riderArrivalPrompt(ride);
  const promptKey = riderArrivalPromptKey(prompt);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  // A failure belongs to the question it was about.
  const [failure, setFailure] = useState<{ key: string; text: string } | null>(null);
  useEffect(() => { setFailure((f) => (f && f.key !== promptKey ? null : f)); }, [promptKey]);

  if (prompt.kind === 'none') return null;
  const guest = ride.requester_rides_along === false;
  const destination = prompt.kind !== 'legacy' && prompt.target === 'destination';

  const refresh = async () => {
    if (!userId) return;
    try {
      const fresh = await rideService.getRideById(ride.id, userId);
      if (fresh) useRideStore.getState().updateRideFromRealtime(fresh);
    } catch { /* the 3 s poll catches up */ }
  };

  const answer = async (confirm: boolean) => {
    if (busyRef.current) return;
    if (prompt.kind === 'legacy' && !confirm) {
      // The server cannot save a refusal: say so, never "saved".
      setFailure({ key: promptKey, text: t('ride.arrival_no_not_sent') });
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setFailure(null);
    try {
      const result = await rideService.respondDriverArrival(ride.id, {
        requestId: prompt.kind === 'legacy' ? null : prompt.requestId,
        confirm,
        reversesRejectionId: prompt.kind === 'rejected' ? prompt.rejectionId : null,
      });
      if (!result.legacy) {
        const held = useRideStore.getState().activeRide;
        if (held && held.id === ride.id) useRideStore.getState().updateRideFromRealtime(rideWithArrivalAnswer(held, result));
      }
      if (confirm) Toast.show({ type: 'success', text1: t('ride.gps_check_thanks', { defaultValue: 'Gracias, confirmado' }) });
      await refresh();
    } catch (err) {
      const code = (err as { code?: string }).code ?? '';
      if (STALE_CODES.has(code)) {
        setFailure({ key: promptKey, text: t('ride.arrival_request_changed') });
        await refresh();
      } else if (code === 'ARRIVAL_RESPONSE_UNAVAILABLE') {
        setFailure({ key: promptKey, text: t('ride.arrival_no_not_sent') });
      } else {
        setFailure({ key: promptKey, text: t('ride.arrival_answer_failed') });
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const title = destination ? t('ride.arrival_destination_title') : t('ride.gps_check_title', { defaultValue: '¿Tu conductor está aquí?' });
  const body = guest
    ? (destination ? t('guest_ride.confirm_destination') : t('guest_ride.confirm_arrival'))
    : destination ? null : t('ride.gps_check_body', {
      driverName: driverName ?? t('ride.your_driver', { defaultValue: 'Tu conductor' }),
      distance: ride.gps_check_distance_m ?? '?',
    });
  const yesLabel = guest
    ? (destination ? t('guest_ride.destination_yes') : t('guest_ride.arrival_yes'))
    : destination ? t('ride.arrival_destination_yes') : t('ride.gps_check_yes', { defaultValue: 'Sí, lo veo' });
  const noLabel = guest
    ? t('guest_ride.arrival_no')
    : destination ? t('ride.arrival_destination_no') : t('ride.gps_check_no', { defaultValue: 'No lo veo' });

  return (
    <View
      testID="arrival-request-card"
      style={{
        marginHorizontal: 16, marginTop: 12, marginBottom: 8, padding: 16, borderRadius: 16,
        backgroundColor: isDark ? 'rgba(255,77,0,0.12)' : '#FFF5F0', borderWidth: 1, borderColor: '#FF4D00',
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
        <Ionicons name="navigate-circle" size={20} color="#FF4D00" />
        <Text variant="body" style={{ fontWeight: '700', marginLeft: 8 }}>{title}</Text>
      </View>
      {body ? <Text variant="caption" color="secondary" className="mb-3">{body}</Text> : null}
      {prompt.kind === 'rejected' ? (
        <Text variant="caption" color="secondary" className="mb-3" accessibilityLiveRegion="polite">
          {t(prompt.target === 'destination' ? 'ride.arrival_refusal_saved_destination' : 'ride.arrival_refusal_saved_pickup')}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button title={yesLabel} size="md" disabled={busy} onPress={() => { void answer(true); }} style={{ flex: 1 }} />
        {prompt.kind !== 'rejected' ? (
          <Button title={noLabel} variant="outline" size="md" disabled={busy} onPress={() => { void answer(false); }} style={{ flex: 1 }} />
        ) : null}
      </View>
      {failure && failure.key === promptKey ? (
        <Text variant="caption" color="error" className="mt-2" accessibilityLiveRegion="polite">{failure.text}</Text>
      ) : null}
    </View>
  );
}
