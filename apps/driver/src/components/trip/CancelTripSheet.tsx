// ============================================================
// The driver's "Cancelar viaje" sheet (00726, TG-64), in two steps:
//   1. why: the reasons (DRIVER_CANCELLATION_REASONS);
//   2. what happens (preview_driver_cancellation), an optional text (required for "Otro
//      motivo") and the confirmation.
// "El pasajero no apareció" is not in the list: the trip screen offers it as its own button after
// 5 minutes at the pickup, which opens this sheet on that reason (initialReason): the server only
// takes it as a no-show when the driver arrived, waited and was near the pickup.
// The server keeps the promise, not the phone: "Cancelar viaje" sends the consequence the sheet
// showed (kind and minutes of pause), and the server compares it with the verdict it would apply
// now, by its own clock and under the ride's lock. When they differ it cancels nothing
// (verdict_changed): the sheet stays open, says so, asks again and shows the new verdict. The phone's
// clock never decides whether a verdict still holds (cross-review pr1376-tg64-r3, B1: a clock off
// by less than 30 s is not corrected by serverNowMs).
// A verdict that changes by itself (the grace window ends, the no-show wait is over) comes with
// changes_in_ms, what it had left when the server answered: the sheet asks again that long after the
// answer arrived, so the line stays fresh whatever the phone's clock says. That timer is only a
// hint; the check is the server's.
// "Cancelar viaje" is off while the verdict loads and while the cancellation is being sent. A verdict
// that fails or takes over PREVIEW_TIMEOUT_MS is unknown: no line, and the driver can cancel with no
// consequence to check (nothing was promised).
// ============================================================

import React, { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BottomSheet } from '@tricigo/ui/BottomSheet';
import { buttonDisabledColors } from '@tricigo/ui/Button';
import { onKeyboardShown, revealFocusedField, type ShownKeyboard } from '@tricigo/ui/useRevealFocusedField';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { rideService } from '@tricigo/api';
import { formatTime } from '@tricigo/utils';
import { midnightEmber } from '@tricigo/theme';
import {
  DRIVER_CANCEL_NOTE_MAX,
  DRIVER_CANCELLATION_REASONS,
  type CancellationReasonCode,
  type DriverCancellationExpectation,
  type DriverCancellationPreview,
} from '@tricigo/types';
import {
  cancelConsequence, cancelExpectation, cancelNoteRequired, canSendCancellation, type DriverCancelOutcome,
} from '@/utils/cancelConsequence';

/**
 * The driver's own words for each reason (`trip.cancel_reason_<code>`, first person), with their
 * Spanish defaults. common:cancel_reason.* are the third-person texts everyone else reads.
 */
export const DRIVER_REASON_LABELS: Record<CancellationReasonCode, { labelKey: string; defaultLabel: string }> = {
  too_far: { labelKey: 'trip.cancel_reason_too_far', defaultLabel: 'La recogida está muy lejos' },
  accepted_by_mistake: { labelKey: 'trip.cancel_reason_accepted_by_mistake', defaultLabel: 'Acepté por error' },
  rider_asked: { labelKey: 'trip.cancel_reason_rider_asked', defaultLabel: 'El pasajero me pidió cancelar' },
  cant_find_rider: {
    labelKey: 'trip.cancel_reason_cant_find_rider',
    defaultLabel: 'No encuentro al pasajero o la dirección está mal',
  },
  breakdown: { labelKey: 'trip.cancel_reason_breakdown', defaultLabel: 'Avería / problema mecánico' },
  safety: { labelKey: 'trip.cancel_reason_safety', defaultLabel: 'Seguridad / incomodidad' },
  emergency: { labelKey: 'trip.cancel_reason_emergency', defaultLabel: 'Emergencia' },
  changed_plans: { labelKey: 'trip.cancel_reason_changed_plans', defaultLabel: 'Cambio de planes' },
  other: { labelKey: 'trip.cancel_reason_other', defaultLabel: 'Otro motivo' },
  // Not in the driver's list, but typed for completeness.
  no_show: { labelKey: 'trip.cancel_reason_no_show', defaultLabel: 'El pasajero no apareció' },
  driver_delay: { labelKey: 'trip.cancel_reason_driver_delay', defaultLabel: 'Demora' },
  wrong_price: { labelKey: 'trip.cancel_reason_wrong_price', defaultLabel: 'Precio incorrecto' },
  passenger_gone: { labelKey: 'trip.cancel_reason_passenger_gone', defaultLabel: 'El pasajero no está' },
};

interface Props {
  visible: boolean;
  rideId: string;
  /** The reason to open on (step 2), or null for the list. */
  initialReason?: CancellationReasonCode | null;
  onClose: () => void;
  /**
   * Sends the cancellation with the consequence the sheet showed (null when it showed none).
   * 'verdict_changed' keeps the sheet open: it asks again and shows the new verdict.
   */
  onConfirm: (
    reason: CancellationReasonCode,
    note: string | null,
    expected: DriverCancellationExpectation | null,
  ) => Promise<DriverCancelOutcome | void> | DriverCancelOutcome | void;
}

const c = midnightEmber;

/** After this long without an answer the verdict counts as unknown and the driver can cancel. */
export const PREVIEW_TIMEOUT_MS = 10_000;
/** The shortest wait before asking again when a verdict changes by itself. */
export const PREVIEW_MIN_RECHECK_MS = 250;

export function CancelTripSheet({ visible, rideId, initialReason = null, onClose, onConfirm }: Props) {
  const { t } = useTranslation('driver');
  const [reason, setReason] = useState<CancellationReasonCode | null>(null);
  const [note, setNote] = useState('');
  // undefined: loading; null: unknown (no line shown).
  const [preview, setPreview] = useState<DriverCancellationPreview | null | undefined>(undefined);
  // The cancellation is on its way to the server.
  const [sending, setSending] = useState(false);
  // The server refused the consequence the sheet showed: it changed (see verdict_changed).
  const [changed, setChanged] = useState(false);
  const request = useRef(0);
  const recheck = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopRecheck = () => {
    if (recheck.current) clearTimeout(recheck.current);
    recheck.current = null;
  };
  useEffect(() => stopRecheck, []);

  // iOS: the sheet shows the note from its start, and with large text the driver wrote its third line
  // behind the keyboard (TG-150). It is shown whole when the keyboard opens and each time it grows.
  const scrollRef = useRef<ScrollView>(null);
  const contentRef = useRef<View>(null);
  const keyboard = useRef<ShownKeyboard | null>(null);
  const showNote = () => {
    if (keyboard.current) revealFocusedField(keyboard.current, scrollRef.current, contentRef.current, 12, 0);
  };
  useEffect(() => (visible && Platform.OS === 'ios'
    ? onKeyboardShown((shown) => { keyboard.current = shown; showNote(); })
    : undefined), [visible]);

  const label = (code: CancellationReasonCode) =>
    t(DRIVER_REASON_LABELS[code].labelKey, { defaultValue: DRIVER_REASON_LABELS[code].defaultLabel });

  // Asks the server what cancelling with this reason does. The line goes back to "Revisando…" (and
  // the button off) until the answer comes. No answer in PREVIEW_TIMEOUT_MS counts as unknown. A
  // verdict that changes by itself is asked again changes_in_ms after its answer arrived (a hint
  // that keeps the line fresh; the server checks the confirmation itself).
  const askPreview = (code: CancellationReasonCode) => {
    stopRecheck();
    setPreview(undefined);
    const id = ++request.current;
    let done = false;
    const settle = (p: DriverCancellationPreview | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (request.current !== id) return;
      setPreview(p);
      const left = p?.changes_in_ms;
      if (left != null && Number.isFinite(left)) {
        recheck.current = setTimeout(() => {
          recheck.current = null;
          if (request.current === id) askPreview(code);
        }, Math.max(left, PREVIEW_MIN_RECHECK_MS));
      }
    };
    const timer = setTimeout(() => settle(null), PREVIEW_TIMEOUT_MS);
    rideService.previewDriverCancellation(rideId, code).then(settle, () => settle(null));
  };

  const pick = (code: CancellationReasonCode) => {
    setReason(code);
    setChanged(false);
    askPreview(code);
  };

  // A closed sheet starts over the next time it opens; it opens on initialReason when given.
  useEffect(() => {
    if (!visible) {
      stopRecheck();
      setReason(null);
      setNote('');
      setPreview(undefined);
      setSending(false);
      setChanged(false);
      request.current += 1;
    } else if (initialReason) {
      pick(initialReason);
    }
    // pick only reads props that the sheet opening already captured.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, initialReason]);

  const back = () => {
    if (sending) return;
    stopRecheck();
    request.current += 1;
    setReason(null);
    setNote('');
    setPreview(undefined);
    setChanged(false);
  };

  // The sheet does not go away while the cancellation is on its way: the answer decides.
  const close = () => {
    if (!sending) onClose();
  };

  const required = cancelNoteRequired(reason);
  // The verdict of this reason is known (or known to be unknown): only then can it be confirmed.
  const canSend = canSendCancellation(reason, note) && preview !== undefined && !sending;
  // While it is sent nothing is missing: it keeps its color, like a loading Button.
  const looksDisabled = !canSend && !sending;
  // Sends the consequence the sheet shows; the server checks it. A refusal because it changed keeps
  // the sheet open on the same reason and text, and asks again. Any other answer closes the sheet
  // (the trip screen does), so the re-ask timer stops while the cancellation is on its way.
  const confirm = async () => {
    if (!canSend || !reason) return;
    const id = request.current;
    stopRecheck();
    setSending(true);
    setChanged(false);
    let outcome: DriverCancelOutcome | void;
    try {
      outcome = await onConfirm(reason, note.trim() || null, cancelExpectation(preview ?? null));
    } catch {
      outcome = 'failed';
    }
    setSending(false);
    if (outcome === 'verdict_changed' && request.current === id) {
      setChanged(true);
      askPreview(reason);
    }
  };
  const consequence = preview === undefined
    ? t('trip.cancel_effect_loading', { defaultValue: 'Revisando qué pasa si cancelas…' })
    : cancelConsequence(preview, t, formatTime);
  const counted = !!preview && (preview.kind === 'counted' || preview.kind === 'quick_repeat');

  return (
    // The shared sheet, because of its keyboard: on Android nothing lifted this one, and the driver wrote the
    // reason without seeing the text nor "Cancelar viaje" (TG-12; on iOS, TG-150). It scrolls, so a large
    // text or a short window reaches every reason.
    <BottomSheet visible={visible} onClose={close} avoidKeyboard panelColor={c.map.bg.elevated}>
      <ScrollView ref={scrollRef} style={{ flexGrow: 0, flexShrink: 1 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View ref={contentRef} collapsable={false}>
        {!reason ? (
          <>
            <Text variant="h4" style={{ color: c.map.text.primary, marginBottom: 4 }}>
              {t('trip.cancel_title', { defaultValue: 'Cancelar viaje' })}
            </Text>
            <Text variant="caption" style={{ color: c.map.text.secondary, marginBottom: 16 }}>
              {t('trip.cancel_reason_label', { defaultValue: '¿Por qué cancelas el viaje?' })}
            </Text>
            {DRIVER_CANCELLATION_REASONS.filter((code) => code !== 'emergency').map((code) => (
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
            {/* A separate entry, using the same second step and server preview (TG-114). */}
            <Pressable
              onPress={() => pick('emergency')}
              accessibilityRole="button"
              style={{ flexDirection: 'row', alignItems: 'center', padding: 16, marginTop: 10,
                borderRadius: c.radius.card, borderWidth: 1, borderColor: c.state.danger }}
            >
              <Ionicons name="warning-outline" size={18} color={c.state.danger} />
              <Text variant="body" style={{ color: c.state.danger, marginLeft: 8, fontWeight: '600' }}>
                {t('trip.cancel_emergency_action', { defaultValue: 'Tengo una emergencia' })}
              </Text>
            </Pressable>
            <Pressable
              onPress={close}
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
            {changed ? (
              <Text
                variant="bodySmall"
                accessibilityLiveRegion="polite"
                style={{ color: c.state.warning, fontWeight: '600', marginBottom: 6 }}
              >
                {t('trip.cancel_verdict_changed', {
                  defaultValue: 'Cambió lo que pasa si cancelas. Revísalo y vuelve a confirmar.',
                })}
              </Text>
            ) : null}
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
              onContentSizeChange={showNote}
              accessibilityLabel={t('trip.cancel_note_label', { defaultValue: 'Qué pasó' })}
              placeholder={required
                ? t('trip.cancel_note_placeholder_required', { defaultValue: 'Cuéntanos qué pasó' })
                : t('trip.cancel_note_placeholder', { defaultValue: 'Cuéntanos qué pasó (opcional)' })}
              placeholderTextColor={c.map.text.tertiary}
              style={{
                minHeight: 72,
                // From here the note scrolls inside, and follows the cursor by itself.
                maxHeight: 160,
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
                // Opaque greys, like Button (TG-100): dark text at half opacity was 2:1 on the sheet.
                backgroundColor: looksDisabled ? buttonDisabledColors.dark.fill : c.state.danger,
              }}
            >
              <Text variant="body" style={{ color: looksDisabled ? buttonDisabledColors.dark.label : c.map.text.onAccent, fontWeight: '700' }}>
                {sending
                  ? t('trip.cancel_sending', { defaultValue: 'Cancelando…' })
                  : t('trip.cancel_submit', { defaultValue: 'Cancelar viaje' })}
              </Text>
            </Pressable>
            <Pressable
              onPress={back}
              disabled={sending}
              accessibilityRole="button"
              accessibilityState={{ disabled: sending }}
              style={{ paddingVertical: 14, alignItems: 'center', marginTop: 4 }}
            >
              <Text variant="body" style={{ color: sending ? buttonDisabledColors.dark.label : c.map.text.secondary, fontWeight: '600' }}>
                {t('trip.cancel_other_reason', { defaultValue: 'Elegir otro motivo' })}
              </Text>
            </Pressable>
          </>
        )}
        </View>
      </ScrollView>
    </BottomSheet>
  );
}
