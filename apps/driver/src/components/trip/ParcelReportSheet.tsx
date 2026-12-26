/**
 * «No puedo entregar el paquete» (TG-447, S13b): what replaces the driver's cancel once they have a parcel of
 * the business pilot. The two reasons that need somebody at the door open near the destination; the third
 * goes to support from anywhere and asks what happened.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';
import { BottomSheet } from '@tricigo/ui/BottomSheet';
import { Button } from '@tricigo/ui/Button';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { PARCEL_NOTE_MAX, PARCEL_NOTE_MIN, type DriverParcel, type ParcelState } from '@tricigo/api';
import { midnightEmber } from '@tricigo/theme';
import type { ParcelOutcome } from '@/hooks/useParcel';
import { parcelErrorText } from './ParcelCard';
import { TripNotice } from './TripNotice';

const c = midnightEmber;

interface ParcelReportSheetProps {
  visible: boolean;
  busy: boolean;
  /** Within the server's radius of the destination, or no position on this phone: then the server says. */
  near: boolean;
  /** On a return it is the business that does not take it, and support decides. */
  kind: DriverParcel['kind'];
  /** At the door, nobody there was already said; while the shop decides, only not being able to go on is left. */
  state: ParcelState;
  onNobodyThere: () => Promise<ParcelOutcome>;
  onRefused: () => Promise<ParcelOutcome>;
  onCannotContinue: (note: string) => Promise<ParcelOutcome>;
  onClose: () => void;
}

export function ParcelReportSheet(p: ParcelReportSheetProps) {
  const { t } = useTranslation('driver');
  const [writing, setWriting] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState<ParcelOutcome | null>(null);
  useEffect(() => { if (p.visible) { setWriting(false); setNote(''); setError(null); } }, [p.visible]);

  // The parcel moved with the sheet open: the answer of the report was lost, or the shop or support decided.
  // The card already says what comes next. What the driver is writing stays.
  const { state, visible, onClose } = p;
  const shown = useRef(state);
  useEffect(() => {
    if (shown.current === state) return;
    shown.current = state;
    if (visible && !writing) { setError(null); onClose(); }
  }, [state, visible, writing, onClose]);

  const send = async (action: () => Promise<ParcelOutcome>) => {
    if (p.busy) return;
    setError(null);
    const outcome = await action();
    setError(outcome);
    if (outcome === 'ok') p.onClose();
  };
  const option = (title: string, hint: string, enabled: boolean, onPress: () => void) => (
    <Pressable
      onPress={onPress}
      disabled={!enabled || p.busy}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !enabled || p.busy }}
      style={{ padding: 16, marginBottom: 8, borderRadius: c.radius.card, borderWidth: 1, borderColor: c.map.line.hairline }}
    >
      <Text variant="body" style={{ color: enabled ? c.map.text.primary : c.map.text.secondary, fontWeight: '600' }}>{title}</Text>
      <Text variant="bodySmall" style={{ color: c.map.text.secondary, marginTop: 2 }}>{hint}</Text>
    </Pressable>
  );
  const atDoor = p.state === 'at_door';
  const back = p.kind === 'return';
  const atDestination = (hint: string) => (p.near || atDoor ? hint : t('parcel.only_near'));
  const errorText = parcelErrorText(error, t);
  const noteReady = note.trim().length >= PARCEL_NOTE_MIN;

  return (
    <BottomSheet visible={p.visible} onClose={() => { if (!p.busy) p.onClose(); }} avoidKeyboard panelColor={c.map.bg.elevated}>
      <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <Text variant="h4" accessibilityRole="header" style={{ color: c.map.text.primary, marginBottom: 12 }}>
          {t(writing ? 'parcel.cannot_continue' : 'parcel.report_title')}
        </Text>
        {writing ? (
          <>
            <TextInput
              value={note}
              onChangeText={(v) => setNote(v.slice(0, PARCEL_NOTE_MAX))}
              maxLength={PARCEL_NOTE_MAX}
              multiline
              accessibilityLabel={t('parcel.note_label')}
              placeholder={t('parcel.note_placeholder')}
              placeholderTextColor={c.map.text.tertiary}
              style={{ minHeight: 88, padding: 12, marginBottom: 12, borderRadius: c.radius.card, borderWidth: 1,
                borderColor: c.map.line.hairline, color: c.map.text.primary, textAlignVertical: 'top' }}
            />
            <Button title={t('parcel.send')} fullWidth size="lg" forceDark loading={p.busy} disabled={!noteReady}
              disabledReason={noteReady ? '' : t('parcel.note_required')}
              onPress={() => void send(() => p.onCannotContinue(note.trim()))} />
          </>
        ) : (
          <>
            {p.state === 'on_board' && option(t('parcel.nobody_there'), atDestination(t(back ? 'parcel.nobody_there_return_hint' : 'parcel.nobody_there_hint')), p.near, () => void send(p.onNobodyThere))}
            {(p.state === 'on_board' || atDoor) && option(t('parcel.refused'), atDestination(t(back ? 'parcel.refused_return_hint' : 'parcel.refused_hint')), p.near || atDoor, () => void send(p.onRefused))}
            {option(t('parcel.cannot_continue'), t('parcel.cannot_continue_hint'), true, () => { setError(null); setWriting(true); })}
          </>
        )}
        {errorText ? <TripNotice tone="danger" alert text={errorText} style={{ marginTop: 8 }} /> : null}
        <View style={{ marginTop: 12 }}>
          <Button title={t(writing ? 'parcel.back' : 'parcel.close')} fullWidth variant="ghost" forceDark disabled={p.busy}
            onPress={() => { if (writing) { setWriting(false); setError(null); } else p.onClose(); }} />
        </View>
      </ScrollView>
    </BottomSheet>
  );
}
