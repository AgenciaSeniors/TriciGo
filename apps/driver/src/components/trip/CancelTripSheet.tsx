// ============================================================
// The driver's "Cancelar viaje" sheet (00726, TG-64), in two steps:
//   1. why: the reasons (DRIVER_CANCELLATION_REASONS);
//   2. what happens (preview_driver_cancellation), an optional text (required for "Otro
//      motivo") and the confirmation.
// "El pasajero no apareció" is not in the list: the trip screen offers it as its own button after
// 5 minutes at the pickup, which opens this sheet on that reason (initialReason): the server only
// takes it as a no-show when the driver arrived, waited and was near the pickup.
// A verdict that changes by itself (the grace window ends, the no-show wait is over) comes with
// changes_at, and the sheet asks again then: it never shows a promise the server would not keep.
// "Cancelar viaje" waits for the verdict of the chosen reason: it is off while the verdict loads and
// again from changes_at until the new one comes, so the driver never confirms on a consequence
// they have not seen or that expired. An answer whose changes_at already passed when it arrives is
// not shown: the sheet asks again. A verdict that fails, takes over PREVIEW_TIMEOUT_MS, or keeps
// arriving expired, is unknown: no line, and the driver can cancel.
// ============================================================

import React, { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { rideService, serverNowMs } from '@tricigo/api';
import { formatTime } from '@tricigo/utils';
import { midnightEmber } from '@tricigo/theme';
import {
  DRIVER_CANCEL_NOTE_MAX,
  DRIVER_CANCELLATION_REASONS,
  type CancellationReasonCode,
  type DriverCancellationPreview,
} from '@tricigo/types';
import { cancelConsequence, cancelNoteRequired, canSendCancellation } from '@/utils/cancelConsequence';

/** Fallback labels; i18n `trip.cancel_reason_<code>` wins when present. */
export const DRIVER_REASON_LABELS: Record<CancellationReasonCode, string> = {
  too_far: 'La recogida está muy lejos',
  accepted_by_mistake: 'Acepté por error',
  rider_asked: 'El pasajero me pidió cancelar',
  cant_find_rider: 'No encuentro al pasajero o la dirección está mal',
  breakdown: 'Avería / problema mecánico',
  safety: 'Seguridad / incomodidad',
  emergency: 'Emergencia',
  changed_plans: 'Cambio de planes',
  other: 'Otro motivo',
  // Not in the driver's list, but typed for completeness.
  no_show: 'El pasajero no apareció',
  driver_delay: 'Demora',
  wrong_price: 'Precio incorrecto',
  passenger_gone: 'El pasajero no está',
};

interface Props {
  visible: boolean;
  rideId: string;
  /** The reason to open on (step 2), or null for the list. */
  initialReason?: CancellationReasonCode | null;
  onClose: () => void;
  onConfirm: (reason: CancellationReasonCode, note: string | null) => void;
}

const c = midnightEmber;

/** After this long without an answer the verdict counts as unknown and the driver can cancel. */
export const PREVIEW_TIMEOUT_MS = 10_000;
/** An answer that arrives already expired is asked again this much later... */
export const PREVIEW_RECHECK_MS = 1_000;
/** ...up to this many times in a row; then the verdict counts as unknown. */
export const PREVIEW_MAX_STALE = 3;

/** True when the verdict says it changes at a moment the server's clock has already passed. */
function expired(p: DriverCancellationPreview | null | undefined): boolean {
  if (!p?.changes_at) return false;
  const at = Date.parse(p.changes_at);
  return Number.isFinite(at) && at <= serverNowMs();
}

export function CancelTripSheet({ visible, rideId, initialReason = null, onClose, onConfirm }: Props) {
  const { t } = useTranslation('driver');
  const [reason, setReason] = useState<CancellationReasonCode | null>(null);
  const [note, setNote] = useState('');
  // undefined: loading; null: unknown (no line shown).
  const [preview, setPreview] = useState<DriverCancellationPreview | null | undefined>(undefined);
  const request = useRef(0);

  const label = (code: CancellationReasonCode) =>
    t(`trip.cancel_reason_${code}`, { defaultValue: DRIVER_REASON_LABELS[code] });

  // Asks the server what cancelling with this reason does. The line goes back to "Revisando…" (and
  // the button off) until the answer comes: a new reason, and a verdict that expired, both start
  // over. No answer in PREVIEW_TIMEOUT_MS counts as unknown. An answer that is already expired when
  // it arrives is dropped and asked again; after PREVIEW_MAX_STALE of those it counts as unknown.
  const askPreview = (code: CancellationReasonCode, stale = 0) => {
    setPreview(undefined);
    const id = ++request.current;
    let done = false;
    const settle = (p: DriverCancellationPreview | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (request.current !== id) return;
      if (expired(p)) {
        if (stale + 1 < PREVIEW_MAX_STALE) {
          setTimeout(() => {
            if (request.current === id) askPreview(code, stale + 1);
          }, PREVIEW_RECHECK_MS);
          return;
        }
        setPreview(null);
        return;
      }
      setPreview(p);
    };
    const timer = setTimeout(() => settle(null), PREVIEW_TIMEOUT_MS);
    rideService.previewDriverCancellation(rideId, code).then(settle, () => settle(null));
  };

  const pick = (code: CancellationReasonCode) => {
    setReason(code);
    askPreview(code);
  };

  // A closed sheet starts over the next time it opens; it opens on initialReason when given.
  useEffect(() => {
    if (!visible) {
      setReason(null);
      setNote('');
      setPreview(undefined);
      request.current += 1;
    } else if (initialReason) {
      pick(initialReason);
    }
    // pick only reads props that the sheet opening already captured.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, initialReason]);

  // The verdict changes by itself at changes_at (server time): it is dropped right then and asked
  // again. An answer is never shown with a changes_at already past (see askPreview), so the timer is
  // always ahead; the 1 s floor only guards a clock that moved in between.
  const changesAt = preview?.changes_at ?? null;
  useEffect(() => {
    if (!visible || !reason || !changesAt) return undefined;
    const at = Date.parse(changesAt);
    if (!Number.isFinite(at)) return undefined;
    const left = at - serverNowMs();
    const timer = setTimeout(() => askPreview(reason), left > 0 ? left : PREVIEW_RECHECK_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, reason, changesAt]);

  const back = () => {
    request.current += 1;
    setReason(null);
    setNote('');
    setPreview(undefined);
  };

  const required = cancelNoteRequired(reason);
  // The verdict of this reason is known (or known to be unknown): only then can it be confirmed.
  const canSend = canSendCancellation(reason, note) && preview !== undefined;
  // Checked again on the tap: timers run late in the background, so the verdict can have expired
  // with the button still on. Then it is asked again instead of confirming.
  const confirm = () => {
    if (!canSend || !reason) return;
    if (expired(preview)) {
      askPreview(reason);
      return;
    }
    onConfirm(reason, note.trim() || null);
  };
  const consequence = preview === undefined
    ? t('trip.cancel_effect_loading', { defaultValue: 'Revisando qué pasa si cancelas…' })
    : cancelConsequence(preview, t, formatTime);
  const counted = !!preview && (preview.kind === 'counted' || preview.kind === 'quick_repeat');

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable
        onPress={onClose}
        style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' }}
      >
        <Pressable
          onPress={() => { /* swallow taps on the card */ }}
          style={{
            backgroundColor: c.map.bg.elevated,
            borderTopLeftRadius: c.radius.sheet,
            borderTopRightRadius: c.radius.sheet,
            paddingHorizontal: 20,
            paddingTop: 20,
            paddingBottom: 32,
          }}
        >
          {!reason ? (
            <>
              <Text variant="h4" style={{ color: c.map.text.primary, marginBottom: 4 }}>
                {t('trip.cancel_title', { defaultValue: 'Cancelar viaje' })}
              </Text>
              <Text variant="caption" style={{ color: c.map.text.secondary, marginBottom: 16 }}>
                {t('trip.cancel_reason_label', { defaultValue: '¿Por qué cancelas el viaje?' })}
              </Text>
              {DRIVER_CANCELLATION_REASONS.map((code) => (
                <Pressable
                  key={code}
                  onPress={() => pick(code)}
                  accessibilityRole="button"
                  accessibilityLabel={label(code)}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    paddingVertical: 12,
                    paddingHorizontal: 16,
                    marginBottom: 6,
                    borderRadius: c.radius.card,
                    borderWidth: 1,
                    borderColor: c.map.line.hairline,
                  }}
                >
                  <Ionicons name="chevron-forward" size={18} color={c.map.text.tertiary} />
                  <Text variant="body" style={{ color: c.map.text.primary, marginLeft: 8, flex: 1 }}>
                    {label(code)}
                  </Text>
                </Pressable>
              ))}
              <Pressable
                onPress={onClose}
                accessibilityRole="button"
                style={{ paddingVertical: 14, alignItems: 'center', marginTop: 4 }}
              >
                <Text variant="body" style={{ color: c.map.text.secondary, fontWeight: '600' }}>
                  {t('trip.cancel_dismiss', { defaultValue: 'No, volver' })}
                </Text>
              </Pressable>
            </>
          ) : (
            <>
              <Text variant="h4" style={{ color: c.map.text.primary, marginBottom: 8 }}>
                {label(reason)}
              </Text>
              {consequence ? (
                <Text
                  variant="bodySmall"
                  accessibilityLiveRegion="polite"
                  style={{ color: counted ? c.state.warning : c.map.text.secondary, marginBottom: 14 }}
                >
                  {consequence}
                </Text>
              ) : null}
              <TextInput
                value={note}
                onChangeText={(v) => setNote(v.slice(0, DRIVER_CANCEL_NOTE_MAX))}
                maxLength={DRIVER_CANCEL_NOTE_MAX}
                multiline
                accessibilityLabel={t('trip.cancel_note_label', { defaultValue: 'Qué pasó' })}
                placeholder={required
                  ? t('trip.cancel_note_placeholder_required', { defaultValue: 'Cuéntanos qué pasó' })
                  : t('trip.cancel_note_placeholder', { defaultValue: 'Cuéntanos qué pasó (opcional)' })}
                placeholderTextColor={c.map.text.tertiary}
                style={{
                  minHeight: 72,
                  borderRadius: c.radius.card,
                  borderWidth: 1,
                  borderColor: c.map.line.hairline,
                  color: c.map.text.primary,
                  padding: 12,
                  textAlignVertical: 'top',
                }}
              />
              <Text variant="caption" style={{ color: c.map.text.tertiary, marginTop: 4, textAlign: 'right' }}>
                {`${note.length}/${DRIVER_CANCEL_NOTE_MAX}`}
              </Text>
              {required && !note.trim() ? (
                <Text variant="caption" style={{ color: c.map.text.secondary, marginTop: 4 }}>
                  {t('trip.cancel_note_required', { defaultValue: 'Escribe qué pasó para poder cancelar.' })}
                </Text>
              ) : null}
              <Pressable
                onPress={confirm}
                disabled={!canSend}
                accessibilityRole="button"
                accessibilityState={{ disabled: !canSend }}
                style={{
                  marginTop: 16,
                  paddingVertical: 14,
                  alignItems: 'center',
                  borderRadius: c.radius.card,
                  backgroundColor: c.state.danger,
                  opacity: canSend ? 1 : 0.45,
                }}
              >
                <Text variant="body" style={{ color: c.map.text.onAccent, fontWeight: '700' }}>
                  {t('trip.cancel_submit', { defaultValue: 'Cancelar viaje' })}
                </Text>
              </Pressable>
              <Pressable
                onPress={back}
                accessibilityRole="button"
                style={{ paddingVertical: 14, alignItems: 'center', marginTop: 4 }}
              >
                <Text variant="body" style={{ color: c.map.text.secondary, fontWeight: '600' }}>
                  {t('trip.cancel_other_reason', { defaultValue: 'Elegir otro motivo' })}
                </Text>
              </Pressable>
            </>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}
