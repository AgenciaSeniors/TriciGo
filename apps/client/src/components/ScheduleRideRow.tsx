import React, { useCallback, useRef, useState } from 'react';
import { Platform, Pressable, Switch, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { serverNowMs } from '@tricigo/api';
import { colors, cubanDark, cubanLight } from '@tricigo/theme';
import { scheduledForecastMessage,
  defaultScheduleAt, formatScheduledAt, scheduleDayToCalendar, scheduleFromPicker, scheduleLimits, scheduleProblem, scheduleToPicker,
  scheduleWithDay, SCHEDULE_PICKER_TIME_ZONE, SCHEDULE_PROBLEM_TEXT, triggerHaptic,
} from '@tricigo/utils';
import { useThemeStore } from '@/stores/theme.store';

import type { FareEstimate } from '@tricigo/types';

interface Props {
  estimate?: FareEstimate | null;
  formatPrice?: (cup: number) => string;
  value: Date | null;
  onChange: (at: Date | null) => void;
  /** iPhone: the wheel is up, down to this view ("Listo"). Android's dialog takes no place here. */
  onWheelShown?: (end: View) => void;
}

/**
 * "Programar viaje" on the booking sheet (TG-86). The picker is the one the app already ships, so
 * this goes out by OTA. It shows Cuba's clock whatever the phone's zone (scheduleToPicker, in
 * SCHEDULE_PICKER_TIME_ZONE; the day, scheduleDayToCalendar).
 */
export function ScheduleRideRow({ value, onChange, onWheelShown, estimate, formatPrice }: Props) {
  const { t, i18n } = useTranslation('common');
  const forecast = scheduledForecastMessage(estimate, formatPrice ?? String);
  const mode = useThemeStore((s) => s.resolvedScheme);
  const tokens = mode === 'dark' ? cubanDark : cubanLight;
  const [editing, setEditing] = useState<'date' | 'time' | null>(null);
  // iOS reports every turn of the wheel; the price is asked once, on "Listo".
  const [turning, setTurning] = useState<Date | null>(null);

  const on = value !== null;
  const problem = value ? scheduleProblem(value, serverNowMs()) : null;
  const limits = scheduleLimits(serverNowMs());
  const label = t('schedule.toggle', { defaultValue: 'Programar viaje' });

  const toggle = (next: boolean) => {
    triggerHaptic('light');
    setEditing(null);
    setTurning(null);
    onChange(next ? defaultScheduleAt(serverNowMs()) : null);
  };

  // Both stay the same function on every drawing. Android opens its dialog again, on the saved
  // hour, when the picker's `onChange` changes (datetimepicker 8.6.0), and this sheet is drawn
  // again every few seconds: the day just tapped went back by itself (TG-90).
  // Choosing a day only chooses the day: the hour stays the saved one (scheduleWithDay). With the hour
  // in the picker, iOS moved the whole date up to the first minute allowed as soon as that hour had
  // passed today: 8:00 a. m. became 5:46 p. m., for tomorrow too, and nothing said so (TG-90).
  // Android's calendar also needs its limits in the phone's zone (scheduleDayToCalendar).
  const calendar = editing === 'date';
  const latest = useRef({ onChange, value, calendar });
  latest.current = { onChange, value, calendar };

  const commit = useCallback((picked: Date) => {
    const now = latest.current;
    const at = now.calendar && now.value ? scheduleWithDay(now.value, picked) : scheduleFromPicker(picked);
    if (at) now.onChange(at);
  }, []);

  const onPicked = useCallback((event: DateTimePickerEvent, picked?: Date) => {
    if (Platform.OS === 'ios') {
      if (picked) setTurning(picked);
      return;
    }
    setEditing(null); // Android: the dialog closed, with or without a choice
    if (event.type === 'set' && picked) commit(picked);
  }, [commit]);

  const doneRef = useRef<View>(null);
  const showWheel = () => { if (doneRef.current) onWheelShown?.(doneRef.current); };
  /** Where "Listo" ended the last time it said so, in this opening. */
  const doneEnd = useRef<number | null>(null);

  // With large text the day and the hour take a row each: side by side the hour was cut (320, 200 %).
  const largeText = useWindowDimensions().fontScale > 1.3;
  const field = (kind: 'date' | 'time', icon: 'calendar-outline' | 'time-outline', text: string, name: string) => (
    <Pressable
      // Already up, the wheel only changes what it turns: nothing below it moves to say so.
      onPress={() => { if (!editing) doneEnd.current = null; setTurning(null); setEditing(kind); showWheel(); }}
      accessibilityRole="button"
      accessibilityLabel={`${name}: ${text}`}
      style={{
        ...(largeText ? { width: '100%' as const } : { flex: 1 }), minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, borderRadius: 10,
        borderWidth: 1, borderColor: problem ? colors.error.DEFAULT : tokens.line, backgroundColor: tokens.bg.elev1,
      }}
    >
      <Ionicons name={icon} size={18} color={colors.brand.orange} />
      <Text variant="bodySmall" style={{ color: tokens.ink.primary, fontWeight: '600', ...(largeText ? { flex: 1 } : null) }}>{text}</Text>
    </Pressable>
  );

  // "vie, 11 dic, 8:30 p. m.": the hour is what follows the last comma.
  const when = value ? formatScheduledAt(value, i18n.language) : '';
  const cut = when.lastIndexOf(',');
  const toPicker = calendar ? scheduleDayToCalendar : scheduleToPicker;

  return (
    <View style={{ marginBottom: 8 }}>
      <Pressable
        onPress={() => toggle(!on)}
        accessibilityRole="switch"
        accessibilityState={{ checked: on }}
        accessibilityLabel={label}
        style={{
          flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, paddingHorizontal: 12, borderRadius: 12,
          borderWidth: on ? 1 : 0, borderColor: colors.brand.orange, backgroundColor: tokens.bg.elev2,
        }}
      >
        <Ionicons name="calendar-outline" size={22} color={on ? colors.brand.orange : tokens.ink.secondary} />
        <View style={{ flex: 1 }}>
          <Text variant="caption" style={{ fontWeight: '600', color: tokens.ink.primary }}>{label}</Text>
          <Text variant="caption" style={{ color: tokens.ink.secondary }}>
            {on
              ? t('schedule.cuba_time', { defaultValue: 'Hora de Cuba' })
              : t('schedule.toggle_hint', { defaultValue: 'Elige el día y la hora de la recogida' })}
          </Text>
        </View>
        <Switch
          value={on}
          onValueChange={toggle}
          // The row above is the switch for screen readers (QA R5-03).
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          trackColor={{ false: '#D1D5DB', true: colors.brand.orange }}
          thumbColor="white"
        />
      </Pressable>

      {value && (
        <>
          <View style={{ flexDirection: largeText ? 'column' : 'row', gap: 8, marginTop: 8 }}>
            {field('date', 'calendar-outline', when.slice(0, cut), t('schedule.day', { defaultValue: 'Día' }))}
            {field('time', 'time-outline', when.slice(cut + 1).trim(), t('schedule.hour', { defaultValue: 'Hora' }))}
          </View>
          {editing && (
            <DateTimePicker
              value={turning ?? toPicker(value)}
              mode={editing}
              // Cuba's wall clock, written in UTC: an hour the phone's clock skips still exists (R1).
              timeZoneName={calendar ? undefined : SCHEDULE_PICKER_TIME_ZONE}
              display={Platform.OS === 'ios' ? 'spinner' : 'default'}
              minimumDate={editing === 'date' ? toPicker(limits.min) : undefined}
              maximumDate={editing === 'date' ? toPicker(limits.max) : undefined}
              themeVariant={mode}
              onChange={onPicked}
            />
          )}
          {editing && Platform.OS === 'ios' && (
            // The wheel comes up with no height and says its own a moment later, which moves this view:
            // measured as it opens, the wheel would not count (datetimepicker 8.6.0, updateMeasurements).
            // Less than a point is the phone rounding to its pixels: nothing opened.
            <View
              ref={doneRef}
              collapsable={false}
              onLayout={({ nativeEvent: { layout } }) => {
                const end = layout.y + layout.height;
                if (doneEnd.current !== null && Math.abs(end - doneEnd.current) < 1) return;
                doneEnd.current = end;
                showWheel();
              }}
            >
              <Button
                title={t('done', { defaultValue: 'Listo' })}
                size="sm"
                variant="outline"
                onPress={() => {
                  if (turning) commit(turning);
                  setTurning(null);
                  setEditing(null);
                }}
              />
            </View>
          )}
          <Text
            variant="caption"
            color={problem ? 'error' : undefined}
            style={[{ marginTop: 6 }, !problem && { color: tokens.ink.secondary }]}
            accessibilityLiveRegion="polite"
          >
            {problem
              ? t(`schedule.${problem}`, { defaultValue: SCHEDULE_PROBLEM_TEXT[problem] })
              : t('schedule.price_note', { defaultValue: 'Es un precio estimado para esa hora. Puede cambiar con el clima y la tasa de cambio del momento; te avisamos si cambia mucho.' })}
          </Text>
          {!problem && forecast && <Text variant="caption" color="secondary">{t(forecast.key, { ...forecast })}</Text>}
        </>
      )}
    </View>
  );
}
